from datetime import date, datetime, time
from typing import Optional, Union, Literal, Annotated
from urllib.parse import urlparse

import binascii
import re

from enum import Enum

from pydantic import AfterValidator, BaseModel, EmailStr, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError, field_validator, model_validator
from pydantic_core import PydanticCustomError

from app.core.calendar_icons import normalize_calendar_event_icon
from app.core.notification_destinations import clean_events as clean_notification_destination_events
from app.core.notification_destinations import validate_target_url as validate_notification_destination_url
from app.core.notification_preferences import normalize_push_categories


# ---------------------------------------------------------------------------
# Shared error response model & reusable OpenAPI response dicts
# ---------------------------------------------------------------------------

class ErrorResponse(BaseModel):
    """Standard error response returned by all endpoints on failure."""
    detail: str = Field(..., description="Human-readable error message")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"detail": "Not authenticated"}]
    })


UNAUTHORIZED_RESPONSE = {
    401: {"model": ErrorResponse, "description": "Not authenticated or token expired"},
}
FORBIDDEN_RESPONSE = {
    403: {"model": ErrorResponse, "description": "Insufficient permissions (wrong role or scope)"},
}
NOT_FOUND_RESPONSE = {
    404: {"model": ErrorResponse, "description": "Resource not found"},
}
CONFLICT_RESPONSE = {
    409: {"model": ErrorResponse, "description": "Resource conflict (e.g. email already exists)"},
}
AUTH_RESPONSES = {**UNAUTHORIZED_RESPONSE, **FORBIDDEN_RESPONSE}
CRUD_RESPONSES = {**UNAUTHORIZED_RESPONSE, **FORBIDDEN_RESPONSE, **NOT_FOUND_RESPONSE}
ADMIN_RESPONSES = {**UNAUTHORIZED_RESPONSE, **FORBIDDEN_RESPONSE, **NOT_FOUND_RESPONSE}


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

# Length is what makes a password hard to guess; no character classes. Existing shorter passwords still sign in.
NewPassword = Annotated[str, Field(min_length=12, max_length=128, description="New password, at least 12 characters")]

# Tribu sends no mail, so the sign-in name may also be a username, e.g. for a child without an email address (#663).
_USERNAME = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")
_EMAIL = TypeAdapter(EmailStr)


def _login_name(value: str) -> str:
    value = value.strip()
    name = value.lower()
    if value.isascii() and 2 <= len(name) <= 32 and _USERNAME.fullmatch(name):
        return name
    try:
        # Validate first, then lowercase, exactly as registration stores email keys.
        return _EMAIL.validate_python(value).lower()
    except ValidationError:
        raise PydanticCustomError(
            "INVALID_LOGIN_NAME", "Use an email address or a username of 2 to 32 letters and digits, joined by . _ or -",
        ) from None


LoginName = Annotated[str, AfterValidator(_login_name)]


class RegisterRequest(BaseModel):
    """Register a new user and create their first family."""
    email: EmailStr = Field(..., description="Email address (used for login)")
    password: NewPassword
    display_name: str = Field(..., description="Name displayed in the UI")
    family_name: str = Field(..., description="Name of the family to create")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"email": "anna@example.com", "password": "correct horse battery", "display_name": "Anna", "family_name": "Mueller Family"}]
    })


class LoginRequest(BaseModel):
    """Authenticate with email address or username and password."""
    email: LoginName = Field(..., description="Registered email address or username")
    password: str = Field(min_length=8, max_length=128, description="Account password")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"email": "anna@example.com", "password": "Secure1Pass"}]
    })


class MobileLoginResponse(BaseModel):
    """Bearer token response for native mobile clients."""
    access_token: str = Field(..., description="JWT bearer token for Authorization header use")
    refresh_token: str = Field(..., description="Opaque refresh token for native mobile session rotation")
    token_type: str = Field("bearer", description="Token type")
    expires_in_hours: int = Field(..., description="Configured access token lifetime in hours")
    refresh_expires_in_seconds: int = Field(..., description="Configured refresh token lifetime in seconds")
    must_change_password: bool = Field(False, description="True if user must change their temporary password")


class MfaLoginRequest(BaseModel):
    """Finish a sign-in with the second step."""
    mfa_token: str = Field(..., max_length=2048, description="Challenge token returned by the password step")
    code: str = Field(..., min_length=6, max_length=32, description="6-digit authenticator code or a recovery code")


class MfaStatusResponse(BaseModel):
    """Two-step sign-in state of the current user."""
    enabled: bool = Field(..., description="True if sign-in asks for an authenticator code")
    available: bool = Field(..., description="False for accounts without a local password (single sign-on only)")
    recovery_codes_remaining: int = Field(0, description="Unused recovery codes")
    required: bool = Field(False, description="True if the instance admin requires two-step sign-in, so it can't be turned off")


class MfaPasswordRequest(BaseModel):
    """Confirm the current password before starting the setup."""
    password: str = Field(..., max_length=128, description="Current password")


class MfaSetupResponse(BaseModel):
    """Secret for the authenticator app, valid until confirmed or expired."""
    secret: str = Field(..., description="Base32 secret for manual entry")
    otpauth_uri: str = Field(..., description="otpauth:// URI to show as a QR code")
    setup_token: str = Field(..., description="Pass back with the first code to turn two-step sign-in on")


class MfaConfirmRequest(BaseModel):
    """Turn two-step sign-in on with the first code from the app."""
    setup_token: str = Field(..., max_length=2048, description="Token from the setup step")
    code: str = Field(..., min_length=6, max_length=16, description="6-digit authenticator code")


class MfaPolicy(BaseModel):
    """Whether every account with a password must use two-step sign-in."""
    required: bool = Field(..., description="Require two-step sign-in for every account with a password")


class MfaRecoveryCodesResponse(BaseModel):
    """Single-use recovery codes, shown only once."""
    recovery_codes: list[str] = Field(..., description="Recovery codes")


class MfaDisableRequest(BaseModel):
    """Turn two-step sign-in off."""
    password: str = Field(..., max_length=128, description="Current password")
    code: str = Field(..., min_length=6, max_length=32, description="6-digit authenticator code or a recovery code")


class OIDCMobileExchangeRequest(BaseModel):
    """Exchange a short-lived native OIDC callback code for bearer tokens."""
    code: str = Field(..., min_length=20, description="Short-lived code returned to the native app callback URL")
    state: Optional[str] = Field(None, max_length=128, description="Native app state echoed from the callback URL")


class MobileRefreshRequest(BaseModel):
    """Refresh a native mobile bearer session."""
    refresh_token: str = Field(..., min_length=20, description="Opaque refresh token returned by mobile login")


class MeResponse(BaseModel):
    """Current authenticated user profile."""
    user_id: int = Field(..., description="User ID")
    email: str = Field(..., description="Email address")
    display_name: str = Field(..., description="Display name")
    profile_image: Optional[str] = Field(None, description="Profile image as a 512 px square WebP data URL, or null")
    must_change_password: bool = Field(False, description="True if user must change their temporary password")
    has_completed_onboarding: bool = Field(True, description="True if user has completed the onboarding wizard")
    mfa_setup_required: bool = Field(False, description="True if the admin requires two-step sign-in and this account must set it up before anything else")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"user_id": 1, "email": "anna@example.com", "display_name": "Anna", "profile_image": None, "must_change_password": False, "has_completed_onboarding": True}]
    })


_PROFILE_IMAGE_ALLOWED_MIMES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
_PROFILE_IMAGE_MAX_BYTES = 2 * 1024 * 1024  # 2 MB
_PROFILE_IMAGE_DATA_URL_RE = re.compile(r"^data:(image/[a-z+]+);base64,(.+)$", re.DOTALL)


class ProfileImageUpdate(BaseModel):
    """Update profile image (base64 data URL)."""
    profile_image: str = Field(..., description="Base64-encoded image data URL (data:image/...;base64,...)")

    @field_validator("profile_image")
    @classmethod
    def validate_profile_image(cls, v: str) -> str:
        import base64

        m = _PROFILE_IMAGE_DATA_URL_RE.match(v)
        if not m:
            raise ValueError("Profile image must be a data URL (data:image/...;base64,...)")

        mime_type = m.group(1)
        if mime_type not in _PROFILE_IMAGE_ALLOWED_MIMES:
            raise ValueError(f"Image type '{mime_type}' not allowed. Allowed: {', '.join(sorted(_PROFILE_IMAGE_ALLOWED_MIMES))}")

        b64_data = m.group(2)
        # Pre-decode size check: base64 encodes 3 bytes into 4 chars
        max_b64_len = (_PROFILE_IMAGE_MAX_BYTES * 4 // 3) + 4
        if len(b64_data) > max_b64_len:
            raise ValueError(f"Image too large. Maximum: {_PROFILE_IMAGE_MAX_BYTES} bytes (2 MB)")

        try:
            decoded = base64.b64decode(b64_data, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("Invalid base64 data")

        if len(decoded) > _PROFILE_IMAGE_MAX_BYTES:
            raise ValueError(f"Image too large ({len(decoded)} bytes). Maximum: {_PROFILE_IMAGE_MAX_BYTES} bytes (2 MB)")

        return v


def sanitize_profile_image_data_url(value: Optional[str]) -> Optional[str]:
    """Return a validated avatar data URL, or None for legacy/corrupt values."""
    if not value:
        return None
    try:
        return ProfileImageUpdate(profile_image=value).profile_image
    except ValidationError:
        return None


class LeaveFamilyRequest(BaseModel):
    """Leave a family."""
    family_id: int = Field(..., description="ID of the family to leave")


class DeleteAccountRequest(BaseModel):
    """Delete own account. Requires typing 'DELETE' to confirm."""
    confirmation: str = Field(..., description="Must be exactly 'DELETE'")


class ChangePasswordRequest(BaseModel):
    """Change the current user's password."""
    old_password: str = Field(..., description="Current password")
    new_password: NewPassword


# ---------------------------------------------------------------------------
# Families
# ---------------------------------------------------------------------------

class FamilySummary(BaseModel):
    """Family membership entry for the current user."""
    family_id: int = Field(..., description="Family ID")
    family_name: str = Field(..., description="Family name")
    role: str = Field(..., description="User's role in this family: 'admin' or 'member'")
    is_adult: bool = Field(..., description="Whether the user is marked as adult in this family")
    hidden_areas: list[str] = Field(default_factory=list, description="Optional areas the family does not use, as navigation keys")
    shopping_categories: bool = Field(True, description="Whether the family sorts its shopping by category; off shows flat lists without category fields")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "family_name": "Mueller Family", "role": "admin", "is_adult": True, "hidden_areas": ["school_timetables"], "shopping_categories": True}]
    })



class FamilyAreasUpdate(BaseModel):
    """Choose which optional areas a family hides."""
    hidden_areas: list[str] = Field(..., max_length=20, description="Navigation keys of optional areas to hide; an empty list shows all")


class FamilyShoppingCategoriesUpdate(BaseModel):
    """Turn shopping categories on or off for a family."""
    enabled: bool = Field(..., description="Sort shopping by category; off shows flat lists")


class FamilyShoppingCategoriesResponse(BaseModel):
    """Whether a family uses shopping categories."""
    family_id: int = Field(..., description="Family ID")
    enabled: bool = Field(..., description="Sort shopping by category")


class ShoppingCategoryUsage(BaseModel):
    """A category of the family's shopping and how much uses it."""
    name: str = Field(..., description="Stored name; built-in categories keep their original label")
    builtin: str | None = Field(None, description="Key of a built-in category (produce, chilled, bakery, pantry, drinks, meat, frozen, household, other); clients show it translated")
    items: int = Field(..., description="Items on shopping lists and in templates with this category")


class ShoppingCategoryRename(BaseModel):
    """Rename a family's own category; a name that exists merges both."""
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., min_length=1, max_length=100, description="Current name")
    new_name: str = Field(..., min_length=1, max_length=100, description="New name")


class FamilyAreasResponse(BaseModel):
    """The optional areas of a family and which of them are hidden."""
    family_id: int = Field(..., description="Family ID")
    hidden_areas: list[str] = Field(..., description="Hidden optional areas, as navigation keys")
    optional_areas: list[str] = Field(..., description="Areas a family can hide")

class FamilyMemberResponse(BaseModel):
    """Family member details."""
    user_id: int = Field(..., description="User ID")
    display_name: str = Field(..., description="Display name")
    email: str = Field(..., description="Email address")
    role: str = Field(..., description="Role: 'admin' or 'member'")
    is_adult: bool = Field(..., description="Whether this member is an adult")
    color: Optional[str] = Field(None, description="Personal color hex code")
    date_of_birth: Optional[date] = Field(None, description="Date of birth")
    profile_image: Optional[str] = Field(None, description="Profile image as a 192 px square WebP data URL, or null")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"user_id": 2, "display_name": "Max", "email": "max@example.com", "role": "member", "is_adult": True, "color": "#7c3aed"}]
    })


class MemberColorUpdate(BaseModel):
    """Update a member's personal color."""
    color: Optional[str] = Field(None, description="Hex color code from allowed palette, or null to remove")


class MemberRoleUpdate(BaseModel):
    """Update a family member's role."""
    role: str = Field(..., description="New role: 'admin' or 'member'")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"role": "admin"}]
    })


class MemberAdultUpdate(BaseModel):
    """Update a family member's adult status."""
    is_adult: bool = Field(..., description="Whether the member should be marked as adult")


class MemberBirthdateUpdate(BaseModel):
    """Update a family member's date of birth."""
    date_of_birth: Optional[date] = Field(None, description="Date of birth (YYYY-MM-DD), null to clear")


class CreateMemberRequest(BaseModel):
    """Create a new family member (admin only). A temporary password is generated."""
    email: LoginName = Field(..., description="Email address or username the new member signs in with")
    display_name: str = Field(..., description="Display name")
    role: str = Field("member", description="Role: 'admin' or 'member'")
    is_adult: bool = Field(False, description="Whether the new member is an adult")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"email": "lena", "display_name": "Lena", "role": "member", "is_adult": False}]
    })


class CreateMemberResponse(BaseModel):
    """Newly created family member with temporary password."""
    user_id: int = Field(..., description="Created user ID")
    email: str = Field(..., description="Email address or username")
    display_name: str = Field(..., description="Display name")
    role: str = Field(..., description="Assigned role")
    is_adult: bool = Field(..., description="Adult status")
    color: Optional[str] = Field(None, description="Personal color hex code")
    temporary_password: str = Field(..., description="Generated temporary password (must be changed on first login)")


class ResetPasswordResponse(BaseModel):
    """Result of a password reset for a family member."""
    user_id: int = Field(..., description="User ID")
    temporary_password: str = Field(..., description="New temporary password")


class AuditLogEntry(BaseModel):
    """Single audit log entry recording an admin action."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Log entry ID")
    family_id: int = Field(..., description="Family ID")
    admin_user_id: Optional[int] = Field(None, description="Admin who performed the action")
    admin_display_name: Optional[str] = Field(None, description="Admin display name")
    action: str = Field(..., description="Action type (e.g. 'member_created', 'role_changed', 'member_removed')")
    target_user_id: Optional[int] = Field(None, description="User the action was performed on")
    target_display_name: Optional[str] = Field(None, description="Target user display name")
    details: Optional[dict] = Field(None, description="Additional action details")
    created_at: datetime = Field(..., description="When the action occurred")


class PaginatedAuditLog(BaseModel):
    """Paginated list of audit log entries."""
    items: list[AuditLogEntry] = Field(..., description="Audit log entries")
    total: int = Field(..., description="Total number of entries")
    offset: int = Field(..., description="Current offset")
    limit: int = Field(..., description="Page size")


# ---------------------------------------------------------------------------
# OIDC / SSO admin
# ---------------------------------------------------------------------------


class OIDCPresetEntry(BaseModel):
    """One entry in the provider preset catalog exposed to admins."""
    id: str = Field(..., description="Stable preset identifier (e.g. 'authentik').")
    name: str = Field(..., description="Human-readable provider name.")
    button_label: str = Field(..., description="Default text for the login button.")
    issuer_placeholder: str = Field(..., description="Example issuer URL shown as an input placeholder.")
    default_scopes: str = Field(..., description="Scopes to request if the admin does not override them.")
    hint: str = Field(..., description="Short operator-facing note on where to find the issuer.")


class OIDCConfigResponse(BaseModel):
    """Current OIDC configuration as seen by the admin UI.

    ``client_secret`` is never returned in plaintext. ``client_secret_set``
    lets the UI show a "(secret is set)" indicator without round-
    tripping the actual value.
    """
    enabled: bool = Field(..., description="Whether SSO is enabled.")
    preset: str = Field(..., description="Currently selected provider preset id.")
    button_label: str = Field(..., description="Button label override, empty = preset default.")
    issuer: str = Field(..., description="Issuer URL used to discover endpoints.")
    client_id: str = Field(..., description="OAuth2 client identifier registered at the IdP.")
    client_secret_set: bool = Field(..., description="True if a client secret is stored (value itself is never returned).")
    scopes: str = Field(..., description="Space-separated OAuth2 scopes to request.")
    allow_signup: bool = Field(..., description="Allow new accounts to be created via SSO when following an invite link.")
    disable_password_login: bool = Field(..., description="Reject /auth/login when SSO is ready AND a successful SSO login was recorded in the last 30 days.")
    ready: bool = Field(..., description="True if enabled AND all required fields are set.")
    effective_callback_url: str = Field(..., description="The redirect_uri Tribu will actually send to the IdP. Shown in the admin UI so operators register the same value at their provider.")


class OIDCConfigUpdate(BaseModel):
    """Update the OIDC configuration. All fields optional.

    ``client_secret`` uses the sentinel ``None`` / missing to mean
    "keep the stored value". Send an explicit empty string to clear
    it.
    """
    enabled: Optional[bool] = Field(None, description="Enable or disable SSO on this instance.")
    preset: Optional[str] = Field(None, description="Provider preset id.")
    button_label: Optional[str] = Field(None, description="Override the login button label.")
    issuer: Optional[str] = Field(None, description="Issuer URL.")
    client_id: Optional[str] = Field(None, description="OAuth2 client id.")
    client_secret: Optional[str] = Field(None, description="OAuth2 client secret. Omit to keep existing; empty string clears.")
    scopes: Optional[str] = Field(None, description="Space-separated scopes.")
    allow_signup: Optional[bool] = Field(None, description="Allow new account creation via SSO (invite-bound).")
    disable_password_login: Optional[bool] = Field(None, description="Reject password login when SSO is ready AND a recent successful SSO login was recorded (30-day proof-of-life window).")

    @field_validator("scopes")
    @classmethod
    def scopes_contain_openid(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v = v.strip()
        if not v:
            return v
        tokens = v.split()
        if "openid" not in tokens:
            raise ValueError("Scopes must include 'openid'")
        return " ".join(tokens)


class OIDCTestRequest(BaseModel):
    """Request body for the admin discovery probe."""
    issuer: str = Field(..., description="Issuer URL to probe. Tribu appends /.well-known/openid-configuration.")


class OIDCTestResponse(BaseModel):
    """Discovery probe result returned to the admin UI."""
    ok: bool = Field(..., description="True when discovery succeeded and all required endpoints are present.")
    issuer: Optional[str] = Field(None, description="Issuer URL claimed by the discovery document.")
    authorization_endpoint: Optional[str] = Field(None, description="Discovered authorization endpoint.")
    token_endpoint: Optional[str] = Field(None, description="Discovered token endpoint.")
    userinfo_endpoint: Optional[str] = Field(None, description="Discovered userinfo endpoint (if any).")
    jwks_uri: Optional[str] = Field(None, description="Discovered JWKS URI used to verify ID tokens.")
    error: Optional[str] = Field(None, description="Error message when ok=False.")


# ---------------------------------------------------------------------------
# Calendar
# ---------------------------------------------------------------------------

HexColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$"), AfterValidator(str.lower)]
EventIcon = Annotated[str, AfterValidator(normalize_calendar_event_icon)]
OptionalSourceName = Annotated[str, Field(max_length=200), AfterValidator(lambda v: v.strip() or None)]


class CalendarEventCreate(BaseModel):
    """Create a new calendar event."""
    family_id: int = Field(..., description="Family ID")
    title: str = Field(..., description="Event title")
    starts_at: datetime = Field(..., description="Start date/time (ISO 8601)")
    ends_at: Optional[datetime] = Field(None, description="End date/time (null for single-point events)")
    description: Optional[str] = Field(None, description="Event description")
    location: Optional[str] = Field(None, max_length=500, description="Free-form place name or address for the event")
    all_day: bool = Field(False, description="Whether this is an all-day event")
    display_as_context: bool = Field(False, description="Show this all-day event as persistent day context on shared displays")
    recurrence: Optional[str] = Field(None, description="Recurrence rule: 'daily', 'weekly', 'biweekly', 'monthly', 'monthly_weekday' (same weekday position as the start, e.g. 2nd Thursday), 'monthly_last_weekday' (last such weekday of the month), 'yearly', 'yearly_weekday' (same weekday position in the start's month, e.g. 4th Thursday of November), or 'yearly_last_weekday'")
    recurrence_end: Optional[datetime] = Field(None, description="End date for recurrence (null = indefinite)")
    recurrence_weekdays: Optional[list[int]] = Field(None, description="Weekdays (0 = Monday to 6 = Sunday) a weekly or biweekly event repeats on; null or omitted means the weekday of starts_at")
    assigned_to: Optional[Union[list[int], str]] = Field(None, description="Assigned members: null (nobody), 'all' (whole family), or list of user IDs")
    color: Optional[str] = Field(None, description="Event color as hex string (e.g. '#7c3aed')")
    category: Optional[str] = Field(None, description="Event category label")
    icon: Optional[EventIcon] = Field(None, description="Allowlisted calendar event icon key")
    remind_only_creator: bool = Field(False, description="Remind only the person creating the event (for every occurrence of a series). Other members get no reminder before it starts; assignment notices are not affected. If the creator later leaves the family, everyone is reminded again. Only the creator can change it later.")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "title": "Family Dinner", "starts_at": "2026-03-01T18:00:00", "ends_at": "2026-03-01T20:00:00", "all_day": False, "recurrence": "weekly", "recurrence_end": "2026-06-01T00:00:00", "assigned_to": [1, 3]}]
    })

    @field_validator("recurrence_weekdays")
    @classmethod
    def validate_recurrence_weekdays(cls, v: Optional[list[int]]) -> Optional[list[int]]:
        if v is not None and any(day < 0 or day > 6 for day in v):
            raise ValueError("recurrence_weekdays must contain weekdays from 0 (Monday) to 6 (Sunday)")
        return v


class CalendarEventUpdate(BaseModel):
    """Update an existing calendar event (partial update)."""
    title: Optional[str] = Field(None, description="Event title")
    starts_at: Optional[datetime] = Field(None, description="Start date/time")
    ends_at: Optional[datetime] = Field(None, description="End date/time; null clears it, omission preserves it")
    description: Optional[str] = Field(None, description="Event description")
    location: Optional[str] = Field(None, max_length=500, description="Free-form place name or address for the event, or null to clear it")
    all_day: Optional[bool] = Field(None, description="Whether this is an all-day event")
    display_as_context: Optional[bool] = Field(None, description="Local display preference; omission preserves it")
    recurrence: Optional[str] = Field(None, description="Recurrence rule: 'daily', 'weekly', 'biweekly', 'monthly', 'monthly_weekday', 'monthly_last_weekday', 'yearly', 'yearly_weekday', 'yearly_last_weekday', or null to remove")
    recurrence_end: Optional[datetime] = Field(None, description="End date for recurrence; null clears it, omission preserves it")
    recurrence_weekdays: Optional[list[int]] = Field(None, description="Weekdays (0 = Monday to 6 = Sunday) a weekly or biweekly event repeats on; null means the weekday of starts_at, omission preserves it")
    assigned_to: Optional[Union[list[int], str]] = Field(None, description="Assigned members: null (nobody), 'all' (whole family), or list of user IDs")
    color: Optional[str] = Field(None, description="Event color as hex string")
    category: Optional[str] = Field(None, description="Event category label")
    icon: Optional[EventIcon] = Field(None, description="Allowlisted calendar event icon key")
    remind_only_creator: Optional[bool] = Field(None, description="True reminds only the event's creator (for every occurrence of a series), false reminds every member; null or omission leaves it unchanged. Only the creator can change it: anyone else gets 403 EVENT_REMINDER_CREATOR_ONLY, unless the value sent is the current one.")
    occurrence_start: Optional[datetime] = Field(None, description="Original start of a single unchanged occurrence of a local or imported recurring series to edit; creates a changed-occurrence row instead of modifying the whole series")

    @field_validator("recurrence_weekdays")
    @classmethod
    def validate_recurrence_weekdays(cls, v: Optional[list[int]]) -> Optional[list[int]]:
        if v is not None and any(day < 0 or day > 6 for day in v):
            raise ValueError("recurrence_weekdays must contain weekdays from 0 (Monday) to 6 (Sunday)")
        return v


class CalendarEventBaseResponse(BaseModel):
    """Calendar event with recurrence metadata, the same for every member."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Event ID")
    family_id: int = Field(..., description="Family ID")
    title: str = Field(..., description="Event title")
    starts_at: datetime = Field(..., description="Start date/time")
    ends_at: Optional[datetime] = Field(None, description="End date/time")
    description: Optional[str] = Field(None, description="Event description")
    location: Optional[str] = Field(None, description="Free-form place name or address for the event")
    all_day: bool = Field(..., description="All-day event flag")
    display_as_context: bool = Field(False, description="Show this all-day event as day context on shared displays")
    recurrence: Optional[str] = Field(None, description="Recurrence rule if set")
    recurrence_end: Optional[datetime] = Field(None, description="Recurrence end date")
    recurrence_weekdays: Optional[list[int]] = Field(None, description="Weekdays (0 = Monday) a weekly or biweekly event repeats on; null means the weekday of starts_at")
    is_recurring: bool = Field(False, description="True if this is a generated occurrence of a recurring event")
    occurrence_date: Optional[str] = Field(None, description="Date of this specific occurrence (YYYY-MM-DD)")
    recurrence_id: Optional[datetime] = Field(None, description="Original start of the series occurrence this event replaces, if it is a changed occurrence of a recurring series")
    assigned_to: Optional[Union[list[int], str]] = Field(None, description="Assigned members: null, 'all', or list of user IDs")
    color: Optional[str] = Field(None, description="Event color as hex string")
    category: Optional[str] = Field(None, description="Event category label")
    icon: Optional[str] = Field(None, description="Allowlisted calendar event icon key")
    created_by_user_id: Optional[int] = Field(None, description="User who created the event; for a changed occurrence of a series, the series' creator")
    remind_only_creator: bool = Field(False, description="True if only the creator (created_by_user_id) is reminded before the event starts. While the creator is no longer in the family, everyone is reminded.")
    created_at: datetime = Field(..., description="Creation timestamp")
    source_type: str = Field("local", description="Where the event came from: 'local', 'import', or 'subscription'")
    source_name: Optional[str] = Field(None, description="Human-readable name of the source feed (e.g. 'Apple Holidays')")
    source_url: Optional[str] = Field(None, description="Subscription URL for refreshable feeds")
    imported_at: Optional[datetime] = Field(None, description="When the event was first imported")
    last_synced_at: Optional[datetime] = Field(None, description="Last time an external feed was refreshed or re-imported")
    sync_status: Optional[str] = Field(None, description="Current external sync state, e.g. ok or error")


class CalendarEventResponse(CalendarEventBaseResponse):
    """Calendar event with recurrence metadata and the signed-in user's reminder state."""
    reminder_muted: Optional[Literal["series", "occurrence"]] = Field(None, description="Whether the signed-in user took themselves off the reminder for this event or occurrence: 'series' for the whole series (or the whole single event), 'occurrence' for this occurrence only, null when they get it. Only reminders are affected, not who takes part.")
    series_starts_at: Optional[datetime] = Field(None, exclude_if=lambda v: v is None, description="Start of the first occurrence stored on a local or imported recurring series")
    series_ends_at: Optional[datetime] = Field(None, exclude_if=lambda v: v is None, description="End of the first occurrence stored on a local or imported recurring series (not recurrence_end)")


class DashboardEventResponse(CalendarEventBaseResponse):
    """Upcoming event on the dashboard. The summary is shared by the whole
    family, so it carries no personal reminder state; the calendar list has it."""


class EventReminderMuteRequest(BaseModel):
    """Take the signed-in user off an event's reminder."""
    scope: Literal["occurrence", "series"] = Field("series", description="'series' mutes every occurrence of a series (a single event is always muted as a whole); 'occurrence' mutes only the occurrence starting at occurrence_start and lifts a mute of the whole series")
    occurrence_start: Optional[datetime] = Field(None, description="Start of the occurrence as the calendar lists it (local wall time, or an instant with offset); needed for scope 'occurrence' unless the event is a changed occurrence")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"scope": "occurrence", "occurrence_start": "2026-12-01T09:00:00"}, {"scope": "series"}]
    })


class EventReminderMuteResponse(BaseModel):
    """The signed-in user's reminder state for an event or occurrence."""
    event_id: int = Field(..., description="Event ID from the request")
    occurrence_start: Optional[datetime] = Field(None, description="Occurrence from the request, if any")
    reminder_muted: Optional[Literal["series", "occurrence"]] = Field(None, description="'series', 'occurrence', or null when the user gets the reminder")


class PaginatedCalendarEvents(BaseModel):
    """Paginated list of calendar events."""
    items: list[CalendarEventResponse] = Field(..., description="Calendar events")
    total: int = Field(..., description="Total number of events")
    offset: int = Field(..., description="Current offset")
    limit: int = Field(..., description="Page size")


class CalendarIcsImport(BaseModel):
    """Import calendar events from ICS text.

    When ``source_name`` or ``source_url`` is provided the imported
    rows keep that provenance label. Unchanged imported rows are merged
    on re-import by VEVENT UID; optional ``color`` and ``icon`` are
    applied on create and only updated on re-import when provided.
    """
    family_id: int = Field(..., description="Target family ID")
    ics_text: str = Field(..., description="Raw ICS/iCalendar file content")
    source_name: Optional[OptionalSourceName] = Field(
        None,
        description="Optional human-readable label for the imported file (e.g. 'Waste Collection')",
    )
    source_url: Optional[str] = Field(
        None,
        max_length=500,
        description="Optional subscription URL the ICS was fetched from",
    )
    color: Optional[HexColor] = Field(None, description="Optional event color as hex string (e.g. '#71a4dc')")
    icon: Optional[EventIcon] = Field(None, description="Optional allowlisted calendar event icon key")


class CalendarIcsSubscribe(BaseModel):
    """Subscribe to (or refresh) an external ICS URL.

    Tribu fetches ``source_url`` once per call and merges the events
    into the family calendar. Rows are tagged ``source_type="subscription"``
    so a later refresh of the same URL upserts the same rows by VEVENT
    UID instead of duplicating them.
    """
    family_id: int = Field(..., description="Target family ID")
    source_url: str = Field(
        ...,
        max_length=500,
        description="External http(s) URL of the ICS feed",
    )
    source_name: Optional[str] = Field(
        None,
        max_length=200,
        description="Optional human-readable label for the feed (e.g. 'Public Holidays')",
    )


class CalendarSubscriptionCreate(BaseModel):
    """Create or refresh a managed external ICS subscription feed."""
    family_id: int = Field(..., description="Target family ID")
    source_url: str = Field(..., max_length=500, description="External http(s) URL of the ICS feed")
    source_name: Optional[str] = Field(None, max_length=200, description="Optional human-readable feed label")
    color: Optional[HexColor] = Field(None, description="Optional feed color as hex string (e.g. '#71a4dc')")


FeedName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class CalendarSubscriptionUpdate(BaseModel):
    """Update a managed external ICS subscription feed."""
    name: Optional[FeedName] = Field(None, description="Feed display name (1 to 200 characters)")
    color: Optional[HexColor] = Field(None, description="Feed color as hex string (e.g. '#71a4dc'), or null to reset")

    @model_validator(mode="after")
    def validate_fields(self):
        if not self.model_fields_set:
            raise ValueError("Provide at least one field to update")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("Feed name cannot be null")
        return self


class CalendarSubscriptionSyncResponse(BaseModel):
    """One refresh attempt for a managed calendar subscription."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    subscription_id: int
    family_id: int
    started_at: datetime
    finished_at: Optional[datetime] = None
    status: str
    created: int = 0
    updated: int = 0
    skipped: int = 0
    error_count: int = 0
    error_summary: Optional[str] = None


class CalendarSubscriptionResponse(BaseModel):
    """Managed external ICS subscription feed with latest sync status."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    family_id: int
    name: str
    source_url: str
    color: Optional[str] = None
    status: str
    last_synced_at: Optional[datetime] = None
    last_sync_status: Optional[str] = None
    last_sync_error: Optional[str] = None
    last_created: int = 0
    last_updated: int = 0
    last_skipped: int = 0
    created_by_user_id: Optional[int] = None
    created_at: datetime
    updated_at: datetime
    sync_history: list[CalendarSubscriptionSyncResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

class TaskCreate(BaseModel):
    """Create a new task."""
    family_id: int = Field(..., description="Family ID")
    title: str = Field(min_length=1, max_length=240, description="Task title")
    description: Optional[str] = Field(None, description="Task description")
    priority: str = Field("normal", description="Priority: 'low', 'normal', or 'high'")
    due_date: Optional[datetime] = Field(None, description="Due date (ISO 8601)")
    due_is_date: bool = Field(False, description="Whether the due date has date-only precision")
    recurrence: Optional[str] = Field(None, description="Recurrence: 'daily', 'weekly', 'biweekly', 'monthly', 'monthly_first_<weekday>', or 'yearly'")
    assigned_to_user_id: Optional[int] = Field(None, description="User ID to assign the task to")
    token_reward_amount: Optional[int] = Field(None, ge=0, description="Tokens awarded on completion")
    token_require_confirmation: bool = Field(True, description="Require adult confirmation before awarding tokens")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "title": "Buy groceries", "priority": "high", "due_date": "2026-03-01T10:00:00", "recurrence": "weekly"}]
    })


class TaskUpdate(BaseModel):
    """Update an existing task (partial update)."""
    title: Optional[str] = Field(None, min_length=1, max_length=240, description="Task title")
    description: Optional[str] = Field(None, description="Task description")
    status: Optional[str] = Field(None, description="Status: 'open' or 'done'")
    priority: Optional[str] = Field(None, description="Priority: 'low', 'normal', or 'high'")
    due_date: Optional[datetime] = Field(None, description="Due date")
    due_is_date: Optional[bool] = Field(None, description="Whether the due date has date-only precision")
    recurrence: Optional[str] = Field(None, description="Recurrence: 'daily', 'weekly', 'biweekly', 'monthly', 'monthly_first_<weekday>', or 'yearly'")
    assigned_to_user_id: Optional[int] = Field(None, description="Assigned user ID")
    token_reward_amount: Optional[int] = Field(None, ge=0, description="Tokens awarded on completion")
    token_require_confirmation: Optional[bool] = Field(None, description="Require adult confirmation")


class TaskResponse(BaseModel):
    """Task with full details."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Task ID")
    family_id: int = Field(..., description="Family ID")
    title: str = Field(..., description="Task title")
    description: Optional[str] = Field(None, description="Task description")
    status: str = Field(..., description="Status: 'open' or 'done'")
    priority: str = Field(..., description="Priority: 'low', 'normal', or 'high'")
    due_date: Optional[datetime] = Field(None, description="Due date")
    due_is_date: bool = Field(False, description="Whether the due date has date-only precision")
    recurrence: Optional[str] = Field(None, description="Recurrence: 'daily', 'weekly', 'biweekly', 'monthly', 'monthly_first_<weekday>', or 'yearly'")
    assigned_to_user_id: Optional[int] = Field(None, description="Assigned user ID")
    created_by_user_id: Optional[int] = Field(None, description="Creator user ID")
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")
    completed_at: Optional[datetime] = Field(None, description="Completion timestamp")
    token_reward_amount: Optional[int] = Field(None, description="Tokens awarded on completion")
    token_require_confirmation: bool = Field(True, description="Require adult confirmation")
    duty_id: Optional[int] = Field(None, description="Weekly duty this task was created for")
    duty_date: Optional[date] = Field(None, description="Date of the weekly duty this task was created for")


class PaginatedTasks(BaseModel):
    """Paginated list of tasks."""
    items: list[TaskResponse] = Field(..., description="Tasks")
    total: int = Field(..., description="Total number of tasks")
    offset: int = Field(..., description="Current offset")
    limit: int = Field(..., description="Page size")


# ---------------------------------------------------------------------------
# Weekly duties
# ---------------------------------------------------------------------------

class DutySlotInput(BaseModel):
    """A weekday a duty happens on and who does it by default."""
    model_config = ConfigDict(from_attributes=True)

    weekday: int = Field(..., ge=0, le=6, description="Weekday, 0 = Monday to 6 = Sunday")
    assigned_to_user_id: Optional[int] = Field(None, description="Default person for this weekday; null leaves it unassigned")
    alternate_assigned_to_user_id: Optional[int] = Field(None, description="Person in week B when the duty alternates")
    due_time: Optional[time] = Field(None, description="Local time on this weekday when it differs from the duty's time")


def _unique_weekdays(slots: Optional[list[DutySlotInput]]) -> Optional[list[DutySlotInput]]:
    if slots is not None and len({slot.weekday for slot in slots}) != len(slots):
        raise ValueError("each weekday may appear only once")
    return slots


def _monday(value: Optional[date]) -> Optional[date]:
    if value is not None and value.weekday() != 0:
        raise ValueError("alternate_from must be a Monday")
    return value


class DutyCreate(BaseModel):
    """Create a weekly duty."""
    family_id: int = Field(..., description="Family ID")
    title: str = Field(min_length=1, max_length=240, pattern=r".*\S.*", description="Duty title")
    due_time: Optional[time] = Field(None, description="Local time the duty is due; null means the whole day")
    slots: list[DutySlotInput] = Field(min_length=1, max_length=7, description="Weekdays with their default person")
    alternate_from: Optional[date] = Field(None, description="Monday of a week A to alternate people every other week; null means every week alike")

    @field_validator("slots")
    @classmethod
    def validate_slots(cls, v):
        return _unique_weekdays(v)

    @field_validator("alternate_from")
    @classmethod
    def validate_alternate_from(cls, v):
        return _monday(v)

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "title": "Pick up the kids", "due_time": "15:30", "slots": [
            {"weekday": 0, "assigned_to_user_id": 1}, {"weekday": 1, "assigned_to_user_id": 1},
            {"weekday": 2, "assigned_to_user_id": 2}, {"weekday": 3, "assigned_to_user_id": 2},
            {"weekday": 4, "assigned_to_user_id": 2},
        ]}]
    })


class DutyUpdate(BaseModel):
    """Change a weekly duty; slots replace the whole weekly pattern."""
    title: Optional[str] = Field(None, min_length=1, max_length=240, pattern=r".*\S.*", description="Duty title")
    due_time: Optional[time] = Field(None, description="Local due time; null makes it a whole-day duty, omission preserves it")
    slots: Optional[list[DutySlotInput]] = Field(None, min_length=1, max_length=7, description="New weekly pattern")
    alternate_from: Optional[date] = Field(None, description="Monday of a week A; null stops alternating, omission preserves it")

    @field_validator("slots")
    @classmethod
    def validate_slots(cls, v):
        return _unique_weekdays(v)

    @field_validator("alternate_from")
    @classmethod
    def validate_alternate_from(cls, v):
        return _monday(v)


class DutyExceptionInput(BaseModel):
    """Who takes one date of a duty, or that it is skipped."""
    assigned_to_user_id: Optional[int] = Field(None, description="Person for this date; null leaves it unassigned")
    skipped: bool = Field(False, description="Skip this date")


class DutyExceptionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    date: Annotated[date, Field(description="Date the exception applies to")]
    assigned_to_user_id: Optional[int] = Field(None, description="Person for this date")
    skipped: bool = Field(False, description="Whether the date is skipped")


class DutyPauseInput(BaseModel):
    """A time without the duty, both days included."""
    start: date = Field(..., description="First day of the pause")
    end: date = Field(..., description="Last day of the pause")


class DutyPauseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Pause ID")
    start: date = Field(..., description="First day of the pause")
    end: date = Field(..., description="Last day of the pause")


class DutyResponse(BaseModel):
    """A weekly duty with its pattern and its exceptions from today on."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Duty ID")
    family_id: int = Field(..., description="Family ID")
    title: str = Field(..., description="Duty title")
    due_time: Optional[time] = Field(None, description="Local due time; null means the whole day")
    alternate_from: Optional[date] = Field(None, description="Monday of a week A when people alternate every other week")
    slots: list[DutySlotInput] = Field(..., description="Weekdays with their default person")
    exceptions: list[DutyExceptionResponse] = Field(..., description="Exceptions from today on")
    pauses: list[DutyPauseResponse] = Field(default_factory=list, description="Pauses that have not ended yet")


class DutyOccurrenceResponse(BaseModel):
    """One date of a duty with the person who does it."""
    duty_id: int = Field(..., description="Duty ID")
    title: str = Field(..., description="Duty title")
    date: Annotated[date, Field(description="Date")]
    due_time: Optional[time] = Field(None, description="Local due time; null means the whole day")
    assigned_to_user_id: Optional[int] = Field(None, description="Person for this date")
    default_assigned_to_user_id: Optional[int] = Field(None, description="Person from the weekly pattern")
    skipped: bool = Field(False, description="Whether the date is skipped")
    paused: bool = Field(False, description="Whether the date falls in a pause of the duty")
    is_exception: bool = Field(False, description="Whether this date differs from the weekly pattern")
    task_id: Optional[int] = Field(None, description="Task created for this date, once it is in range")
    task_status: Optional[str] = Field(None, description="Status of that task")


# ---------------------------------------------------------------------------
# Shopping
# ---------------------------------------------------------------------------

class ShoppingProductDetails(BaseModel):
    notes: Optional[str] = Field(None, max_length=500)
    photo: Optional[str] = Field(None, max_length=700000, pattern=r"^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$")
    priority: Literal["normal", "urgent"] = "normal"

    @field_validator("photo")
    @classmethod
    def validate_product_photo(cls, value):
        return ProfileImageUpdate.validate_profile_image(value) if value else None


class ShoppingListCreate(BaseModel):
    """Create a new shopping list."""
    category_order: list[Annotated[str, Field(min_length=1, max_length=100, pattern=r".*\S.*")]] = Field(default_factory=list, max_length=100)
    icon: Literal["cart", "heart", "coffee", "bag", "home"] = "cart"
    family_id: int = Field(..., description="Family ID")
    name: str = Field(min_length=1, max_length=100, description="List name")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "name": "Weekly Groceries"}]
    })


class ShoppingListUpdate(BaseModel):
    """Rename a shopping list."""
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    category_order: Optional[list[Annotated[str, Field(min_length=1, max_length=100, pattern=r".*\S.*")]]] = Field(None, max_length=100)
    icon: Optional[Literal["cart", "heart", "coffee", "bag", "home"]] = None


class ShoppingListShopper(BaseModel):
    """Someone who is out shopping with a list right now."""
    user_id: int = Field(..., description="The shopper's user ID")
    display_name: str = Field(..., description="The shopper's name")
    since: datetime = Field(..., description="When shopping mode started")


class ShoppingTripUpdate(BaseModel):
    """Start or end shopping mode for a list."""
    active: bool = Field(..., description="True when shopping mode starts, false when it ends")


class ShoppingListResponse(BaseModel):
    """Shopping list with item counts."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="List ID")
    category_order: list[Annotated[str, Field(min_length=1, max_length=100, pattern=r".*\S.*")]] = Field(default_factory=list, max_length=100)
    icon: Literal["cart", "heart", "coffee", "bag", "home"] = "cart"
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., description="List name")
    created_by_user_id: Optional[int] = Field(None, description="Creator user ID")
    created_at: datetime = Field(..., description="Creation timestamp")
    item_count: int = Field(0, description="Total number of items")
    checked_count: int = Field(0, description="Number of checked items")
    shopper: Optional[ShoppingListShopper] = Field(None, description="Who is shopping with this list right now")


class ShoppingItemCreate(ShoppingProductDetails):
    """Add an item to a shopping list."""
    name: str = Field(min_length=1, max_length=200, description="Item name")
    spec: Optional[str] = Field(None, max_length=200, description="Specification (e.g. '500g', 'organic')")
    category: Optional[str] = Field(None, max_length=100, description="Optional category or aisle label")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"name": "Milk", "spec": "1L, whole", "category": "Dairy"}]
    })


class ShoppingItemExpectedState(BaseModel):
    """Conditional status change bound to the original list and observed state."""
    list_id: int
    checked: bool
    checked_at: Optional[datetime] = None


class ShoppingItemUpdate(ShoppingProductDetails):
    """Update a shopping item (partial update)."""
    name: Optional[str] = Field(None, min_length=1, max_length=200, description="Item name")
    spec: Optional[str] = Field(None, max_length=200, description="Item specification")
    category: Optional[str] = Field(None, max_length=100, description="Optional category or aisle label")
    checked: Optional[bool] = Field(None, description="Check/uncheck the item")
    expected_state: Optional[ShoppingItemExpectedState] = None
    list_id: Optional[int] = Field(None, description="Move the item to another shopping list in the same family")


class ShoppingItemObservedState(BaseModel):
    """An item as last seen on its list. Only the fields sent are compared."""
    model_config = ConfigDict(extra="forbid")

    list_id: int
    name: Optional[str] = None
    spec: Optional[str] = None
    category: Optional[str] = None
    notes: Optional[str] = None
    priority: Optional[str] = None
    checked: Optional[bool] = None
    checked_at: Optional[datetime] = None
    archived: Optional[bool] = None
    source: Optional[str] = None
    photo_thumbnail: Optional[str] = None


class ShoppingItemDelete(BaseModel):
    """Delete a shopping item only if it is still as last seen."""
    model_config = ConfigDict(extra="forbid")

    expected_state: Optional[ShoppingItemObservedState] = None


class ShoppingItemResponse(ShoppingProductDetails):
    """Shopping item with metadata."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Item ID")
    list_id: int = Field(..., description="Parent list ID")
    name: str = Field(..., description="Item name")
    spec: Optional[str] = Field(None, description="Item specification")
    category: Optional[str] = Field(None, description="Optional category or aisle label")
    archived: bool = False
    checked: bool = Field(..., description="Whether the item is checked off")
    checked_at: Optional[datetime] = Field(None, description="When the item was checked")
    added_by_user_id: Optional[int] = Field(None, description="User who added the item")
    created_at: datetime = Field(..., description="Creation timestamp")
    source: Optional[str] = Field(None, description="Recipes or meals the item was added for, comma separated")
    photo_thumbnail: Optional[str] = Field(None, description="Square 128 px WebP data URL of the photo, for lists")


class ShoppingTemplateItemBase(BaseModel):
    """Reusable item stored in a shopping template."""
    name: str = Field(min_length=1, max_length=200, description="Item name")
    spec: Optional[str] = Field(None, max_length=200, description="Specification (e.g. '500g', 'organic')")
    category: Optional[str] = Field(None, max_length=100, description="Optional category or aisle label")


class ShoppingTemplateCreate(BaseModel):
    """Create a saved shopping template."""
    family_id: int = Field(..., description="Family ID")
    name: str = Field(min_length=1, max_length=100, description="Template name")
    items: list[ShoppingTemplateItemBase] = Field(default_factory=list, max_length=100, description="Template items")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{
            "family_id": 1,
            "name": "Weekly groceries",
            "items": [{"name": "Milk", "spec": "2 L", "category": "Dairy"}],
        }]
    })


class ShoppingTemplateUpdate(BaseModel):
    """Update a saved shopping template."""
    name: Optional[str] = Field(None, min_length=1, max_length=100, description="Template name")
    items: Optional[list[ShoppingTemplateItemBase]] = Field(None, max_length=100, description="Replacement item list")


class ShoppingTemplateItemResponse(BaseModel):
    """Saved template item."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Template item ID")
    template_id: int = Field(..., description="Template ID")
    name: str = Field(..., description="Item name")
    spec: Optional[str] = Field(None, description="Item specification")
    category: Optional[str] = Field(None, description="Optional category or aisle label")
    position: int = Field(0, description="Item ordering position")


class ShoppingTemplateResponse(BaseModel):
    """Saved shopping template with items."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Template ID")
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., description="Template name")
    created_by_user_id: Optional[int] = Field(None, description="Creator user ID")
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")
    item_count: int = Field(0, description="Number of template items")
    items: list[ShoppingTemplateItemResponse] = Field(default_factory=list, description="Template items")


class ShoppingTemplateApplyRequest(BaseModel):
    """Add all template items to a shopping list."""
    list_id: int = Field(..., description="Destination shopping list ID")


class ShoppingTemplateApplyResponse(BaseModel):
    """Items added from a template."""
    template_id: int = Field(..., description="Template ID")
    list_id: int = Field(..., description="Destination shopping list ID")
    added_count: int = Field(0, description="Number of added items")
    created_count: int = Field(0, description="Number of newly created rows")
    merged_count: int = Field(0, description="Number of existing rows merged or restored")
    items: list[ShoppingItemResponse] = Field(default_factory=list, description="Affected shopping items")


class ShoppingStoreLinkCreate(BaseModel):
    """Create a store search link for a family."""
    family_id: int = Field(..., description="Family ID")
    name: str = Field(min_length=1, max_length=80, description="Store name")
    url_template: str = Field(description="Search address containing {query}")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{
            "family_id": 1,
            "name": "Corner Market",
            "url_template": "https://www.example.com/search?q={query}",
        }]
    })


class ShoppingStoreLinkUpdate(BaseModel):
    """Update a store search link."""
    name: Optional[str] = Field(None, min_length=1, max_length=80, description="Store name")
    url_template: Optional[str] = Field(None, description="Search address containing {query}")


class ShoppingStoreLinkResponse(BaseModel):
    """Family store search link."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Store link ID")
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., description="Store name")
    url_template: str = Field(..., description="Search address containing {query}")
    created_by_user_id: Optional[int] = Field(None, description="Creator user ID")
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")


# ---------------------------------------------------------------------------
# Household templates
# ---------------------------------------------------------------------------

class HouseholdTemplateTaskItem(BaseModel):
    """Task row inside a reusable household planning template."""
    title: str = Field(min_length=1, max_length=200, description="Task title")
    description: Optional[str] = Field(None, max_length=500, description="Optional task details")
    priority: str = Field("normal", description="Priority: 'low', 'normal', or 'high'")
    days_offset: int = Field(0, ge=0, le=365, description="Days after the selected apply date")


class HouseholdTemplateShoppingItem(BaseModel):
    """Shopping row inside a reusable household planning template."""
    name: str = Field(min_length=1, max_length=200, description="Shopping item name")
    spec: Optional[str] = Field(None, max_length=200, description="Amount or details")
    category: Optional[str] = Field(None, max_length=100, description="Category or aisle label")


class HouseholdTemplateCreate(BaseModel):
    """Create a custom household planning template."""
    family_id: int = Field(..., description="Family ID")
    name: str = Field(min_length=1, max_length=120, description="Template name")
    description: Optional[str] = Field(None, max_length=300, description="Short template description")
    task_items: list[HouseholdTemplateTaskItem] = Field(default_factory=list, max_length=50)
    shopping_items: list[HouseholdTemplateShoppingItem] = Field(default_factory=list, max_length=100)


class HouseholdTemplateUpdate(BaseModel):
    """Update a custom household planning template."""
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    task_items: Optional[list[HouseholdTemplateTaskItem]] = Field(None, max_length=50)
    shopping_items: Optional[list[HouseholdTemplateShoppingItem]] = Field(None, max_length=100)


class HouseholdTemplateResponse(BaseModel):
    """Household planning template returned to the UI."""
    id: Union[int, str] = Field(..., description="Template ID or built-in key")
    name: str
    description: Optional[str] = None
    is_builtin: bool = False
    task_count: int = 0
    shopping_count: int = 0
    task_items: list[HouseholdTemplateTaskItem] = Field(default_factory=list)
    shopping_items: list[HouseholdTemplateShoppingItem] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class HouseholdTemplateApplyRequest(BaseModel):
    """Apply a household template to a selected date."""
    family_id: Optional[int] = Field(None, description="Family ID, required for built-in templates")
    target_date: date = Field(..., description="Date used as the start for task due dates")
    shopping_list_id: Optional[int] = Field(None, description="Existing shopping list to append to")
    shopping_list_name: Optional[str] = Field(None, min_length=1, max_length=100, description="Create a new shopping list with this name")


class HouseholdTemplateApplyResponse(BaseModel):
    """Objects created by applying a household template."""
    template_id: Union[int, str]
    created_task_count: int = 0
    created_shopping_count: int = 0
    merged_shopping_count: int = 0
    shopping_list_id: Optional[int] = None
    tasks: list[TaskResponse] = Field(default_factory=list)
    shopping_items: list[ShoppingItemResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Contacts
# ---------------------------------------------------------------------------

class ContactCreate(BaseModel):
    """Create a new contact. If birthday_month and birthday_day are set, a birthday entry is auto-created."""
    family_id: int = Field(..., description="Family ID")
    full_name: str = Field(..., description="Contact's full name")
    email: Optional[str] = Field(None, description="Email address")
    phone: Optional[str] = Field(None, description="Phone number")
    birthday_month: Optional[int] = Field(None, description="Birthday month (1-12)")
    birthday_day: Optional[int] = Field(None, description="Birthday day (1-31)")
    birthday_year: Optional[int] = Field(None, description="Year of birth (optional, shows the age)")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "full_name": "Julia Schmidt", "email": "julia@example.com", "phone": "+49 170 1234567", "birthday_month": 3, "birthday_day": 15, "birthday_year": 1985}]
    })


class ContactResponse(BaseModel):
    """Contact entry."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Contact ID")
    family_id: int = Field(..., description="Family ID")
    full_name: str = Field(..., description="Full name")
    email: Optional[str] = Field(None, description="Email address")
    phone: Optional[str] = Field(None, description="Phone number")
    email_values: list[str] = Field(default_factory=list, description="All known email addresses")
    phone_values: list[str] = Field(default_factory=list, description="All known phone numbers")
    birthday_month: Optional[int] = Field(None, description="Birthday month (1-12)")
    birthday_day: Optional[int] = Field(None, description="Birthday day (1-31)")
    birthday_year: Optional[int] = Field(None, description="Year of birth (null if unknown)")
    organization: Optional[str] = Field(None, description="Organization a phone stored (read-only)")
    addresses: list[str] = Field(default_factory=list, description="Addresses a phone stored (read-only)")
    note: Optional[str] = Field(None, description="Note a phone stored (read-only)")
    synced: bool = Field(False, description="Whether the contact comes from phone sync (CardDAV)")
    member_user_id: Optional[int] = Field(None, description="The family member this contact is, if linked")


class ContactUpdate(BaseModel):
    """Update an existing contact (partial update). Birthday entry is auto-updated/removed."""
    full_name: Optional[str] = Field(None, description="Contact's full name")
    email: Optional[str] = Field(None, description="Email address")
    phone: Optional[str] = Field(None, description="Phone number")
    birthday_month: Optional[int] = Field(None, description="Birthday month (1-12)")
    birthday_day: Optional[int] = Field(None, description="Birthday day (1-31)")
    birthday_year: Optional[int] = Field(None, description="Year of birth; send explicitly null to clear")


class ContactDuplicateGroup(BaseModel):
    """Contacts that look like the same person."""
    contact_ids: list[int] = Field(..., description="The contacts, oldest first")
    reasons: list[str] = Field(..., description="What they share: email, phone, name, first_name and/or birthday")
    member_user_id: Optional[int] = Field(None, description="Set when the contact looks like this family member")


class ContactMerge(BaseModel):
    """Fold contacts into one."""
    family_id: int = Field(..., description="Family ID")
    keep_id: int = Field(..., description="The contact that stays")
    merge_ids: list[int] = Field(..., min_length=1, description="Contacts folded into it and deleted")


class ContactDuplicateDismiss(BaseModel):
    """Mark contacts, or a contact and a family member, as different people."""
    family_id: int = Field(..., description="Family ID")
    contact_ids: list[int] = Field(..., min_length=1, description="Contacts that are not the same person")
    member_user_id: Optional[int] = Field(None, description="A family member the contacts are not")


class ContactMemberLink(BaseModel):
    """Say which family member a contact is, or none."""
    family_id: int = Field(..., description="Family ID")
    member_user_id: Optional[int] = Field(None, description="The member, or null to unlink")


class ContactsCsvImport(BaseModel):
    """Import contacts from CSV text."""
    family_id: int = Field(..., description="Target family ID")
    csv_text: str = Field(..., description="CSV content (columns: full_name, email, phone, birthday_month, birthday_day, optional birthday_year)")


# ---------------------------------------------------------------------------
# Birthdays
# ---------------------------------------------------------------------------

class BirthdayCreate(BaseModel):
    """Create a birthday entry."""
    family_id: int = Field(..., description="Family ID")
    person_name: str = Field(..., description="Person's name")
    month: int = Field(..., description="Birthday month (1-12)")
    day: int = Field(..., description="Birthday day (1-31)")
    year: Optional[int] = Field(None, description="Birth year (optional, enables age display)")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"family_id": 1, "person_name": "Grandma Ilse", "month": 5, "day": 22, "year": 1948}]
    })


class BirthdayUpdate(BaseModel):
    """Update a birthday entry (partial update)."""
    person_name: Optional[str] = Field(None, description="Person's name")
    month: Optional[int] = Field(None, description="Birthday month (1-12)")
    day: Optional[int] = Field(None, description="Birthday day (1-31)")
    year: Optional[int] = Field(None, description="Birth year; send explicitly null to clear")


class BirthdayResponse(BaseModel):
    """Birthday entry."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Birthday ID")
    family_id: int = Field(..., description="Family ID")
    person_name: str = Field(..., description="Person's name")
    month: int = Field(..., description="Month (1-12)")
    day: int = Field(..., description="Day (1-31)")
    year: Optional[int] = Field(None, description="Birth year (null if unknown)")
    contact_id: Optional[int] = Field(
        None,
        description="Contact this birthday is synced from; null for manual entries",
    )
    member_user_id: Optional[int] = Field(
        None,
        description="Family member whose profile this birthday comes from",
    )


class UpcomingBirthday(BaseModel):
    """Upcoming birthday for the dashboard."""
    person_name: str = Field(..., description="Person's name")
    occurs_on: str = Field(..., description="Next occurrence date (YYYY-MM-DD)")
    days_until: int = Field(..., description="Days until the birthday")


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------

class DashboardSummary(BaseModel):
    """Aggregated dashboard data: upcoming events (14 days) and birthdays (28 days)."""
    family_id: int = Field(..., description="Family ID")
    next_events: list[DashboardEventResponse] = Field(..., description="Upcoming events within 14 days")
    upcoming_birthdays: list[UpcomingBirthday] = Field(..., description="Upcoming birthdays within 28 days")


class HouseholdActivityEntry(BaseModel):
    """Public-safe household activity feed item."""
    id: int = Field(..., description="Activity ID")
    actor_display_name: Optional[str] = Field(None, description="Actor display name, null if unavailable")
    action: str = Field(..., description="Stable action code")
    object_type: str = Field(..., description="Stable object type code")
    object_label: Optional[str] = Field(None, description="Short sanitized name of the object, so clients can phrase the entry in their language; null for older entries")
    summary: str = Field(..., description="Short sanitized English summary, the fallback without object_label")
    created_at: datetime = Field(..., description="Activity timestamp")


class PaginatedHouseholdActivity(BaseModel):
    """Paginated household activity feed."""
    items: list[HouseholdActivityEntry] = Field(..., description="Activity entries")
    total: int = Field(..., description="Total matching entries")
    offset: int = Field(..., description="Pagination offset")
    limit: int = Field(..., description="Pagination limit")


# ---------------------------------------------------------------------------
# Quick capture
# ---------------------------------------------------------------------------

class QuickCaptureDestination(str, Enum):
    """Supported destinations for a captured note."""
    inbox = "inbox"
    task = "task"
    shopping = "shopping"


class QuickCaptureCreate(BaseModel):
    """Create a quick capture item or route it directly. Children can only
    capture into the inbox, as a suggestion for the adults."""
    family_id: int = Field(..., description="Family ID")
    text: str = Field(min_length=1, max_length=240, description="Captured text")
    destination: QuickCaptureDestination = Field(QuickCaptureDestination.inbox, description="Where to send the capture")


class QuickCaptureInboxItem(BaseModel):
    """Inbox item awaiting triage."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Inbox item ID")
    text: str = Field(..., description="Captured text")
    status: str = Field(..., description="Status: open, converted, or dismissed")
    suggested_by_user_id: Optional[int] = Field(None, description="The child who suggested this entry, for adults to confirm")
    converted_to: Optional[str] = Field(None, description="Destination after conversion")
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")


class QuickCaptureResponse(BaseModel):
    """Result of a quick capture action."""
    destination: QuickCaptureDestination = Field(..., description="Resolved destination")
    inbox_item: Optional[QuickCaptureInboxItem] = Field(None, description="Created inbox item")
    created_item: Optional[Union[TaskResponse, ShoppingItemResponse]] = Field(None, description="Created task or shopping item")


class PaginatedQuickCaptureInbox(BaseModel):
    """Paginated quick capture inbox."""
    items: list[QuickCaptureInboxItem] = Field(..., description="Inbox items")
    total: int = Field(..., description="Total matching entries")
    offset: int = Field(..., description="Pagination offset")
    limit: int = Field(..., description="Pagination limit")


class QuickCaptureConvertRequest(BaseModel):
    """Convert an inbox item to a destination."""
    destination: QuickCaptureDestination = Field(..., description="Conversion destination")


class QuickCaptureConvertResponse(BaseModel):
    """Converted or dismissed inbox item response."""
    status: str = Field(..., description="New inbox item status")
    converted_to: Optional[QuickCaptureDestination] = Field(None, description="Destination after conversion")
    inbox_item: QuickCaptureInboxItem = Field(..., description="Updated inbox item")
    converted_item: Optional[Union[TaskResponse, ShoppingItemResponse]] = Field(None, description="Created task or shopping item")


# ---------------------------------------------------------------------------
# Personal Access Tokens (PAT)
# ---------------------------------------------------------------------------

class PATCreate(BaseModel):
    """Create a personal access token for API automation."""
    name: str = Field(min_length=1, max_length=100, description="Token name (for your reference)")
    scopes: list[str] = Field(["*"], description="List of scopes (e.g. ['calendar:read', 'tasks:write']). Use ['*'] for full access.")
    expires_at: Optional[datetime] = Field(None, description="Expiration date (null = never expires)")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"name": "Home Assistant", "scopes": ["calendar:read", "tasks:read"], "expires_at": "2027-01-01T00:00:00"}]
    })


SAFE_DAV_FAILURE_REASONS = {
    "auth_failed",
    "scope_mismatch",
    "token_expired",
    "malformed_request",
    "not_found",
    "server_error",
}


class PATResponse(BaseModel):
    """Personal access token metadata (token value is NOT returned after creation)."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Token ID")
    name: str = Field(..., description="Token name")
    scopes: str = Field(..., description="Comma-separated scopes")
    expires_at: Optional[datetime] = Field(None, description="Expiration date")
    last_used_at: Optional[datetime] = Field(None, description="Last usage timestamp")
    last_dav_success_at: Optional[datetime] = Field(None, description="Last successful DAV request timestamp")
    last_dav_failure_at: Optional[datetime] = Field(None, description="Last failed DAV request timestamp")
    last_dav_failure_reason: Optional[str] = Field(None, description="Safe DAV failure category")
    created_at: datetime = Field(..., description="Creation timestamp")

    @field_validator("last_dav_failure_reason")
    @classmethod
    def safe_dav_failure_reason(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value in SAFE_DAV_FAILURE_REASONS:
            return value
        return "unknown"


class PATCreatedResponse(BaseModel):
    """Newly created PAT. The token value is only shown once."""
    token: str = Field(..., description="Full token value (prefixed with tribu_pat_). Save this — it cannot be retrieved again.")
    pat: PATResponse = Field(..., description="Token metadata")


# ---------------------------------------------------------------------------
# Backup
# ---------------------------------------------------------------------------

class BackupSchedule(str, Enum):
    """Automatic backup schedule."""
    off = "off"
    daily = "daily"
    weekly = "weekly"
    monthly = "monthly"


class BackupConfigResponse(BaseModel):
    """Current backup configuration."""
    schedule: BackupSchedule = Field(BackupSchedule.off, description="Backup schedule")
    retention: int = Field(7, description="Number of backups to keep")
    last_backup: Optional[datetime] = Field(None, description="Timestamp of last backup")
    last_backup_status: Optional[str] = Field(None, description="Status of last backup: 'ok' or error message")


class BackupConfigUpdate(BaseModel):
    """Update backup configuration."""
    schedule: BackupSchedule = Field(..., description="Backup schedule: 'off', 'daily', 'weekly', or 'monthly'")
    retention: int = Field(ge=1, le=100, default=7, description="Number of backups to retain (1-100)")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"schedule": "daily", "retention": 14}]
    })


class BackupEntry(BaseModel):
    """Backup file metadata."""
    filename: str = Field(..., description="Backup filename")
    size_bytes: int = Field(..., description="File size in bytes")
    created_at: datetime = Field(..., description="Backup creation timestamp")
    alembic_revision: Optional[str] = Field(None, description="Database migration revision at backup time")
    pg_version: Optional[str] = Field(None, description="PostgreSQL version at backup time")


class BackupStatusLatestExport(BaseModel):
    """Public-safe latest backup export metadata."""
    filename: str = Field(..., description="Backup filename")
    size_bytes: int = Field(..., description="File size in bytes")
    created_at: datetime = Field(..., description="Backup creation timestamp")


class SystemCrash(BaseModel):
    started_at: datetime = Field(..., description="When the process started (UTC)")
    stopped_at: datetime = Field(..., description="Last sign of life before it died (UTC)")
    version: Optional[str] = Field(None, description="Backend version the process ran")


class SystemStatusResponse(BaseModel):
    """Health of the backend processes, for the instance admin."""
    version: str = Field(..., description="Running backend version")
    started_at: Optional[datetime] = Field(None, description="When the answering process started (UTC)")
    crashes_last_day: int = Field(..., description="Processes that stopped without shutting down in the last 24 hours")
    crashes_last_week: int = Field(..., description="Processes that stopped without shutting down in the last 7 days")
    recent_crashes: list[SystemCrash] = Field(default_factory=list, description="Latest unexpected stops, newest first")
    rss_bytes: Optional[int] = Field(None, description="Resident memory of the answering process, if known")
    limit_bytes: Optional[int] = Field(None, description="Container memory limit, if one is set")


class BackupStatusResponse(BaseModel):
    """Public-safe backup confidence metadata for admins."""
    database_backend: str = Field(..., description="Stable detected database backend code")
    backup_dir: str = Field(..., description="Public storage location code for backups")
    has_backups: bool = Field(..., description="Whether any backup files are available")
    latest_backup: Optional[BackupStatusLatestExport] = Field(None, description="Most recent public-safe backup metadata")
    included_domains: list[str] = Field(..., description="Stable data-domain codes included in database backups")
    excluded_domains: list[str] = Field(..., description="Stable deployment-domain codes not included in database backups")
    restore_supported: str = Field(..., description="Supported restore path identifier")
    restore_runbook: str = Field(..., description="Stable backup and restore runbook code")


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------

class NotificationResponse(BaseModel):
    """User notification."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Notification ID")
    type: str = Field(..., description="Notification type (e.g. 'reminder', 'birthday')")
    title: str = Field(..., description="Notification title")
    body: Optional[str] = Field(None, description="Notification body text")
    link: Optional[str] = Field(None, description="Deep link to related content")
    read: bool = Field(..., description="Whether the notification has been read")
    created_at: datetime = Field(..., description="Creation timestamp")
    read_at: Optional[datetime] = Field(None, description="When it was marked read (UTC); read notifications are removed a week later")
    expires_at: Optional[datetime] = Field(None, description="When a time-bound reminder stops being shown (UTC), e.g. the event start")


class NotificationPreferenceResponse(BaseModel):
    """User notification preferences."""
    model_config = ConfigDict(from_attributes=True)

    reminders_enabled: bool = Field(..., description="Whether event reminders are enabled")
    reminder_minutes: int = Field(..., description="Minutes before event to send reminder")
    reminder_evening_before: bool = Field(False, description="Also remind me at 18:00 local time the day before timed events")
    reminder_evening_all_day: bool = Field(False, description="Also remind me at 18:00 local time the day before all-day events")
    quiet_start: Optional[str] = Field(None, description="Quiet hours start (HH:MM format)")
    quiet_end: Optional[str] = Field(None, description="Quiet hours end (HH:MM format)")
    push_enabled: bool = Field(False, description="Whether push notifications are enabled")
    push_categories: dict[str, bool] = Field(default_factory=dict, description="Per-category browser push preferences")

    @field_validator("push_categories", mode="before")
    @classmethod
    def normalize_categories(cls, v):
        return normalize_push_categories(v)


class NotificationPreferenceUpdate(BaseModel):
    """Update notification preferences (partial update)."""
    reminders_enabled: Optional[bool] = Field(None, description="Enable/disable event reminders")
    reminder_minutes: Optional[int] = Field(None, description="Minutes before event to send reminder")
    reminder_evening_before: bool = Field(False, description="Also remind me at 18:00 local time the day before timed events")
    reminder_evening_all_day: bool = Field(False, description="Also remind me at 18:00 local time the day before all-day events")
    quiet_start: Optional[str] = Field(None, description="Quiet hours start (HH:MM)")
    quiet_end: Optional[str] = Field(None, description="Quiet hours end (HH:MM)")
    push_enabled: Optional[bool] = Field(None, description="Enable/disable push notifications")
    push_categories: Optional[dict[str, bool]] = Field(None, description="Per-category browser push preferences")

    @field_validator("push_categories", mode="before")
    @classmethod
    def normalize_categories(cls, v):
        return normalize_push_categories(v)


class NotificationActionRequest(BaseModel):
    """Run an action from a reminder notification."""
    token: str = Field(..., min_length=20, max_length=4000, description="The action token the reminder push carried")
    action: str = Field(..., description="done or snooze")


class PushSubscriptionCreate(BaseModel):
    """Register a push subscription."""
    endpoint: str = Field(..., description="Push service endpoint URL")
    p256dh: Optional[str] = Field(None, description="Client public key for browser Web Push encryption")
    auth: Optional[str] = Field(None, description="Client browser Web Push auth secret")
    platform: str = Field("web", description="Push platform: web, expo, or fcm")
    device_name: Optional[str] = Field(None, max_length=120, description="Optional native device label")
    supports_actions: bool = Field(False, description="Whether the client shows reminder action buttons itself (FCM: the reminder then arrives as data)")

    @field_validator("platform")
    @classmethod
    def normalize_platform(cls, value: str) -> str:
        platform = (value or "web").strip().lower()
        if platform not in {"web", "expo", "fcm"}:
            raise ValueError("platform must be web, expo, or fcm")
        return platform

    @model_validator(mode="after")
    def require_web_push_keys(self):
        if self.platform == "web" and (not self.p256dh or not self.auth):
            raise ValueError("p256dh and auth are required for web push subscriptions")
        return self


class PushUnsubscribe(BaseModel):
    """Unregister a push subscription."""
    endpoint: str = Field(..., description="Push service endpoint URL to remove")


class PushLastAttempt(BaseModel):
    """Redacted status for the latest push-capable notification attempt."""
    status: str = Field(..., description="Delivery status")
    last_attempt_at: Optional[datetime] = Field(None, description="Last delivery attempt timestamp")
    delivered_at: Optional[datetime] = Field(None, description="Successful delivery timestamp")
    delivery_attempts: int = Field(0, description="Number of delivery attempts")


class PushStatusResponse(BaseModel):
    """Current user's browser push readiness without secrets."""
    server_configured: bool = Field(..., description="Whether required VAPID settings are present")
    vapid_public_key_available: bool = Field(..., description="Whether a public key can be served to the browser")
    pywebpush_available: bool = Field(..., description="Whether the backend can import the Web Push sender")
    fcm_configured: bool = Field(False, description="Whether Firebase Cloud Messaging service-account settings are present")
    native_sender_available: bool = Field(True, description="Whether at least one configured native push sender can dispatch")
    subscription_count: int = Field(..., ge=0, description="Stored subscriptions for this user")
    web_subscription_count: int = Field(0, ge=0, description="Stored browser Web Push subscriptions for this user")
    native_subscription_count: int = Field(0, ge=0, description="Stored native push subscriptions for this user")
    push_enabled: bool = Field(..., description="Whether push is enabled in notification preferences")
    ready: bool = Field(..., description="Whether server, dependency, preference, and subscription are ready")
    blocked_reason: Optional[str] = Field(None, description="High-level readiness blocker")
    last_attempt: Optional[PushLastAttempt] = Field(None, description="Redacted latest attempt status")


class PushTestResponse(BaseModel):
    """Redacted outcome of a test push send."""
    status: str = Field(..., description="sent, failed, skipped, or not_configured")
    attempted: int = Field(0, ge=0)
    succeeded: int = Field(0, ge=0)
    failed: int = Field(0, ge=0)
    removed: int = Field(0, ge=0)
    skipped_reason: Optional[str] = Field(None, description="High-level skip reason")


# ---------------------------------------------------------------------------
# Navigation
# ---------------------------------------------------------------------------

class NavOrderResponse(BaseModel):
    """User's navigation bar order."""
    nav_order: list[str] = Field(..., description="Ordered list of view keys (e.g. ['dashboard', 'calendar', 'tasks', 'shopping', 'contacts'])")


class NavOrderUpdate(BaseModel):
    """Update navigation bar order."""
    nav_order: list[str] = Field(min_length=1, max_length=20, description="Ordered list of view keys")


class UiPreferencesResponse(BaseModel):
    """User's UI preferences for Tribu clients."""
    theme: str = Field(..., description="Selected app theme key")
    language: str = Field(..., description="Selected UI language key")
    available_themes: list[str] = Field(default_factory=list, description="Theme keys supported by the server")
    available_languages: list[str] = Field(default_factory=list, description="Language keys supported by the server")


class UiPreferencesUpdate(BaseModel):
    """Update UI preferences for Tribu clients."""
    theme: Optional[str] = Field(None, min_length=1, max_length=40, description="Selected app theme key")
    language: Optional[str] = Field(None, min_length=2, max_length=12, description="Selected UI language key")


# ---------------------------------------------------------------------------
# Invitations
# ---------------------------------------------------------------------------

class InvitationCreate(BaseModel):
    """Create a shareable invitation link for the family."""
    role_preset: str = Field("member", description="Role for invited users: 'admin' or 'member'")
    is_adult_preset: bool = Field(False, description="Whether invited users are marked as adult")
    max_uses: Optional[int] = Field(None, ge=1, le=1000, description="Maximum number of uses (null = unlimited)")
    expires_in_days: int = Field(7, ge=1, le=90, description="Days until the invitation expires (1-90)")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"role_preset": "member", "is_adult_preset": True, "max_uses": 5, "expires_in_days": 14}]
    })


class InvitationResponse(BaseModel):
    """Invitation link details."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Invitation ID")
    family_id: int = Field(..., description="Family ID")
    token: str = Field(..., description="Invitation token")
    invite_url: str = Field("", description="Full shareable URL")
    role_preset: str = Field(..., description="Preset role for invited users")
    is_adult_preset: bool = Field(..., description="Preset adult status")
    max_uses: Optional[int] = Field(None, description="Maximum uses (null = unlimited)")
    use_count: int = Field(..., description="Number of times used")
    expires_at: datetime = Field(..., description="Expiration timestamp")
    revoked: bool = Field(..., description="Whether the invitation has been revoked")
    created_by_user_id: Optional[int] = Field(None, description="Creator user ID")
    created_at: datetime = Field(..., description="Creation timestamp")


class InviteInfoResponse(BaseModel):
    """Public invitation info (no auth required)."""
    family_name: str = Field(..., description="Name of the family")
    valid: bool = Field(..., description="Whether the invitation is still valid")
    role_preset: str = Field(..., description="Role that will be assigned")
    is_adult_preset: bool = Field(..., description="Adult status that will be assigned")


class RegisterWithInviteRequest(BaseModel):
    """Register a new user via an invitation link."""
    token: str = Field(..., description="Invitation token from the URL")
    email: EmailStr = Field(..., description="Email address for the new account")
    password: NewPassword
    display_name: str = Field(..., description="Display name")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"token": "abc123def456", "email": "newmember@example.com", "password": "welcome to the family", "display_name": "Tom"}]
    })


# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------

class SetupStatusResponse(BaseModel):
    """Initial setup status."""
    needs_setup: bool = Field(..., description="True if no users exist and setup is required")


class SetupChecklistStepResponse(BaseModel):
    """One first-week setup checklist step."""
    key: str
    title: str
    description: str
    cta_label: str
    target_view: str
    completed: bool
    auto_completed: bool = False


class SetupChecklistResponse(BaseModel):
    """Family first-week setup checklist state."""
    family_id: int
    dismissed: bool
    show_on_dashboard: bool
    completed_count: int
    total_count: int
    steps: list[SetupChecklistStepResponse]


class SetupChecklistActionRequest(BaseModel):
    """Dismiss, reset, or complete a first-week checklist step for a family."""
    family_id: int = Field(..., description="Family ID")


class RestoreResponse(BaseModel):
    """Result of a backup restore during setup."""
    status: str = Field(..., description="Restore result: 'ok' or error message")
    alembic_revision: Optional[str] = Field(None, description="Database migration revision from backup")
    pg_version: Optional[str] = Field(None, description="PostgreSQL version from backup")
    created_at: Optional[str] = Field(None, description="When the backup was originally created")


# ---------------------------------------------------------------------------
# Admin Settings
# ---------------------------------------------------------------------------

class BaseUrlUpdate(BaseModel):
    """Update the instance base URL (used for generating invitation links)."""
    base_url: str = Field("", description="Base URL (e.g. 'https://tribu.example.com'). Empty to auto-detect.")


# ---------------------------------------------------------------------------
# Rewards
# ---------------------------------------------------------------------------

class RewardCurrencyCreate(BaseModel):
    """Create the family reward currency."""
    family_id: int = Field(..., description="Family ID")
    name: str = Field("", max_length=50, description="Currency name (e.g. Stars, Coins); empty for the reader's word for stars")
    icon: str = Field(default="star", pattern=r"^(star|gem|heart|zap|trophy)$", description="Lucide icon name")


class RewardCurrencyUpdate(BaseModel):
    """Update reward currency."""
    name: Optional[str] = Field(None, max_length=50, description="Currency name; empty for the reader's word for stars")
    icon: Optional[str] = Field(None, pattern=r"^(star|gem|heart|zap|trophy)$", description="Lucide icon name")


class RewardCurrencyResponse(BaseModel):
    """Reward currency details."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    family_id: int
    name: str
    icon: str
    created_at: datetime


class EarningRuleCreate(BaseModel):
    """Create an earning rule."""
    family_id: int = Field(..., description="Family ID")
    currency_id: int = Field(..., description="Currency ID")
    name: str = Field(min_length=1, max_length=100, description="Activity name")
    amount: int = Field(ge=0, le=10000, description="Stars that come with this praise; 0 for a plain thank-you")
    require_confirmation: bool = Field(True, description="Require adult confirmation")


class EarningRuleUpdate(BaseModel):
    """Update an earning rule."""
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    amount: Optional[int] = Field(None, ge=0, le=10000)
    require_confirmation: Optional[bool] = None


class EarningRuleResponse(BaseModel):
    """Earning rule details."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    family_id: int
    currency_id: int
    name: str
    amount: int
    require_confirmation: bool
    created_at: datetime


class RewardItemCreate(BaseModel):
    """Create a reward catalog item."""
    family_id: int = Field(..., description="Family ID")
    currency_id: int = Field(..., description="Currency ID")
    name: str = Field(min_length=1, max_length=100, description="Reward name")
    cost: int = Field(ge=1, le=100000, description="Token cost")
    icon: Optional[str] = Field(None, max_length=10, description="Icon name (gift, film, ...) or an emoji")
    kind: str = Field("personal", pattern=r"^(personal|family)$", description="personal: bought from one's own stars; family: everyone puts stars in")


class RewardItemUpdate(BaseModel):
    """Update a reward catalog item."""
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    cost: Optional[int] = Field(None, ge=1, le=100000)
    icon: Optional[str] = Field(None, max_length=10)
    is_active: Optional[bool] = None


class RewardContribution(BaseModel):
    """What one member put into a family goal."""
    user_id: int
    amount: int


class RewardItemResponse(BaseModel):
    """Reward catalog item details."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    family_id: int
    currency_id: int
    name: str
    cost: int
    icon: Optional[str]
    is_active: bool
    kind: str = "personal"
    achieved_at: Optional[datetime] = None
    progress: int = Field(0, description="Family goals: stars put in so far")
    contributions: list[RewardContribution] = Field(default_factory=list, description="Family goals: stars per member")
    created_at: datetime


class RewardGoalSet(BaseModel):
    """Choose the wish to save for, or none."""
    family_id: int
    reward_id: Optional[int] = Field(None, description="A personal wish from the catalog, or null to clear")


class RewardGive(BaseModel):
    """Put stars into a family goal."""
    family_id: int
    amount: int = Field(ge=1, le=10000)


class PraiseCreate(BaseModel):
    """Praise someone, with or without stars."""
    family_id: int
    to_user_id: int
    message: str = Field(min_length=1, max_length=200)
    amount: int = Field(0, ge=0, le=100, description="Stars that come with it; only adults can add stars")


class PraiseResponse(BaseModel):
    """A thank-you in the family."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    family_id: int
    from_user_id: Optional[int]
    to_user_id: int
    message: str
    amount: int
    created_at: datetime


class ManualEarnRequest(BaseModel):
    """Award tokens to a member."""
    family_id: int
    currency_id: int
    target_user_id: int = Field(..., description="User who earns tokens")
    amount: int = Field(ge=1, le=10000)
    note: Optional[str] = Field(None, max_length=200)
    source_rule_id: Optional[int] = None


class RedeemRequest(BaseModel):
    """Redeem a reward."""
    family_id: int
    reward_id: int
    note: Optional[str] = Field(None, max_length=200)


class TokenTransactionResponse(BaseModel):
    """Token transaction details."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    family_id: int
    currency_id: int
    user_id: int
    kind: str
    amount: int
    status: str
    note: Optional[str]
    source_task_id: Optional[int]
    source_task_title: Optional[str] = None
    source_reward_id: Optional[int]
    source_rule_id: Optional[int]
    confirmed_by_user_id: Optional[int]
    confirmed_at: Optional[datetime]
    fulfilled_at: Optional[datetime] = None
    created_at: datetime


class PaginatedTransactions(BaseModel):
    """Paginated token transactions."""
    items: list[TokenTransactionResponse]
    total: int
    offset: int
    limit: int


class MemberBalance(BaseModel):
    """Single member token balance."""
    user_id: int
    display_name: str
    balance: int
    pending: int
    goal_reward_id: Optional[int] = Field(None, description="The wish this member saves for")


class BalancesResponse(BaseModel):
    """Family token balances."""
    family_id: int
    currency_id: int
    currency_name: str
    currency_icon: str
    balances: list[MemberBalance]


# ---------------------------------------------------------------------------
# Gift List
# ---------------------------------------------------------------------------

GIFT_STATUSES = ("idea", "ordered", "purchased", "gifted")
GIFT_OCCASIONS = ("birthday", "christmas", "easter", "other")
GIFT_KINDS = ("idea", "wish")


class GiftPriceHistoryEntry(BaseModel):
    """Single price history entry."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    price_cents: int
    recorded_at: datetime


class GiftCreate(BaseModel):
    """Create a gift idea or a wish."""
    family_id: int = Field(..., description="Family ID")
    kind: str = Field(
        "idea",
        description=(
            "idea: a plan for someone, never shown to them (adults only). "
            "wish: what someone wishes for; everyone may add their own."
        ),
    )
    title: str = Field(min_length=1, max_length=200, description="Gift title")
    description: Optional[str] = Field(None, description="Free-text description")
    url: Optional[str] = Field(None, max_length=2000, description="Product link (http/https)")
    image: Optional[str] = Field(None, description="Product picture as a data URL (from the link preview or a photo)")
    for_user_id: Optional[int] = Field(None, description="Family member this gift is for")
    for_contact_id: Optional[int] = Field(
        None, description="Contact this gift is for; a contact that is a family member stores the member",
    )
    for_person_name: Optional[str] = Field(None, max_length=120, description="Recipient outside Tribu (free text)")
    occasion: Optional[str] = Field(None, max_length=40, description="birthday, christmas, easter, or free-text label")
    occasion_date: Optional[date] = Field(None, description="Target date for the gift")
    status: str = Field("idea", description="idea, ordered, purchased, or gifted")
    notes: Optional[str] = Field(None, description="Notes for the people buying (hidden from the recipient)")
    current_price_cents: Optional[int] = Field(None, ge=0, description="Current observed price in cents")
    currency: str = Field("EUR", min_length=3, max_length=3, description="ISO 4217 currency code")


class GiftUpdate(BaseModel):
    """Update an existing gift idea (partial update)."""
    kind: Optional[str] = None
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    url: Optional[str] = Field(None, max_length=2000)
    image: Optional[str] = None
    for_user_id: Optional[int] = None
    for_contact_id: Optional[int] = None
    for_person_name: Optional[str] = Field(None, max_length=120)
    occasion: Optional[str] = Field(None, max_length=40)
    occasion_date: Optional[date] = None
    status: Optional[str] = None
    notes: Optional[str] = None
    current_price_cents: Optional[int] = Field(None, ge=0)
    currency: Optional[str] = Field(None, min_length=3, max_length=3)


class GiftResponse(BaseModel):
    """A gift idea or wish as the caller may see it.

    For the recipient's own wishes, who takes care of it, the progress and
    the notes stay hidden until the gift was given.
    """
    model_config = ConfigDict(from_attributes=True)

    id: int
    family_id: int
    kind: str = "idea"
    for_user_id: Optional[int]
    for_contact_id: Optional[int] = None
    for_person_name: Optional[str]
    title: str
    description: Optional[str]
    url: Optional[str]
    image: Optional[str] = None
    occasion: Optional[str]
    occasion_date: Optional[date]
    status: str
    notes: Optional[str]
    current_price_cents: Optional[int]
    currency: str
    gifted_at: Optional[datetime]
    claimed_by_user_id: Optional[int] = None
    claimed_at: Optional[datetime] = None
    for_me: bool = Field(False, description="The caller is the recipient (their own wish)")
    created_by_user_id: Optional[int]
    created_at: datetime
    updated_at: datetime


class GiftDetailResponse(GiftResponse):
    """Gift idea with embedded price history (most recent first)."""
    price_history: list[GiftPriceHistoryEntry] = Field(default_factory=list)


class PaginatedGifts(BaseModel):
    """Paginated gift list."""
    items: list[GiftResponse]
    total: int
    offset: int
    limit: int


class GiftPreviewRequest(BaseModel):
    """A product link to read."""
    family_id: int
    url: str = Field(min_length=1, max_length=2000)


class GiftPreviewResponse(BaseModel):
    """What the product page shows: name, picture, price and shop."""
    title: Optional[str] = None
    image: Optional[str] = Field(None, description="Small WebP data URL")
    price_cents: Optional[int] = None
    currency: Optional[str] = None
    site: Optional[str] = None


class GiftOccasion(BaseModel):
    """One coming occasion: a birthday, Christmas or a dated occasion."""
    key: str = Field(..., description="Stable key: occasion, date and recipient")
    occasion: str
    date: date
    days_until: int
    recipient_key: str = Field(..., description='"u:<id>", "c:<id>", "n:<name>" or "family"')
    for_user_id: Optional[int] = None
    for_contact_id: Optional[int] = None
    person_name: Optional[str] = None
    turns: Optional[int] = Field(None, description="Age on a birthday, when the year of birth is known")
    for_me: bool = False
    gift_ids: list[int] = Field(default_factory=list)
    gift_count: int = 0
    claimed_count: int = Field(0, description="Gifts someone takes care of")
    purchased_count: int = Field(0, description="Gifts bought or given")
    wish_count: int = Field(0, description="Open wishes of the person nobody takes care of yet")
    budget_cents: Optional[int] = None
    spent_cents: Optional[int] = None


class GiftOccasionList(BaseModel):
    items: list[GiftOccasion]


class GiftBudgetSet(BaseModel):
    """Set or clear the budget for one occasion and person."""
    family_id: int
    occasion: str = Field(min_length=1, max_length=40)
    occasion_date: date
    recipient_key: str = Field(min_length=1, max_length=160)
    amount_cents: Optional[int] = Field(None, ge=0, le=100_000_000, description="None clears the budget")


class GiftBudgetResponse(BaseModel):
    occasion: str
    occasion_date: date
    recipient_key: str
    amount_cents: Optional[int]


# ── Meal Plans ──────────────────────────────────────────────

MEAL_SLOTS = ("morning", "noon", "evening")


class IngredientItem(BaseModel):
    """One line on a meal's ingredient list.

    Amount and unit are both optional so a user can write a pure name
    ("Salz") or a quantified entry ("500 g Mehl", "2 Stueck Aepfel").
    """
    name: str = Field(min_length=1, max_length=120, description="Ingredient name")
    amount: Optional[float] = Field(None, ge=0, description="Optional numeric quantity")
    unit: Optional[str] = Field(None, max_length=20, description="Optional short unit label (g, ml, Stueck, EL, ...)")


class MealPlanBase(BaseModel):
    plan_date: date = Field(..., description="Date the meal is planned for")
    slot: str = Field(..., description=f"One of {', '.join(MEAL_SLOTS)}")
    meal_name: str = Field(min_length=1, max_length=200, description="What's on the plate")
    ingredients: list[IngredientItem] = Field(default_factory=list, description="Structured ingredient list, order preserved")
    notes: Optional[str] = Field(None, description="Optional notes (recipe link, variation, etc.)")


class MealPlanCreate(MealPlanBase):
    family_id: int = Field(..., description="Family ID")


class MealPlanUpdate(BaseModel):
    plan_date: Optional[date] = None
    slot: Optional[str] = None
    meal_name: Optional[str] = Field(None, min_length=1, max_length=200)
    ingredients: Optional[list[IngredientItem]] = None
    notes: Optional[str] = None


class MealPlanResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    family_id: int
    plan_date: date
    slot: str
    meal_name: str
    ingredients: list[IngredientItem]
    notes: Optional[str]
    created_by_user_id: Optional[int]
    created_at: datetime
    updated_at: datetime


class MealPlanIngredientsResponse(BaseModel):
    """Distinct ingredient names previously used in the family's meal plans."""
    items: list[str]


class MealPlanAddToShoppingRequest(BaseModel):
    shopping_list_id: int = Field(..., description="Target shopping list ID")
    ingredient_names: Optional[list[str]] = Field(
        None,
        description=(
            "Subset of planned ingredient names to push. Each entry must "
            "match an existing ingredient name (case-insensitive). "
            "Defaults to all ingredients when omitted."
        ),
    )


class MealPlanWeekAddToShoppingRequest(MealPlanAddToShoppingRequest):
    family_id: int = Field(..., description="Family ID")
    week_start: date = Field(..., description="First day of the week to push")


class MealPlanAddToShoppingResponse(BaseModel):
    added_count: int
    created_count: int = 0
    merged_count: int = 0




def _validate_http_url(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    parsed = urlparse(stripped)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("URL must use http or https")
    return stripped

# ---------------------------------------------------------------------------
# Recipes
# ---------------------------------------------------------------------------

class RecipeBase(BaseModel):
    title: str = Field(min_length=1, max_length=200, description="Recipe title")
    description: Optional[str] = Field(None, max_length=2000, description="Optional recipe summary or notes")
    source_url: Optional[str] = Field(None, max_length=500, description="Optional recipe source URL")
    servings: Optional[int] = Field(None, ge=1, le=999, description="Optional serving count")
    is_favorite: bool = Field(False, description="Whether the recipe is pinned as a family favorite")
    tags: list[str] = Field(default_factory=list, description="Short recipe tags")
    ingredients: list[IngredientItem] = Field(default_factory=list, description="Structured ingredient list, order preserved")
    instructions: Optional[str] = Field(None, description="Optional cooking instructions")

    @field_validator("source_url")
    @classmethod
    def source_url_must_be_http(cls, value: Optional[str]) -> Optional[str]:
        return _validate_http_url(value)


class RecipeCreate(RecipeBase):
    family_id: int = Field(..., description="Family ID")


class RecipeUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=2000)
    source_url: Optional[str] = Field(None, max_length=500)
    servings: Optional[int] = Field(None, ge=1, le=999)
    is_favorite: Optional[bool] = None
    tags: Optional[list[str]] = None
    ingredients: Optional[list[IngredientItem]] = None
    instructions: Optional[str] = None

    @field_validator("source_url")
    @classmethod
    def source_url_must_be_http(cls, value: Optional[str]) -> Optional[str]:
        return _validate_http_url(value)


class RecipeImportRequest(BaseModel):
    """A recipe page to read (discussion #511)."""
    family_id: int = Field(..., description="Family ID")
    url: str = Field(..., min_length=1, max_length=500, description="Address of the recipe page (http or https)")

    @field_validator("url")
    @classmethod
    def url_must_be_http(cls, value: str) -> str:
        return _validate_http_url(value.strip())


class RecipeImportDraft(BaseModel):
    """A recipe read from a page's schema.org data, not saved yet."""
    title: str = Field(..., description="Recipe title")
    description: Optional[str] = Field(None, description="Summary from the page")
    source_url: str = Field(..., description="The page the recipe came from")
    servings: Optional[int] = Field(None, description="Servings from the page, if any")
    tags: list[str] = Field(default_factory=list, description="Category, cuisine and keywords")
    ingredients: list[IngredientItem] = Field(default_factory=list, description="Ingredients split into amount, unit and name")
    instructions: Optional[str] = Field(None, description="Steps, one per line")


class RecipeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    family_id: int
    title: str
    description: Optional[str]
    source_url: Optional[str]
    servings: Optional[int]
    is_favorite: bool
    last_used_at: Optional[datetime]
    tags: list[str]
    ingredients: list[IngredientItem]
    instructions: Optional[str]
    created_by_user_id: Optional[int]
    created_at: datetime
    updated_at: datetime


class RecipeAddToShoppingRequest(BaseModel):
    shopping_list_id: int = Field(..., description="Target shopping list ID")
    ingredient_names: Optional[list[str]] = Field(
        None,
        description=(
            "Subset of the recipe ingredient names to push. Each entry must "
            "match the name (case-insensitive) of an ingredient already stored "
            "on the recipe. Defaults to all ingredients when omitted."
        ),
    )
    servings: Optional[int] = Field(None, strict=True, ge=1, le=999, description="Target servings for shopping")


class RecipeAddToShoppingResponse(BaseModel):
    added_count: int
    created_count: int = 0
    merged_count: int = 0


# ---------------------------------------------------------------------------
# School timetables
# ---------------------------------------------------------------------------

class SchoolTimetablePeriodBase(BaseModel):
    position: int = Field(..., ge=1, le=20, description="Ordered period/break position in the school day")
    label: str = Field(..., min_length=1, max_length=80, description="User-facing period label")
    start_time: time = Field(..., description="Local start time")
    end_time: time = Field(..., description="Local end time")
    kind: str = Field("lesson", description="Either 'lesson' or 'break'")
    break_label: Optional[str] = Field(None, max_length=120, description="Optional break label")


class SchoolTimetablePeriodCreate(SchoolTimetablePeriodBase):
    pass


class SchoolTimetablePeriodResponse(SchoolTimetablePeriodBase):
    id: int


class SchoolTimetableLessonBase(BaseModel):
    weekday: int = Field(..., ge=1, le=6, description="ISO weekday, Monday=1 through Saturday=6")
    period_position: int = Field(..., ge=1, le=20, description="Position of the configured period this lesson belongs to")
    subject: str = Field(..., min_length=1, max_length=160)
    room: Optional[str] = Field(None, max_length=80)
    teacher: Optional[str] = Field(None, max_length=120)
    color: Optional[str] = Field(None, max_length=20)


class SchoolTimetableLessonCreate(SchoolTimetableLessonBase):
    pass


class SchoolTimetableLessonResponse(SchoolTimetableLessonBase):
    id: int
    period_id: int


class SchoolTimetableMemberResponse(BaseModel):
    display_name: str
    color: Optional[str] = None
    profile_image: Optional[str] = None


class SchoolTimetableBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    class_label: Optional[str] = Field(None, max_length=80)
    include_saturday: bool = False
    notes: Optional[str] = None
    assigned_member_user_ids: list[int] = Field(default_factory=list)
    periods: list[SchoolTimetablePeriodCreate] = Field(default_factory=list)
    lessons: list[SchoolTimetableLessonCreate] = Field(default_factory=list)


class SchoolTimetableCreate(SchoolTimetableBase):
    family_id: int


class SchoolTimetableUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=160)
    class_label: Optional[str] = Field(None, max_length=80)
    include_saturday: Optional[bool] = None
    notes: Optional[str] = None
    assigned_member_user_ids: Optional[list[int]] = None
    periods: Optional[list[SchoolTimetablePeriodCreate]] = None
    lessons: Optional[list[SchoolTimetableLessonCreate]] = None


class SchoolTimetableResponse(BaseModel):
    id: int
    family_id: int
    name: str
    class_label: Optional[str]
    include_saturday: bool
    notes: Optional[str]
    assigned_member_user_ids: list[int]
    assigned_members: list[SchoolTimetableMemberResponse]
    periods: list[SchoolTimetablePeriodResponse]
    lessons: list[SchoolTimetableLessonResponse]
    created_by_user_id: Optional[int]
    created_at: datetime
    updated_at: datetime


class DisplaySchoolTimetableLesson(BaseModel):
    period_label: str
    start_time: time
    end_time: time
    kind: str
    break_label: Optional[str] = None
    subject: Optional[str] = None
    color: Optional[str] = None


class DisplaySchoolTimetableGroup(BaseModel):
    name: str
    class_label: Optional[str] = None
    children: list[SchoolTimetableMemberResponse]
    lessons: list[DisplaySchoolTimetableLesson]


class DisplaySchoolWeekPeriod(BaseModel):
    position: int
    label: str
    start_time: time
    end_time: time
    kind: str
    break_label: Optional[str] = None


class DisplaySchoolWeekLesson(BaseModel):
    weekday: int
    period_position: int
    subject: str
    color: Optional[str] = None


class DisplaySchoolTimetableWeek(BaseModel):
    """A whole school week for a display that shows one timetable in full."""
    name: str
    class_label: Optional[str] = None
    include_saturday: bool = False
    children: list[SchoolTimetableMemberResponse]
    periods: list[DisplaySchoolWeekPeriod]
    lessons: list[DisplaySchoolWeekLesson]


# ---------------------------------------------------------------------------
# Display Devices (issue #172)
#
# A display device is a dedicated identity for a shared-home screen
# (kitchen tablet, hallway frame). It is intentionally separate from
# User/Membership: it has no email, no password, no PAT scope, and
# its bearer token (`tribu_display_...`) only resolves to a
# read-only, family-bound dashboard.
# ---------------------------------------------------------------------------


class DisplayDeviceCreate(BaseModel):
    """Admin-only request to mint a new display device for a family."""
    name: str = Field(min_length=1, max_length=120, description="Human-readable device label (e.g. 'Kitchen Tablet')")
    member_user_id: Optional[int] = Field(None, description="Optional family member user ID to scope this display to a single person")
    display_mode: Optional[str] = Field(None, description="Render mode: tablet or eink")
    refresh_interval_seconds: Optional[int] = Field(None, description="Refresh cadence in seconds")
    layout_preset: Optional[str] = Field(None, description="Deprecated; every display uses the `stage` layout")
    layout_config: Optional[dict] = Field(None, description="Stage layout: rotating zones, intervals, behaviour and day parts")

    model_config = ConfigDict(json_schema_extra={
        "examples": [{"name": "Kitchen Tablet"}]
    })


class DisplayDeviceUpdate(BaseModel):
    """Admin-only update for device name and rendering config."""
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(None, min_length=1, max_length=120)
    display_mode: Optional[str] = Field(None)
    refresh_interval_seconds: Optional[int] = Field(None)
    layout_preset: Optional[str] = Field(None)
    layout_config: Optional[dict] = Field(None)


class DisplayDeviceConfig(BaseModel):
    """Normalized display rendering config."""
    display_mode: str = Field(..., description="Render mode: tablet or eink")
    refresh_interval_seconds: int = Field(..., description="Data refresh cadence in seconds; e-ink devices also turn one card page per zone")
    layout_preset: str = Field(..., description="Layout key (always `stage`)")
    layout_config: dict = Field(..., description="Resolved stage layout")


class DisplayDeviceResponse(BaseModel):
    """Display device metadata. The plaintext token is NEVER included here."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(..., description="Display device ID")
    family_id: int = Field(..., description="Family this device is bound to")
    member_user_id: Optional[int] = Field(None, description="Optional family member user ID this device is scoped to")
    name: str = Field(..., description="Human-readable device label")
    created_at: datetime = Field(..., description="When the device was created")
    last_used_at: Optional[datetime] = Field(None, description="Last time the device's token authenticated")
    revoked_at: Optional[datetime] = Field(None, description="When the device was revoked (null = active)")
    display_mode: str = Field("tablet", description="Render mode")
    refresh_interval_seconds: int = Field(60, description="Refresh cadence in seconds")
    layout_preset: str = Field("stage", description="Layout key (always `stage`)")
    layout_config: Optional[dict] = Field(None, description="Stage layout configuration")


class DisplayDeviceCreatedResponse(BaseModel):
    """Newly minted display device. ``token`` is shown ONCE — it cannot be retrieved again."""
    token: str = Field(..., description="Full bearer token, prefixed `tribu_display_`. Save it now.")
    device: DisplayDeviceResponse = Field(..., description="Device metadata")


class DisplayMeResponse(BaseModel):
    """Identity returned for the bound display device. No user/email data."""
    device_id: int = Field(..., description="Display device ID")
    family_id: int = Field(..., description="Family this display is bound to")
    family_name: str = Field(..., description="Family name (safe to render on the home display)")
    name: str = Field(..., description="Device name")
    config: Optional[DisplayDeviceConfig] = Field(None, description="Display rendering config")


class DisplayDashboardMember(BaseModel):
    """Family member info safe for a public-ish home display.

    Intentionally narrow: only visible chip data (display name,
    optional color, and optional avatar image). Excludes user_id,
    email, is_adult, role, and any other personal/admin metadata so a
    token leak from a wall tablet cannot reveal account identifiers,
    link members back to a User row, or expose family role structure.
    """
    display_name: str = Field(..., description="Display name (rendered on the wall display)")
    color: Optional[str] = Field(None, description="Personal color hex code, if set")
    profile_image: Optional[str] = Field(None, description="Avatar as a 192 px square WebP data URL, if set")


class DisplayDashboardEvent(BaseModel):
    """Calendar event projection safe for a wall display.

    Mirrors only the fields the glanceable layout actually renders.
    Drops user IDs (created_by_user_id, assigned_to), refresh URLs
    (source_url), and other operational metadata. Participant colors
    are derived server-side from the assignment list so the display can
    show who is involved without exposing identifiers.
    """
    title: str = Field(..., description="Event title")
    starts_at: datetime = Field(..., description="Start date/time")
    ends_at: Optional[datetime] = Field(None, description="End date/time")
    all_day: bool = Field(..., description="All-day event flag")
    display_as_context: bool = Field(False, description="Show this all-day event as day context on shared displays")
    occurrence_date: Optional[str] = Field(None, description="Date of this specific occurrence (YYYY-MM-DD) for recurring events")
    color: Optional[str] = Field(None, description="Event color as hex string, if set")
    category: Optional[str] = Field(None, description="Event category label")
    icon: Optional[str] = Field(None, description="Allowlisted calendar event icon key")
    participant_colors: list[str] = Field(default_factory=list, description="Display-safe participant member colors")
    member_refs: list[int] = Field(default_factory=list, description="Positions of the assigned members in `members`")
    location: Optional[str] = Field(None, description="Event location, if set")


class DisplayDashboardBirthday(BaseModel):
    """Upcoming birthday projection. Same shape as UpcomingBirthday."""
    person_name: str = Field(..., description="Person's name")
    occurs_on: str = Field(..., description="Next occurrence date (YYYY-MM-DD)")
    days_until: int = Field(..., description="Days until the birthday")


class DisplayDashboardTask(BaseModel):
    """Open task projection safe for a shared-home display."""
    title: str = Field(..., description="Task title")
    priority: str = Field(..., description="Task priority")
    due_date: Optional[datetime] = Field(None, description="Task due date, if set")
    participant_colors: list[str] = Field(default_factory=list, description="Display-safe assignee colors")
    member_ref: Optional[int] = Field(None, description="Position of the assignee in `members`")
    due_state: Optional[str] = Field(None, description="overdue, today or tomorrow for due tasks")


class DisplayMeal(BaseModel):
    """Planned meal for today or tomorrow."""
    plan_date: date = Field(..., description="Meal date")
    slot: str = Field(..., description="morning, noon or evening")
    meal_name: str = Field(..., description="Meal name")


class DisplayShoppingList(BaseModel):
    name: str = Field(..., description="List name")
    open_count: int = Field(..., description="Unchecked items on the list")
    items: list[str] = Field(default_factory=list, description="First unchecked item labels (name and optional spec)")


class DisplayShopping(BaseModel):
    open_count: int = Field(..., description="Unchecked items across all lists")
    lists: list[DisplayShoppingList] = Field(default_factory=list, description="Lists with unchecked items")


class DisplayRoutine(BaseModel):
    """Recurring task that belongs to today's routine."""
    title: str = Field(..., description="Routine title")
    done: bool = Field(..., description="Completed today")
    member_ref: Optional[int] = Field(None, description="Position of the assignee in `members`")


class DisplayRewardMember(BaseModel):
    member_ref: int = Field(..., description="Position of the member in `members`")
    balance: int = Field(..., description="Confirmed balance")
    next_reward_name: Optional[str] = Field(None, description="Cheapest active reward the member cannot afford yet")
    next_reward_cost: Optional[int] = Field(None, description="Cost of that reward")


class DisplayRewards(BaseModel):
    currency_name: str = Field(..., description="Reward currency name")
    currency_icon: str = Field(..., description="Reward currency icon key")
    members: list[DisplayRewardMember] = Field(default_factory=list)


class DisplayCountdown(BaseModel):
    """Upcoming all-day event (holidays, trips) for the countdown card."""
    title: str = Field(..., description="Event title")
    starts_on: str = Field(..., description="Start date (YYYY-MM-DD)")
    days_until: int = Field(..., description="Days until the event starts")


class DisplayWeatherDay(BaseModel):
    date: str
    code: Optional[int] = Field(None, description="WMO weather code")
    min: Optional[int] = None
    max: Optional[int] = None
    precipitation_probability: Optional[int] = None


class DisplayWeatherHour(BaseModel):
    time: str = Field(..., description="Local time at the place (ISO, no offset)")
    temperature: Optional[int] = None
    code: Optional[int] = Field(None, description="WMO weather code")
    precipitation_probability: Optional[int] = None


class DisplayWeather(BaseModel):
    location_name: str = Field(..., description="Place chosen by the family admin")
    current_temperature: int = Field(..., description="Current temperature in °C")
    current_code: Optional[int] = Field(None, description="Current WMO weather code")
    current_is_day: bool = Field(True, description="Whether it is daytime at the place")
    today: Optional[DisplayWeatherDay] = None
    tomorrow: Optional[DisplayWeatherDay] = None
    hourly: list[DisplayWeatherHour] = Field(default_factory=list, description="Next hours from now")
    rain_from: Optional[str] = Field(None, description="First hour today (HH:MM) with a likely rain chance")


class FamilyWeatherLocation(BaseModel):
    name: Optional[str] = Field(None, description="Place name, or null when weather is off")
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class FamilyWeatherLocationUpdate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)


class WeatherPlace(BaseModel):
    name: str
    region: Optional[str] = None
    country: Optional[str] = None
    latitude: float
    longitude: float


class DisplayDashboardResponse(BaseModel):
    """Aggregated dashboard payload for a shared-home display.

    Family-bound by the display token: the device cannot pass a
    different ``family_id`` to widen its view. Contains only fields
    safe to render on a wall screen — no emails, no user IDs, no
    admin data, no PAT scopes, no audit-log fragments, no source URLs.
    """
    family_id: int = Field(..., description="Family ID (the display is bound to this family)")
    family_name: str = Field(..., description="Family name")
    device_name: str = Field(..., description="Name of the display device requesting the dashboard")
    members: list[DisplayDashboardMember] = Field(..., description="Family members (display name, color, and avatar only)")
    next_events: list[DisplayDashboardEvent] = Field(..., description="Upcoming events within 14 days (display-safe fields only)")
    upcoming_birthdays: list[DisplayDashboardBirthday] = Field(..., description="Upcoming birthdays within 28 days")
    open_tasks: list[DisplayDashboardTask] = Field(default_factory=list, description="Open tasks with display-safe fields only")
    today_school_timetables: list[DisplaySchoolTimetableGroup] = Field(default_factory=list, description="Display-safe school timetable groups for today")
    school_weeks: list[DisplaySchoolTimetableWeek] = Field(default_factory=list, description="Whole school weeks for displays that show a timetable card or only a timetable (the chosen one first)")
    tomorrow_school_timetables: list[DisplaySchoolTimetableGroup] = Field(default_factory=list, description="School timetable groups for tomorrow (evening preview)")
    generated_at: Optional[datetime] = Field(None, description="Local wall time the payload was built")
    time_format: str = Field("24h", description="Instance clock format: 24h or 12h")
    default_language: Optional[str] = Field(None, description="Fallback UI language code when the display is set to auto")
    today_events: list[DisplayDashboardEvent] = Field(default_factory=list, description="Events overlapping today")
    tomorrow_events: list[DisplayDashboardEvent] = Field(default_factory=list, description="Events overlapping tomorrow")
    week_events: list[DisplayDashboardEvent] = Field(default_factory=list, description="Events of the current Monday-based week")
    meals: list[DisplayMeal] = Field(default_factory=list, description="Planned meals for today and tomorrow")
    shopping: Optional[DisplayShopping] = Field(None, description="Unchecked shopping items")
    routines: list[DisplayRoutine] = Field(default_factory=list, description="Today's recurring routines and their state")
    due_tasks: list[DisplayDashboardTask] = Field(default_factory=list, description="Open one-off tasks overdue or due by tomorrow")
    rewards: Optional[DisplayRewards] = Field(None, description="Reward balances and next goals")
    countdowns: list[DisplayCountdown] = Field(default_factory=list, description="Upcoming all-day events within 60 days")
    weather: Optional[DisplayWeather] = Field(None, description="Forecast for the family place, when configured and available")
    weather_configured: Optional[bool] = Field(None, description="Whether the family has a weather place set; null if unknown")
    config: DisplayDeviceConfig = Field(..., description="Resolved display render config")


# ---------------------------------------------------------------------------
# Webhooks
# ---------------------------------------------------------------------------

WEBHOOK_EVENT_TYPES = {
    "calendar.event.created",
    "task.created",
    "task.updated",
    "shopping.list.created",
    "shopping.list.updated",
    "shopping.item.created",
    "shopping.item.updated",
    "quick_capture.created",
    "birthday.created",
    "webhook.test",
}


def _clean_webhook_events(events: list[str]) -> list[str]:
    cleaned = sorted({event.strip() for event in events if event and event.strip()})
    invalid = [event for event in cleaned if event not in WEBHOOK_EVENT_TYPES]
    if invalid:
        raise ValueError(f"Unsupported webhook event: {', '.join(invalid)}")
    return cleaned


DENIED_WEBHOOK_SECRET_HEADERS = {
    "authorization",
    "connection",
    "content-length",
    "content-type",
    "host",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "user-agent",
}


def _validate_webhook_url(value: str) -> str:
    cleaned = value.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("Webhook URL must be an HTTPS URL")
    if parsed.username or parsed.password:
        raise ValueError("Webhook URL must not include credentials")
    return cleaned


def _clean_webhook_secret_header_name(value: Optional[str]) -> Optional[str]:
    if value is None or not value.strip():
        return None
    cleaned = value.strip()
    if not re.fullmatch(r"[A-Za-z0-9-]{1,80}", cleaned):
        raise ValueError("Secret header name may only contain letters, digits, and dashes")
    if cleaned.lower() in DENIED_WEBHOOK_SECRET_HEADERS:
        raise ValueError("Secret header name must be a custom header")
    return cleaned


class WebhookEndpointCreate(BaseModel):
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., min_length=1, max_length=120, description="Webhook display name")
    url: str = Field(..., min_length=8, max_length=2000, description="HTTPS endpoint URL")
    events: list[str] = Field(default_factory=list, description="Subscribed event types")
    active: bool = Field(True, description="Whether deliveries are enabled")
    secret_header_name: Optional[str] = Field(None, max_length=80, description="Optional custom secret header name")
    secret_header_value: Optional[str] = Field(None, max_length=500, description="Optional custom secret header value")

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        return _validate_webhook_url(value)

    @field_validator("events")
    @classmethod
    def validate_events(cls, value: list[str]) -> list[str]:
        return _clean_webhook_events(value)

    @field_validator("secret_header_name")
    @classmethod
    def validate_header_name(cls, value: Optional[str]) -> Optional[str]:
        return _clean_webhook_secret_header_name(value)

    @field_validator("secret_header_value")
    @classmethod
    def clean_header_value(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return value.strip()


class WebhookEndpointUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    url: Optional[str] = Field(None, min_length=8, max_length=2000)
    events: Optional[list[str]] = None
    active: Optional[bool] = None
    secret_header_name: Optional[str] = Field(None, max_length=80)
    secret_header_value: Optional[str] = Field(None, max_length=500)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _validate_webhook_url(value)

    @field_validator("events")
    @classmethod
    def validate_events(cls, value: Optional[list[str]]) -> Optional[list[str]]:
        if value is None:
            return None
        return _clean_webhook_events(value)

    @field_validator("secret_header_name")
    @classmethod
    def validate_header_name(cls, value: Optional[str]) -> Optional[str]:
        return _clean_webhook_secret_header_name(value)

    @field_validator("secret_header_value")
    @classmethod
    def clean_header_value(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return value.strip()


class WebhookEndpointResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    family_id: int
    name: str
    url_redacted: str
    events: list[str]
    active: bool
    secret_header_name: Optional[str] = None
    has_secret: bool = False
    created_at: datetime
    updated_at: datetime


class WebhookDeliveryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    endpoint_id: int
    family_id: int
    event_type: str
    status: str
    status_code: Optional[int] = None
    error: Optional[str] = None
    attempted_at: datetime


class WebhookTestResponse(BaseModel):
    status: str
    delivery: WebhookDeliveryResponse


# ---------------------------------------------------------------------------
# Human notification destinations
# ---------------------------------------------------------------------------


class NotificationDestinationCreate(BaseModel):
    family_id: int = Field(..., description="Family ID")
    name: str = Field(..., min_length=1, max_length=120, description="Destination display name")
    target_url_secret: str = Field(..., min_length=3, max_length=2000, description="Apprise destination URL")
    events: list[str] = Field(default_factory=list, description="Subscribed reminder event types")
    active: bool = Field(True, description="Whether deliveries are enabled")
    respect_quiet_hours: bool = Field(True, description="Whether household quiet hours suppress this destination")

    model_config = ConfigDict(
        extra="ignore",
        json_schema_extra={
            "description": (
                "Create an Apprise-backed notification destination. The legacy "
                "provider input is ignored when present; Apprise is always used."
            )
        },
    )

    @field_validator("target_url_secret")
    @classmethod
    def validate_target_url(cls, value: str) -> str:
        return validate_notification_destination_url(value)

    @field_validator("events")
    @classmethod
    def validate_events(cls, value: list[str]) -> list[str]:
        return clean_notification_destination_events(value)


class NotificationDestinationUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    target_url_secret: Optional[str] = Field(None, min_length=0, max_length=2000)
    events: Optional[list[str]] = None
    active: Optional[bool] = None
    respect_quiet_hours: Optional[bool] = None

    @field_validator("target_url_secret")
    @classmethod
    def validate_target_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return value
        return validate_notification_destination_url(value)

    @field_validator("events")
    @classmethod
    def validate_events(cls, value: Optional[list[str]]) -> Optional[list[str]]:
        if value is None:
            return None
        return clean_notification_destination_events(value)


class NotificationDestinationResponse(BaseModel):
    id: int
    family_id: int
    name: str
    provider: str
    url_redacted: str
    events: list[str]
    active: bool
    respect_quiet_hours: bool
    has_secret: bool
    created_at: datetime
    updated_at: datetime
    last_attempted_at: Optional[datetime] = None
    last_success_at: Optional[datetime] = None
    last_status: str
    last_error: Optional[str] = None


class NotificationDestinationProviderStatusResponse(BaseModel):
    provider: str
    available: bool
    allowed_schemes: list[str]
    events: list[str]


class NotificationDestinationTestResponse(BaseModel):
    status: str
    error: Optional[str] = None
