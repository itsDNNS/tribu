import os
import secrets
from datetime import timedelta

from app.core.utils import utcnow, audit_log as _audit, ensure_any_admin, ensure_instance_admin, get_setting, resolve_base_url, set_setting

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.rate_limits import limiter_storage_options
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core import cache, mfa
from app.core import oidc as oidc_core
from app.core.deps import current_user, ensure_family_admin
from app.core.scopes import require_scope
from app.core.auth_sessions import issue_session_cookies
from app.database import get_db
from app.models import Family, FamilyInvitation, Membership, User
from app.schemas import (
    AUTH_RESPONSES, NOT_FOUND_RESPONSE, BaseUrlUpdate, InvitationCreate, InvitationResponse,
    InviteInfoResponse, MfaPolicy, RegisterWithInviteRequest,
)
from app.security import hash_password
from app.core.errors import error_detail, NO_FAMILY_ACCESS, INVALID_ROLE, ONLY_ADULTS_ADMIN, INVITATION_NOT_FOUND, INVITATION_INVALID, INVITATION_REVOKED, INVITATION_EXPIRED, INVITATION_FULLY_USED, EMAIL_ALREADY_EXISTS, MFA_SET_UP_YOURSELF_FIRST, PASSWORD_LOGIN_DISABLED

from fastapi.responses import JSONResponse

limiter = Limiter(key_func=get_remote_address, **limiter_storage_options())

# ---------------------------------------------------------------------------
# Admin endpoints (authenticated, family-scoped)
# ---------------------------------------------------------------------------

router = APIRouter(prefix="/families", tags=["invitations"], responses={**AUTH_RESPONSES})


def _get_base_url(db: Session, request: Request) -> str:
    return resolve_base_url(db, request)


def _invitation_to_response(inv: FamilyInvitation, base_url: str) -> InvitationResponse:
    return InvitationResponse(
        id=inv.id,
        family_id=inv.family_id,
        token=inv.token,
        invite_url=f"{base_url}/invite/{inv.token}",
        role_preset=inv.role_preset,
        is_adult_preset=inv.is_adult_preset,
        max_uses=inv.max_uses,
        use_count=inv.use_count,
        expires_at=inv.expires_at,
        revoked=inv.revoked,
        created_by_user_id=inv.created_by_user_id,
        created_at=inv.created_at,
    )


@router.post(
    "/{family_id}/invitations",
    response_model=InvitationResponse,
    summary="Create an invitation link",
    description="Generate a shareable invitation link for the family with configurable role, adult preset, and expiry. Admin role required. Scope: `families:write`.",
    response_description="The created invitation with shareable URL",
)
def create_invitation(
    family_id: int,
    payload: InvitationCreate,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("families:write"),
):
    ensure_family_admin(db, user.id, family_id)

    if payload.role_preset not in ("admin", "member"):
        raise HTTPException(status_code=400, detail=error_detail(INVALID_ROLE))
    if payload.role_preset == "admin" and not payload.is_adult_preset:
        raise HTTPException(status_code=400, detail=error_detail(ONLY_ADULTS_ADMIN))

    token = secrets.token_urlsafe(32)
    expires_at = utcnow() + timedelta(days=payload.expires_in_days)

    invitation = FamilyInvitation(
        family_id=family_id,
        token=token,
        created_by_user_id=user.id,
        role_preset=payload.role_preset,
        is_adult_preset=payload.is_adult_preset,
        max_uses=payload.max_uses,
        expires_at=expires_at,
    )
    db.add(invitation)
    _audit(db, family_id, user.id, "invite_created",
           details={"role_preset": payload.role_preset, "expires_in_days": payload.expires_in_days})
    db.commit()
    db.refresh(invitation)

    base_url = _get_base_url(db, request)
    return _invitation_to_response(invitation, base_url)


@router.get(
    "/{family_id}/invitations",
    response_model=list[InvitationResponse],
    summary="List family invitations",
    description="Return all invitation links for the family, including revoked and expired. Admin role required. Scope: `families:read`.",
    response_description="List of invitations",
)
def list_invitations(
    family_id: int,
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("families:read"),
):
    ensure_family_admin(db, user.id, family_id)

    invitations = (
        db.query(FamilyInvitation)
        .filter(FamilyInvitation.family_id == family_id)
        .order_by(FamilyInvitation.created_at.desc())
        .all()
    )
    base_url = _get_base_url(db, request)
    return [_invitation_to_response(inv, base_url) for inv in invitations]


@router.delete(
    "/{family_id}/invitations/{invite_id}",
    summary="Revoke an invitation",
    description="Mark an invitation as revoked so it can no longer be used. Admin role required. Scope: `families:write`.",
    response_description="Confirmation",
    responses={**NOT_FOUND_RESPONSE},
)
def revoke_invitation(
    family_id: int,
    invite_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("families:write"),
):
    ensure_family_admin(db, user.id, family_id)

    invitation = (
        db.query(FamilyInvitation)
        .filter(FamilyInvitation.id == invite_id, FamilyInvitation.family_id == family_id)
        .first()
    )
    if not invitation:
        raise HTTPException(status_code=404, detail=error_detail(INVITATION_NOT_FOUND))

    invitation.revoked = True
    _audit(db, family_id, user.id, "invite_revoked",
           details={"invite_id": invite_id, "token": invitation.token[:8] + "..."})
    db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Public endpoints (no auth required)
# ---------------------------------------------------------------------------

public_router = APIRouter(tags=["invitations"])


@public_router.get(
    "/invitations/{token}",
    response_model=InviteInfoResponse,
    summary="Get invitation info",
    description="Return public info about an invitation link (family name, validity, role preset). No authentication required.",
    response_description="Invitation validity and preset info",
)
def get_invite_info(
    token: str,
    db: Session = Depends(get_db),
):
    invitation = db.query(FamilyInvitation).filter(FamilyInvitation.token == token).first()
    if not invitation:
        return InviteInfoResponse(family_name="", valid=False, role_preset="member", is_adult_preset=False)

    now = utcnow()
    valid = (
        not invitation.revoked
        and invitation.expires_at > now
        and (invitation.max_uses is None or invitation.use_count < invitation.max_uses)
    )

    family = db.query(Family).filter(Family.id == invitation.family_id).first()
    family_name = family.name if family else ""

    return InviteInfoResponse(
        family_name=family_name if valid else "",
        valid=valid,
        role_preset=invitation.role_preset,
        is_adult_preset=invitation.is_adult_preset,
    )


@public_router.post(
    "/auth/register-with-invite",
    summary="Register via invitation",
    description="Create a new user account using an invitation token and join the family. No authentication required. Rate-limited to 10 requests per minute.",
    response_description="Login cookie set on success",
)
@limiter.limit("10/minute")
def register_with_invite(
    request: Request,
    payload: RegisterWithInviteRequest,
    db: Session = Depends(get_db),
):
    if oidc_core.password_login_disabled(db):
        raise HTTPException(status_code=403, detail=error_detail(PASSWORD_LOGIN_DISABLED))

    # Lock the invitation row to prevent race conditions
    invitation = (
        db.query(FamilyInvitation)
        .filter(FamilyInvitation.token == payload.token)
        .with_for_update()
        .first()
    )
    if not invitation:
        raise HTTPException(status_code=400, detail=error_detail(INVITATION_INVALID))

    now = utcnow()
    if invitation.revoked:
        raise HTTPException(status_code=400, detail=error_detail(INVITATION_REVOKED))
    if invitation.expires_at <= now:
        raise HTTPException(status_code=400, detail=error_detail(INVITATION_EXPIRED))
    if invitation.max_uses is not None and invitation.use_count >= invitation.max_uses:
        raise HTTPException(status_code=400, detail=error_detail(INVITATION_FULLY_USED))

    existing = db.query(User).filter(User.email == payload.email.lower()).first()
    if existing:
        raise HTTPException(status_code=400, detail=error_detail(EMAIL_ALREADY_EXISTS))

    user = User(
        email=payload.email.lower(),
        password_hash=hash_password(payload.password),
        display_name=payload.display_name,
    )
    db.add(user)
    db.flush()

    role = invitation.role_preset
    is_adult = invitation.is_adult_preset
    # Defensive: enforce admin-must-be-adult even if invitation data is inconsistent
    if role == "admin" and not is_adult:
        role = "member"

    membership = Membership(
        user_id=user.id,
        family_id=invitation.family_id,
        role=role,
        is_adult=is_adult,
    )
    db.add(membership)

    invitation.use_count += 1

    _audit(db, invitation.family_id, None, "invite_used",
           target_user_id=user.id,
           details={"email": user.email, "invite_id": invitation.id})
    response = JSONResponse(content={"status": "ok"})
    issue_session_cookies(request, response, db, user)
    db.commit()
    # The joiner now belongs to a new family; drop the cached families list so
    # /families/me doesn't keep serving the stale pre-join set for up to 300s
    # (which made clients fall back to the wrong family).
    cache.invalidate_pattern("tribu:families:*")
    return response


# ---------------------------------------------------------------------------
# Admin settings (BASE_URL)
# ---------------------------------------------------------------------------

settings_router = APIRouter(prefix="/admin/settings", tags=["admin-settings"], responses={**AUTH_RESPONSES})


@settings_router.get(
    "/base-url",
    summary="Get base URL setting",
    description="Return the saved, environment, and effective base URL used for generating invitation links. Admin role required.",
    response_description="Base URL values",
)
def get_base_url(
    request: Request,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("admin:read"),
):
    ensure_instance_admin(db, user.id)
    saved = get_setting(db, "base_url")
    env_val = os.getenv("BASE_URL", "")
    effective = _get_base_url(db, request)
    return {"saved": saved, "env": env_val, "effective": effective}


@settings_router.put(
    "/base-url",
    summary="Update base URL setting",
    description="Set or clear the instance base URL used for generating invitation links. Admin role required.",
    response_description="Confirmation with new base URL",
)
def set_base_url(
    payload: BaseUrlUpdate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("admin:write"),
):
    ensure_instance_admin(db, user.id)
    set_setting(db, "base_url", payload.base_url)
    db.commit()
    return {"status": "ok", "base_url": payload.base_url}


@settings_router.get("/time-format")
def get_time_format(user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("admin:read")):
    if not db.query(Membership.id).filter(Membership.user_id == user.id).first():
        raise HTTPException(status_code=403, detail=error_detail(NO_FAMILY_ACCESS))
    return {"time_format": get_setting(db, "time_format", "24h")}


@settings_router.put("/time-format")
def set_time_format(payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("admin:write")):
    ensure_any_admin(db, user.id)
    fmt = payload.get("time_format", "24h")
    if fmt not in ("12h", "24h"):
        raise HTTPException(status_code=400, detail=error_detail("INVALID_TIME_FORMAT"))
    set_setting(db, "time_format", fmt)
    db.commit()
    return {"status": "ok", "time_format": fmt}


@settings_router.get("/two-step", response_model=MfaPolicy, summary="Get the two-step sign-in requirement")
def get_mfa_policy(user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("admin:read")):
    ensure_instance_admin(db, user.id)
    return MfaPolicy(required=mfa.mfa_required(db))


@settings_router.put(
    "/two-step",
    response_model=MfaPolicy,
    summary="Require two-step sign-in",
    description=(
        "Require two-step sign-in for every account with a password, or stop requiring it. Until an account "
        "has set it up, its sessions reach only the setup. Accounts with single sign-on only and access tokens "
        "are not affected. Your own account must use it first. Instance admin only."
    ),
)
def set_mfa_policy(payload: MfaPolicy, user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("admin:write")):
    ensure_instance_admin(db, user.id)
    if payload.required and user.password_hash and not mfa.mfa_enabled(user):
        raise HTTPException(status_code=409, detail=error_detail(MFA_SET_UP_YOURSELF_FIRST))
    set_setting(db, mfa.REQUIRED_SETTING, "true" if payload.required else "false")
    db.commit()
    return payload
