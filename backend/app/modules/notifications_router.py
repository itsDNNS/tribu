import asyncio
import math
import re

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core import cache
from app.core.deps import current_user
from app.core.event_reminders import event_link
from app.core.scopes import require_scope
from app.core.push import get_vapid_public_key, is_fcm_configured, is_pywebpush_available, is_vapid_configured, send_push_for_user
from app.core.notification_actions import NotificationActionError, apply_action
from app.core.notification_preferences import normalize_push_categories
from app.core.notification_housekeeping import still_shown
from app.core.clock import utcnow
from app.database import get_db, SessionLocal
from app.models import CalendarEvent, Membership, Notification, NotificationPreference, NotificationSentLog, PushSubscription, User
from app.schemas import AUTH_RESPONSES, NOT_FOUND_RESPONSE, NotificationPreferenceResponse, NotificationPreferenceUpdate, NotificationResponse, PushStatusResponse, NotificationActionRequest, PushSubscriptionCreate, PushTestResponse, PushUnsubscribe
from app.core.errors import error_detail, NOTIFICATION_NOT_FOUND

UNREAD_COUNT_CACHE_SECONDS = 15
_LEGACY_EVENT_LINK_RE = re.compile(r"^/calendar\?event=(\d+)$")
_LEGACY_EVENT_LINK_TYPES = frozenset({"event_assigned", "event_reminder"})

router = APIRouter(prefix="/notifications", tags=["notifications"], responses={**AUTH_RESPONSES})


def _resolve_legacy_event_links(db: Session, user_id: int, rows: list[Notification]):
    parsed = [
        int(m.group(1))
        if row.type in _LEGACY_EVENT_LINK_TYPES and (m := _LEGACY_EVENT_LINK_RE.fullmatch((row.link or "").strip()))
        else None
        for row in rows
    ]
    legacy_ids = {eid for eid in parsed if eid is not None}
    if not legacy_ids:
        return rows
    events = {
        ev.id: ev
        for ev in (
            db.query(CalendarEvent)
            .join(Membership, Membership.family_id == CalendarEvent.family_id)
            .filter(Membership.user_id == user_id, CalendarEvent.id.in_(legacy_ids))
            .all()
        )
    }
    resolved = []
    for row, eid in zip(rows, parsed):
        item = NotificationResponse.model_validate(row)
        ev = events.get(eid) if eid is not None else None
        if (
            ev is not None
            and ev.family_id == row.family_id
            and (row.type != "event_reminder" or (not ev.recurrence and ev.recurrence_id is None))
        ):
            item = item.model_copy(update={"link": event_link(ev.id, ev.family_id, ev.starts_at)})
        resolved.append(item)
    return resolved


@router.get(
    "",
    response_model=list[NotificationResponse],
    summary="List notifications",
    description=(
        "Return paginated notifications for the current user, newest first. Reminders whose moment has "
        "passed (an event that started, a birthday that is over) are left out."
    ),
    response_description="List of notifications",
)
def list_notifications(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:read"),
):
    rows = (
        db.query(Notification)
        .filter(Notification.user_id == user.id, still_shown())
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return _resolve_legacy_event_links(db, user.id, rows)


@router.get(
    "/unread-count",
    summary="Get unread notification count",
    description="Return the number of unread notifications for the current user.",
    response_description="Object with unread count",
)
def unread_count(user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("profile:read")):
    now = utcnow()
    unread = db.query(Notification).filter(Notification.user_id == user.id, Notification.read.is_(False), still_shown(now))
    soonest: list = []

    def _load():
        soonest.append(unread.with_entities(func.min(Notification.expires_at)).scalar())
        return {"count": unread.count()}

    def _ttl(_result) -> int:
        # Not cached past the moment the next reminder expires, so the
        # badge never counts a reminder whose event has started.
        if soonest and soonest[0] is not None:
            # Rounded down: the cached count never outlives the expiry.
            return min(UNREAD_COUNT_CACHE_SECONDS, math.floor((soonest[0] - now).total_seconds()))
        return UNREAD_COUNT_CACHE_SECONDS

    return cache.get_or_set(f"tribu:notif_count:{user.id}", _ttl, _load)


@router.patch(
    "/{notification_id}/read",
    summary="Mark notification as read",
    description="Mark a single notification as read.",
    response_description="Confirmation",
    responses={**NOT_FOUND_RESPONSE},
)
def mark_read(notification_id: int, user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("profile:write")):
    notif = db.query(Notification).filter(Notification.id == notification_id, Notification.user_id == user.id).first()
    if not notif:
        raise HTTPException(status_code=404, detail=error_detail(NOTIFICATION_NOT_FOUND))
    if not notif.read:
        notif.read = True
        notif.read_at = utcnow()
    db.commit()
    cache.invalidate(f"tribu:notif_count:{user.id}")
    return {"status": "ok"}


@router.post(
    "/read-all",
    summary="Mark all notifications as read",
    description="Mark all unread notifications as read for the current user. Read notifications are removed a week later.",
    response_description="Confirmation",
)
def mark_all_read(user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("profile:write")):
    db.query(Notification).filter(Notification.user_id == user.id, Notification.read.is_(False)).update({"read": True, "read_at": utcnow()}, synchronize_session=False)
    db.commit()
    cache.invalidate(f"tribu:notif_count:{user.id}")
    return {"status": "ok"}


@router.delete(
    "",
    summary="Delete all notifications",
    description=(
        "Permanently delete the current user's notifications. With `up_to_id`, only notifications up to and "
        "including that ID go, so one that arrived after the list was loaded stays. With `user_id`, nothing "
        "is deleted unless it is the signed-in user's ID, so a delete started under one account never "
        "reaches another that signed in meanwhile."
    ),
    response_description="Confirmation with the number of deleted notifications",
)
def delete_all_notifications(
    up_to_id: int | None = Query(None, ge=1, description="Delete only notifications with an ID up to this one"),
    user_id: int | None = Query(None, ge=1, description="Delete only when this is the signed-in user's ID"),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:write"),
):
    if user_id is not None and user_id != user.id:
        return {"status": "ok", "deleted": 0}
    query = db.query(Notification).filter(Notification.user_id == user.id)
    if up_to_id is not None:
        query = query.filter(Notification.id <= up_to_id)
    deleted = query.delete(synchronize_session=False)
    db.commit()
    cache.invalidate(f"tribu:notif_count:{user.id}")
    return {"status": "ok", "deleted": deleted}


@router.delete(
    "/{notification_id}",
    summary="Delete a notification",
    description="Permanently delete a notification.",
    response_description="Confirmation",
    responses={**NOT_FOUND_RESPONSE},
)
def delete_notification(notification_id: int, user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("profile:write")):
    notif = db.query(Notification).filter(Notification.id == notification_id, Notification.user_id == user.id).first()
    if not notif:
        raise HTTPException(status_code=404, detail=error_detail(NOTIFICATION_NOT_FOUND))
    db.delete(notif)
    db.commit()
    cache.invalidate(f"tribu:notif_count:{user.id}")
    return {"status": "ok"}


@router.get(
    "/stream",
    summary="Stream notifications (SSE)",
    description="Server-Sent Events stream that pushes new notifications in real time. The connection polls every 5 seconds and emits `data:` frames as JSON.",
    response_description="SSE event stream (text/event-stream)",
)
async def notification_stream(
    user: User = Depends(current_user),
    last_event_id: int = Query(0, alias="lastEventId"),
    _scope=require_scope("profile:read"),
):
    user_id = user.id

    async def event_generator():
        last_id = last_event_id
        try:
            while True:
                db = SessionLocal()
                try:
                    query = (
                        db.query(Notification)
                        .filter(Notification.user_id == user_id, Notification.id > last_id, still_shown())
                        .order_by(Notification.id.asc())
                        .all()
                    )
                    for notif in query:
                        data = NotificationResponse.model_validate(notif).model_dump_json()
                        yield f"id: {notif.id}\nevent: notification_new\ndata: {data}\n\n"
                        last_id = notif.id
                finally:
                    db.close()
                yield ": keepalive\n\n"
                await asyncio.sleep(5)
        except asyncio.CancelledError:
            return

    return StreamingResponse(event_generator(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get(
    "/push/vapid-key",
    summary="Get VAPID public key",
    description="Return the VAPID public key for push subscription. Returns null if push is not configured.",
    response_description="VAPID public key or null",
)
def vapid_key():
    key = get_vapid_public_key()
    return {"vapid_key": key}


def _push_blocked_reason(
    *,
    server_configured: bool,
    pywebpush_available: bool,
    native_sender_available: bool,
    push_enabled: bool,
    subscription_count: int,
    web_subscription_count: int = 0,
    native_subscription_count: int = 0,
) -> str | None:
    if not push_enabled:
        return "preference_disabled"
    if subscription_count == 0:
        return "no_subscription"
    if native_subscription_count > 0:
        return None if native_sender_available else "native_sender_unavailable"
    if web_subscription_count > 0 and not server_configured:
        return "server_not_configured"
    if web_subscription_count > 0 and not pywebpush_available:
        return "sender_unavailable"
    return None


@router.get(
    "/push/status",
    response_model=PushStatusResponse,
    summary="Get push readiness status",
    description="Return redacted push readiness diagnostics for the current user and device setup.",
    response_description="Push readiness diagnostics",
)
def push_status(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:read"),
):
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
    subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id).count()
    native_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform.in_(("expo", "fcm"))).count()
    fcm_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform == "fcm").count()
    expo_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform == "expo").count()
    web_subscription_count = max(subscription_count - native_subscription_count, 0)
    last_log = (
        db.query(NotificationSentLog)
        .filter(NotificationSentLog.user_id == user.id)
        .order_by(NotificationSentLog.last_attempt_at.desc().nullslast(), NotificationSentLog.sent_at.desc())
        .first()
    )
    server_configured = is_vapid_configured()
    sender_available = is_pywebpush_available()
    fcm_configured = is_fcm_configured()
    native_sender_available = expo_subscription_count > 0 or (fcm_subscription_count > 0 and fcm_configured)
    push_enabled = bool(pref and pref.push_enabled)
    blocked_reason = _push_blocked_reason(
        server_configured=server_configured,
        pywebpush_available=sender_available,
        native_sender_available=native_sender_available,
        push_enabled=push_enabled,
        subscription_count=subscription_count,
        web_subscription_count=web_subscription_count,
        native_subscription_count=native_subscription_count,
    )
    return {
        "server_configured": server_configured,
        "vapid_public_key_available": bool(get_vapid_public_key()),
        "pywebpush_available": sender_available,
        "fcm_configured": fcm_configured,
        "native_sender_available": native_sender_available,
        "subscription_count": subscription_count,
        "web_subscription_count": web_subscription_count,
        "native_subscription_count": native_subscription_count,
        "push_enabled": push_enabled,
        "ready": blocked_reason is None,
        "blocked_reason": blocked_reason,
        "last_attempt": (
            {
                "status": last_log.status,
                "last_attempt_at": last_log.last_attempt_at,
                "delivered_at": last_log.delivered_at,
                "delivery_attempts": last_log.delivery_attempts,
            }
            if last_log
            else None
        ),
    }


@router.post(
    "/push/test",
    response_model=PushTestResponse,
    summary="Send a test push notification",
    description="Attempt a redacted test push to the current user's stored subscriptions.",
    response_description="Redacted test push outcome",
)
def push_test(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:write"),
):
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
    subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id).count()
    native_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform.in_(("expo", "fcm"))).count()
    fcm_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform == "fcm").count()
    expo_subscription_count = db.query(PushSubscription).filter(PushSubscription.user_id == user.id, PushSubscription.platform == "expo").count()
    web_subscription_count = max(subscription_count - native_subscription_count, 0)
    fcm_configured = is_fcm_configured()
    blocked_reason = _push_blocked_reason(
        server_configured=is_vapid_configured(),
        pywebpush_available=is_pywebpush_available(),
        native_sender_available=expo_subscription_count > 0 or (fcm_subscription_count > 0 and fcm_configured),
        push_enabled=bool(pref and pref.push_enabled),
        subscription_count=subscription_count,
        web_subscription_count=web_subscription_count,
        native_subscription_count=native_subscription_count,
    )
    if blocked_reason:
        return {
            "status": "skipped",
            "attempted": 0,
            "succeeded": 0,
            "failed": 0,
            "removed": 0,
            "skipped_reason": blocked_reason,
        }

    result = send_push_for_user(
        db,
        user.id,
        "Tribu test notification",
        "Push notifications are ready for this device.",
        "settings",
    )
    db.commit()
    if result.succeeded > 0:
        status = "sent"
    elif result.attempted == 0:
        status = "skipped"
    else:
        status = "failed"
    return {
        "status": status,
        "attempted": result.attempted,
        "succeeded": result.succeeded,
        "failed": result.failed,
        "removed": result.removed,
        "skipped_reason": result.skipped_reason,
    }


@router.post(
    "/push/subscribe",
    summary="Register push subscription",
    description="Register a browser push subscription for the current user. Upserts on endpoint.",
    response_description="Confirmation",
)
def push_subscribe(
    payload: PushSubscriptionCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:write"),
):
    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
    if existing:
        existing.user_id = user.id
        existing.p256dh = payload.p256dh or ""
        existing.auth = payload.auth or ""
        existing.platform = payload.platform
        existing.device_name = payload.device_name
        existing.supports_actions = payload.supports_actions
    else:
        sub = PushSubscription(
            user_id=user.id,
            endpoint=payload.endpoint,
            p256dh=payload.p256dh or "",
            auth=payload.auth or "",
            platform=payload.platform,
            device_name=payload.device_name,
            supports_actions=payload.supports_actions,
        )
        db.add(sub)

    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
    if not pref:
        pref = NotificationPreference(user_id=user.id, push_enabled=True)
        db.add(pref)
    else:
        pref.push_enabled = True

    db.commit()
    cache.invalidate(f"tribu:notif_prefs:{user.id}")
    return {"status": "ok"}


@router.post(
    "/push/unsubscribe",
    summary="Unregister push subscription",
    description="Remove a browser push subscription. Disables push if no subscriptions remain.",
    response_description="Confirmation",
)
def push_unsubscribe(
    payload: PushUnsubscribe,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:write"),
):
    sub = db.query(PushSubscription).filter(
        PushSubscription.endpoint == payload.endpoint,
        PushSubscription.user_id == user.id,
    ).first()
    if sub:
        db.delete(sub)

    remaining = db.query(PushSubscription).filter(PushSubscription.user_id == user.id).count()
    if remaining <= (1 if sub else 0):
        pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
        if pref:
            pref.push_enabled = False

    db.commit()
    cache.invalidate(f"tribu:notif_prefs:{user.id}")
    return {"status": "ok"}


@router.get(
    "/preferences",
    response_model=NotificationPreferenceResponse,
    summary="Get notification preferences",
    description="Return the current user's notification preferences (reminders, quiet hours).",
    response_description="Notification preferences",
)
def get_preferences(user: User = Depends(current_user), db: Session = Depends(get_db), _scope=require_scope("profile:read")):
    def _load():
        pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
        if not pref:
            return {
                "reminders_enabled": True,
                "reminder_minutes": 30,
                "reminder_evening_before": False,
                "reminder_evening_all_day": False,
                "quiet_start": None,
                "quiet_end": None,
                "push_enabled": False,
                "push_categories": normalize_push_categories(None),
            }
        data = NotificationPreferenceResponse.model_validate(pref).model_dump()
        data["push_categories"] = normalize_push_categories(data.get("push_categories"))
        return data
    data = cache.get_or_set(f"tribu:notif_prefs:{user.id}", 600, _load)
    return NotificationPreferenceResponse(**data)


@router.put(
    "/preferences",
    response_model=NotificationPreferenceResponse,
    summary="Update notification preferences",
    description="Update the current user's notification preferences. Creates default preferences if none exist.",
    response_description="Updated notification preferences",
)
def update_preferences(
    payload: NotificationPreferenceUpdate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("profile:write"),
):
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user.id).first()
    if not pref:
        pref = NotificationPreference(user_id=user.id)
        db.add(pref)

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(pref, field, value)

    db.commit()
    db.refresh(pref)
    cache.invalidate(f"tribu:notif_prefs:{user.id}")
    return pref


@router.post(
    "/actions",
    summary="Run a reminder action",
    description=(
        "Run a button of a reminder notification (Tribu 2.0, N-2): `done` completes the task, `snooze` "
        "reminds again in one hour. The reminder push carries a signed token for its own actions, so this "
        "works without a session from a lock screen or a service worker."
    ),
    response_description="What happened",
)
def run_notification_action(payload: NotificationActionRequest, db: Session = Depends(get_db)):
    try:
        return apply_action(db, payload.token, payload.action)
    except NotificationActionError as exc:
        raise HTTPException(status_code=exc.status, detail=error_detail(exc.code))

