from datetime import datetime, timedelta
import logging
import re
from typing import Callable, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core import cache
from app.core.activity import record_activity
from app.core.config import env_int
from app.core.clock import local_day_bounds_as_utc_naive, local_wall_to_utc_naive, to_local_wall_naive, utcnow
from app.core.calendar_icons import normalize_calendar_event_icon
from app.core.calendar_subscriptions import (
    IcsSubscriptionError,
    fetch_ics_text,
    hostname_from_url,
    validate_subscription_url,
)
from app.core.deps import current_user, current_user_via_token_param, ensure_adult, ensure_family_membership
from app.core.ics_utils import EVENT_SCHEDULE_FIELDS, EXTERNAL_EVENT_SOURCES, _all_day_end, default_ical_uid, event_core_snapshot, events_to_ics, ics_to_event_dicts
from app.core.notification_preferences import should_push_notification_type
from app.core.push import send_push_for_user
from app.core.recurrence import (
    VALID_RECURRENCES,
    WEEKLY_RECURRENCES,
    family_occurrences,
    find_occurrence,
    normalize_weekdays,
    resolved_event_color,
    with_subscription_color,
)
from app.core.scopes import require_scope
from app.core.webhooks import dispatch_webhook_event
from app.database import get_db
from app.models import CalendarEvent, CalendarSubscription, CalendarSubscriptionSync, Membership, Notification, NotificationPreference, User
from app.schemas import AUTH_RESPONSES, NOT_FOUND_RESPONSE, CalendarEventCreate, CalendarEventResponse, CalendarEventUpdate, CalendarIcsImport, CalendarIcsSubscribe, CalendarSubscriptionCreate, CalendarSubscriptionResponse, CalendarSubscriptionUpdate, EventReminderMuteRequest, EventReminderMuteResponse, PaginatedCalendarEvents
from app.core.errors import (
    ASSIGNEE_NOT_FAMILY_MEMBER,
    END_BEFORE_START,
    EVENT_EXTERNAL_READONLY,
    EVENT_NOT_FOUND,
    EVENT_OCCURRENCE_NOT_FOUND,
    EVENT_REMINDER_CREATOR_ONLY,
    INVALID_RECURRENCE,
    error_detail,
)
from app.core.event_reminders import (
    ReminderMuteError,
    clear_reminder_mute,
    event_link,
    reminder_mute_states,
    reminder_settings_row,
    series_reminder_owners,
    set_reminder_mute,
    with_series_reminder_owner,
)

router = APIRouter(prefix="/calendar", tags=["calendar"], responses={**AUTH_RESPONSES})
logger = logging.getLogger(__name__)


@router.get(
    "/events",
    response_model=PaginatedCalendarEvents,
    summary="List calendar events",
    description="Return paginated calendar events for a family, with optional date range filtering and recurrence expansion. Scope: `calendar:read`.",
    response_description="Paginated list of calendar events",
)
def list_calendar_events(
    family_id: int,
    range_start: Optional[datetime] = Query(None),
    range_end: Optional[datetime] = Query(None),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:read"),
):
    ensure_family_membership(db, user.id, family_id)

    if range_start and range_end:
        range_start = to_local_wall_naive(range_start)
        range_end = to_local_wall_naive(range_end)

        events, all_occurrences = family_occurrences(db, family_id, range_start, range_end)
        total = len(all_occurrences)
        page = all_occurrences[offset:offset + limit]

        owners = series_reminder_owners(db, events)
        muted = reminder_mute_states(db, user.id, events, page)
        items = [
            CalendarEventResponse(**with_series_reminder_owner(o, owners), reminder_muted=state)
            for o, state in zip(page, muted)
        ]
        return PaginatedCalendarEvents(items=items, total=total, offset=offset, limit=limit)

    base = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id)
    total = base.count()
    rows = (
        base.options(with_subscription_color())
        .order_by(CalendarEvent.starts_at.asc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    owners = series_reminder_owners(db, rows)
    muted = reminder_mute_states(db, user.id, rows)
    items = [_event_response(row, owners, state) for row, state in zip(rows, muted)]
    return PaginatedCalendarEvents(items=items, total=total, offset=offset, limit=limit)


def _event_response(
    event: CalendarEvent, owners: dict[int, tuple[Optional[int], bool]], reminder_muted: Optional[str] = None,
) -> CalendarEventResponse:
    """The API view of ``event``; a changed occurrence of a series shows the
    series' creator and reminder setting, which are the ones that apply."""
    response = CalendarEventResponse.model_validate(event)
    update: dict = {"reminder_muted": reminder_muted, "color": resolved_event_color(event)}
    owner = owners.get(event.id)
    if owner is not None:
        update.update(created_by_user_id=owner[0], remind_only_creator=owner[1])
    return response.model_copy(update=update)


def _family_member_names(db: Session, family_id: int) -> dict[int, str]:
    """Preload ``{user_id: display_name}`` once so ICS attendee
    projection needs no per-event member queries."""
    rows = (
        db.query(User.id, User.display_name)
        .join(Membership, Membership.user_id == User.id)
        .filter(Membership.family_id == family_id)
        .all()
    )
    return {int(user_id): display_name for user_id, display_name in rows}


@router.get(
    "/events/export.ics",
    summary="Export calendar as ICS",
    description="Download all family calendar events as an ICS file. Adult only. Scope: `calendar:read`.",
    response_description="ICS file download",
)
def export_calendar_ics(
    family_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:read"),
):
    ensure_adult(db, user.id, family_id)
    events = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).all()
    ics_text = events_to_ics(events, member_names=_family_member_names(db, family_id))
    return Response(
        content=ics_text,
        media_type="text/calendar",
        headers={"Content-Disposition": "attachment; filename=tribu-calendar.ics"},
    )


@router.get(
    "/events/feed.ics",
    summary="Calendar subscription feed",
    description="ICS feed URL for calendar app subscriptions. Supports `?token=` query parameter for authentication. Scope: `calendar:read`.",
    response_description="ICS calendar feed",
)
def calendar_feed_ics(
    family_id: int,
    user: User = Depends(current_user_via_token_param),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:read"),
):
    ensure_family_membership(db, user.id, family_id)
    events = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).all()
    ics_text = events_to_ics(events, member_names=_family_member_names(db, family_id))
    return Response(
        content=ics_text,
        media_type="text/calendar",
        headers={"Content-Disposition": "inline; filename=tribu-calendar.ics"},
    )

def _subscription_label(source_name: str | None, source_url: str) -> str:
    return (source_name or "").strip() or hostname_from_url(source_url) or source_url


MEANINGFUL_EVENT_ACTIVITY_FIELDS = {"title", *EVENT_SCHEDULE_FIELDS, "assigned_to", "icon"}


def _calendar_event_snapshot(event: CalendarEvent) -> dict:
    return {field: getattr(event, field) for field in MEANINGFUL_EVENT_ACTIVITY_FIELDS}


def _record_calendar_activity(
    db: Session,
    *,
    event: CalendarEvent,
    user: User,
    action: str,
    object_label: str | None = None,
    verb: str | None = None,
) -> None:
    record_activity(
        db,
        family_id=event.family_id,
        actor_user_id=user.id,
        actor_display_name=user.display_name,
        action=action,
        object_type="calendar_event",
        object_id=event.id,
        object_label=object_label or event.title,
        verb=verb or action,
        object_kind="calendar event",
    )


def _safe_subscription_error(exc: Exception) -> str:
    if isinstance(exc, IcsSubscriptionError):
        return str(exc)
    if isinstance(exc, SQLAlchemyError):
        return "Could not store the feed's events"
    return "Could not fetch subscription URL"


def max_ics_events() -> int:
    """How many VEVENTs one import, feed sync or preview takes over (``ICS_MAX_EVENTS``)."""
    return env_int("ICS_MAX_EVENTS", 500)


SUBSCRIPTION_SKIP_ERROR = "VEVENT UID already exists as a non-subscription or different-feed event; skipped to avoid overwriting it"
IMPORT_SKIP_ERROR = "VEVENT UID already exists as a non-imported event; skipped to avoid overwriting a local or synced event"


def _matches_local_export(local: CalendarEvent, event_dict: dict) -> bool:
    if local.title.strip() != event_dict["title"] or local.all_day != event_dict["all_day"]:
        return False
    if local.all_day:
        return local.starts_at.date() == event_dict["starts_at"].date()
    return local.starts_at.replace(microsecond=0) == event_dict["starts_at"]


def _find_ics_event(db: Session, family_id: int, event_dict: dict) -> tuple[Optional[CalendarEvent], Optional[CalendarEvent]]:
    """Return the row a parsed VEVENT would update and the row deciding who owns it.

    A VEVENT is identified by its UID plus RECURRENCE-ID. A changed
    occurrence that has no row yet belongs to whoever owns its series,
    so it cannot attach itself to another source's series.
    """
    ical_uid = event_dict.get("ical_uid")
    if not ical_uid:
        return None, None
    recurrence_id = event_dict.get("recurrence_id")
    by_uid = db.query(CalendarEvent).filter(
        CalendarEvent.family_id == family_id,
        CalendarEvent.ical_uid == ical_uid,
    )
    if recurrence_id is None:
        existing = by_uid.filter(CalendarEvent.recurrence_id.is_(None)).first()
        if existing is not None or event_dict.get("source_type") != "import":
            return existing, existing
        match = re.fullmatch(r"tribu-event-([1-9][0-9]{0,9})@tribu\.local", ical_uid)
        if not match or (local_id := int(match.group(1))) > 2_147_483_647:
            return None, None
        local = db.query(CalendarEvent).filter(
            CalendarEvent.id == local_id,
            CalendarEvent.family_id == family_id,
            CalendarEvent.source_type == "local",
            CalendarEvent.ical_uid.is_(None),
            CalendarEvent.recurrence_id.is_(None),
        ).first()
        if local is None:
            return None, None
        # Returning (local, None) counts an unchanged re-import as an update while
        # _apply_ics_events skips writing import fields onto the local row.
        return (local, None) if _matches_local_export(local, event_dict) else (None, local)
    existing = by_uid.filter(CalendarEvent.recurrence_id == recurrence_id).first()
    if existing is not None:
        return existing, existing
    return None, by_uid.filter(CalendarEvent.recurrence_id.is_(None)).first()


def _apply_ics_events(
    db: Session,
    *,
    family_id: int,
    valid_events: list[dict],
    errors: list[dict],
    owns: Callable[[CalendarEvent], bool],
    skip_error: str,
) -> tuple[int, int, int, int]:
    """Create or update rows for parsed VEVENTs and return (created, updated, skipped, removed).

    Rows owned by another source are skipped with ``skip_error``
    appended to ``errors``. Changed occurrences that a series in the
    feed no longer lists are removed, so the series shows its regular
    occurrence again.
    """
    created = 0
    updated = 0
    skipped = 0
    limit = max_ics_events()
    for event_dict in valid_events[:limit]:
        existing, owner = _find_ics_event(db, family_id, event_dict)
        if owner is not None and not owns(owner):
            skipped += 1
            errors.append({
                "index": created + updated + skipped,
                "summary": event_dict.get("title", ""),
                "error": skip_error,
            })
            continue
        if existing is not None:
            if existing.source_type != "local":
                for key, value in event_dict.items():
                    if key in {"imported_at", "created_by_user_id"}:
                        continue
                    setattr(existing, key, value)
                if not existing.all_day:
                    existing.display_as_context = False
            updated += 1
        else:
            if owner is not None and event_dict.get("recurrence_id") is not None:
                # A new changed occurrence is part of the series' event:
                # it keeps the series' creator, assignment, styling and who is reminded.
                event_dict = {
                    "color": owner.color,
                    "icon": owner.icon,
                    **event_dict,
                    "created_by_user_id": owner.created_by_user_id,
                    "remind_only_creator": owner.remind_only_creator,
                    "display_as_context": bool(owner.display_as_context and event_dict.get("all_day")),
                    "assigned_to": owner.assigned_to,
                }
            db.add(CalendarEvent(**event_dict))
            created += 1
    if len(valid_events) > limit:
        skipped += len(valid_events) - limit
        errors.append({"index": limit, "summary": "", "error": f"Only the first {limit} events were processed"})

    removed = 0
    series_uids = {d["ical_uid"] for d in valid_events if d.get("ical_uid") and d.get("recurrence_id") is None}
    listed = {(d["ical_uid"], d["recurrence_id"]) for d in valid_events if d.get("recurrence_id") is not None}
    if series_uids:
        changed_occurrences = (
            db.query(CalendarEvent)
            .filter(
                CalendarEvent.family_id == family_id,
                CalendarEvent.ical_uid.in_(series_uids),
                CalendarEvent.recurrence_id.isnot(None),
            )
            .all()
        )
        for row in changed_occurrences:
            if (row.ical_uid, row.recurrence_id) not in listed and owns(row):
                db.delete(row)
                removed += 1
    return created, updated, skipped, removed


def _sync_history(subscription: CalendarSubscription, limit: int = 5) -> list[CalendarSubscriptionSync]:
    return sorted(subscription.syncs or [], key=lambda row: row.started_at, reverse=True)[:limit]


def _subscription_response(subscription: CalendarSubscription) -> CalendarSubscriptionResponse:
    return CalendarSubscriptionResponse(
        id=subscription.id,
        family_id=subscription.family_id,
        name=subscription.name,
        source_url=subscription.source_url,
        color=subscription.color,
        status=subscription.status,
        last_synced_at=subscription.last_synced_at,
        last_sync_status=subscription.last_sync_status,
        last_sync_error=subscription.last_sync_error,
        last_created=subscription.last_created or 0,
        last_updated=subscription.last_updated or 0,
        last_skipped=subscription.last_skipped or 0,
        created_by_user_id=subscription.created_by_user_id,
        created_at=subscription.created_at,
        updated_at=subscription.updated_at,
        sync_history=_sync_history(subscription),
    )


def _refresh_calendar_subscription(
    db: Session,
    *,
    subscription: CalendarSubscription,
    user_id: int,
    invalidate_dashboard: bool = False,
) -> tuple[int, int, int, list[dict]]:
    """Fetch the feed and store its events.

    The subscription row must already be committed: a failed refresh
    rolls back the event changes and then records the failure on it.
    """
    started_at = utcnow()
    created = 0
    updated = 0
    skipped = 0
    removed = 0
    errors: list[dict] = []
    status = "success"
    error_summary = None

    def owned_by_this_feed(row: CalendarEvent) -> bool:
        return row.source_type == "subscription" and (
            row.subscription_id == subscription.id
            or (row.subscription_id is None and row.source_url == subscription.source_url)
        )

    try:
        ics_text = fetch_ics_text(subscription.source_url)
        valid_events, errors = ics_to_event_dicts(
            ics_text,
            subscription.family_id,
            user_id,
            source_type="subscription",
            source_name=subscription.name,
            source_url=subscription.source_url,
        )
        now = utcnow()
        for event_dict in valid_events:
            event_dict["subscription_id"] = subscription.id
            event_dict["source_name"] = subscription.name
            event_dict["source_url"] = subscription.source_url
            event_dict["last_synced_at"] = now
            event_dict["sync_status"] = "ok"
        created, updated, skipped, removed = _apply_ics_events(
            db,
            family_id=subscription.family_id,
            valid_events=valid_events,
            errors=errors,
            owns=owned_by_this_feed,
            skip_error=SUBSCRIPTION_SKIP_ERROR,
        )
        # Surface constraint violations here, where they can still be
        # recorded as a failed refresh instead of an HTTP 500.
        db.flush()
        if errors:
            status = "partial" if created or updated else "failed"
            error_summary = errors[0].get("error")
    except Exception as exc:
        db.rollback()
        created = updated = skipped = removed = 0
        status = "failed"
        error_summary = _safe_subscription_error(exc)
        errors = [{"index": 0, "summary": "", "error": error_summary}]
        if isinstance(exc, SQLAlchemyError):
            logger.exception("Storing events of calendar subscription %s failed", subscription.id)

    finished_at = utcnow()
    subscription.last_synced_at = finished_at
    subscription.last_sync_status = status
    subscription.last_sync_error = error_summary
    subscription.last_created = created
    subscription.last_updated = updated
    subscription.last_skipped = skipped
    subscription.updated_at = finished_at
    db.add(CalendarSubscriptionSync(
        subscription_id=subscription.id,
        family_id=subscription.family_id,
        started_at=started_at,
        finished_at=finished_at,
        status=status,
        created=created,
        updated=updated,
        skipped=skipped,
        error_count=len(errors),
        error_summary=error_summary,
    ))
    db.commit()
    db.refresh(subscription)
    if invalidate_dashboard or created or updated or removed:
        cache.invalidate_pattern(f"tribu:dashboard:{subscription.family_id}:*")
    return created, updated, skipped, errors


def _classify_ics_preview(
    db: Session,
    *,
    family_id: int,
    valid_events: list[dict],
    errors: list[dict],
    source_type: str,
    normalized_url: str | None = None,
    sample_limit: int = 10,
) -> dict:
    """Classify an ICS import/refresh without mutating calendar rows."""
    would_create = 0
    would_update = 0
    would_skip = 0
    preview_errors = list(errors)
    sample_events: list[dict] = []
    limit = max_ics_events()

    for event_dict in valid_events[:limit]:
        ical_uid = event_dict.get("ical_uid")
        existing, owner = _find_ics_event(db, family_id, event_dict)
        if source_type == "import":
            owned = owner is None or owner.source_type == "import"
            skip_error = IMPORT_SKIP_ERROR
        else:
            owned = owner is None or (owner.source_type == "subscription" and owner.source_url == normalized_url)
            skip_error = SUBSCRIPTION_SKIP_ERROR

        if not owned:
            outcome = "skip"
            would_skip += 1
            preview_errors.append({
                "index": would_create + would_update + would_skip,
                "summary": event_dict.get("title", ""),
                "error": skip_error,
            })
        elif existing is not None:
            outcome = "update"
            would_update += 1
        else:
            outcome = "create"
            would_create += 1

        if len(sample_events) < sample_limit:
            sample_events.append({
                "title": event_dict.get("title", ""),
                "starts_at": event_dict.get("starts_at"),
                "ends_at": event_dict.get("ends_at"),
                "ical_uid": ical_uid,
                "outcome": outcome,
            })

    if len(valid_events) > limit:
        would_skip += len(valid_events) - limit
        preview_errors.append({
            "index": limit,
            "summary": "",
            "error": f"Only the first {limit} events would be processed",
        })

    return {
        "status": "ok",
        "would_create": would_create,
        "would_update": would_update,
        "would_skip": would_skip,
        "errors": preview_errors,
        "sample_events": sample_events,
    }



@router.post(
    "/events/import-ics/preview",
    summary="Preview events from ICS",
    description="Parse ICS text and classify what would be created, updated, or skipped without mutating calendar rows. Adult only. Scope: `calendar:write`.",
    response_description="Preview result with would-create/update/skip counts and errors",
)
def preview_import_calendar_ics(
    payload: CalendarIcsImport,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)
    valid_events, errors = ics_to_event_dicts(
        payload.ics_text,
        payload.family_id,
        user.id,
        source_type="import",
        source_name=payload.source_name,
        source_url=payload.source_url,
    )
    return _classify_ics_preview(
        db,
        family_id=payload.family_id,
        valid_events=valid_events,
        errors=errors,
        source_type="import",
    )

@router.post(
    "/events/import-ics",
    summary="Import events from ICS",
    description="Parse ICS text and create calendar events (at most `ICS_MAX_EVENTS`, 500 by default), with optional color, icon and source label. Adult only. Scope: `calendar:write`.",
    response_description="Import result with created count and errors",
)
def import_calendar_ics(
    payload: CalendarIcsImport,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)
    valid_events, errors = ics_to_event_dicts(
        payload.ics_text,
        payload.family_id,
        user.id,
        source_type="import",
        source_name=payload.source_name,
        source_url=payload.source_url,
    )
    overrides = payload.model_dump(include={"color", "icon"}, exclude_none=True)
    for event_dict in valid_events:
        event_dict.update(overrides)

    created, updated, skipped, removed = _apply_ics_events(
        db,
        family_id=payload.family_id,
        valid_events=valid_events,
        errors=errors,
        owns=lambda row: row.source_type == "import",
        skip_error=IMPORT_SKIP_ERROR,
    )

    db.commit()
    if created or updated or removed:
        cache.invalidate_pattern(f"tribu:dashboard:{payload.family_id}:*")
    return {"status": "ok", "created": created, "updated": updated, "skipped": skipped, "errors": errors}



@router.post(
    "/events/subscribe-ics/preview",
    summary="Preview subscribing to an external ICS URL",
    description="Fetch an external `.ics` URL once and classify what would be created, updated, or skipped without mutating calendar rows. Adult only. Scope: `calendar:write`.",
    response_description="Preview result with would-create/update/skip counts and errors",
)
def preview_subscribe_calendar_ics(
    payload: CalendarIcsSubscribe,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)

    try:
        normalized_url = validate_subscription_url(payload.source_url)
    except IcsSubscriptionError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        ics_text = fetch_ics_text(normalized_url)
    except IcsSubscriptionError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=400, detail="Could not fetch subscription URL")

    label = (payload.source_name or "").strip() or hostname_from_url(normalized_url) or normalized_url
    valid_events, errors = ics_to_event_dicts(
        ics_text,
        payload.family_id,
        user.id,
        source_type="subscription",
        source_name=label,
        source_url=normalized_url,
    )
    return _classify_ics_preview(
        db,
        family_id=payload.family_id,
        valid_events=valid_events,
        errors=errors,
        source_type="subscription",
        normalized_url=normalized_url,
    )

@router.post(
    "/events/subscribe-ics",
    summary="Subscribe to (or refresh) an external ICS URL",
    description=(
        "Fetch an external `.ics` URL once and store its events as "
        "`source_type=\"subscription\"`. Calling the endpoint again with the "
        "same URL refreshes the same rows by VEVENT UID. This is a manual "
        "subscribe/refresh — Tribu does not poll the feed in the background. "
        "Adult only. Scope: `calendar:write`."
    ),
    response_description="Subscription result with created/updated/skipped counts and errors",
)
def subscribe_calendar_ics(
    payload: CalendarIcsSubscribe,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)

    try:
        normalized_url = validate_subscription_url(payload.source_url)
    except IcsSubscriptionError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        ics_text = fetch_ics_text(normalized_url)
    except IcsSubscriptionError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        # Belt-and-braces: never let a transport library quirk surface
        # a stack trace or internal host/port to the API caller.
        raise HTTPException(status_code=400, detail="Could not fetch subscription URL")

    label = (payload.source_name or "").strip() or hostname_from_url(normalized_url) or normalized_url

    valid_events, errors = ics_to_event_dicts(
        ics_text,
        payload.family_id,
        user.id,
        source_type="subscription",
        source_name=label,
        source_url=normalized_url,
    )

    created, updated, skipped, removed = _apply_ics_events(
        db,
        family_id=payload.family_id,
        valid_events=valid_events,
        errors=errors,
        owns=lambda row: row.source_type == "subscription" and row.source_url == normalized_url,
        skip_error=SUBSCRIPTION_SKIP_ERROR,
    )

    db.commit()
    if created or updated or removed:
        cache.invalidate_pattern(f"tribu:dashboard:{payload.family_id}:*")
    return {"status": "ok", "created": created, "updated": updated, "skipped": skipped, "errors": errors}


@router.get(
    "/subscriptions",
    response_model=list[CalendarSubscriptionResponse],
    summary="List managed calendar subscriptions",
    description="Return stored external ICS feeds and recent refresh history. Adult only. Scope: `calendar:read`.",
)
def list_calendar_subscriptions(
    family_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:read"),
):
    ensure_adult(db, user.id, family_id)
    subscriptions = (
        db.query(CalendarSubscription)
        .filter(CalendarSubscription.family_id == family_id)
        .order_by(CalendarSubscription.created_at.desc())
        .all()
    )
    return [_subscription_response(subscription) for subscription in subscriptions]


def _require_managed_subscription(db: Session, subscription_id: int, user_id: int) -> CalendarSubscription:
    subscription = db.query(CalendarSubscription).filter(CalendarSubscription.id == subscription_id).first()
    if not subscription:
        raise HTTPException(status_code=404, detail="Subscription not found")
    ensure_adult(db, user_id, subscription.family_id)
    return subscription


@router.post(
    "/subscriptions",
    response_model=CalendarSubscriptionResponse,
    summary="Create or refresh a managed calendar subscription",
    description="Store an external ICS feed and refresh it immediately. Adult only. Scope: `calendar:write`.",
)
def create_calendar_subscription(
    payload: CalendarSubscriptionCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)
    try:
        normalized_url = validate_subscription_url(payload.source_url)
    except IcsSubscriptionError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    subscription = (
        db.query(CalendarSubscription)
        .filter(
            CalendarSubscription.family_id == payload.family_id,
            CalendarSubscription.source_url == normalized_url,
        )
        .first()
    )
    color_changed = False
    if subscription:
        subscription.name = _subscription_label(payload.source_name or subscription.name, normalized_url)
        subscription.status = "active"
        if "color" in payload.model_fields_set and subscription.color != payload.color:
            subscription.color = payload.color
            color_changed = True
        subscription.updated_at = utcnow()
    else:
        subscription = CalendarSubscription(
            family_id=payload.family_id,
            name=_subscription_label(payload.source_name, normalized_url),
            source_url=normalized_url,
            color=payload.color,
            status="active",
            created_by_user_id=user.id,
        )
        db.add(subscription)
    db.commit()
    _refresh_calendar_subscription(
        db,
        subscription=subscription,
        user_id=user.id,
        invalidate_dashboard=color_changed,
    )
    return _subscription_response(subscription)


@router.patch(
    "/subscriptions/{subscription_id}",
    response_model=CalendarSubscriptionResponse,
    summary="Update a managed calendar subscription",
    description="Update settings (such as display name or color) of a stored external ICS feed without refetching it. Adult only. Scope: `calendar:write`.",
    responses={**NOT_FOUND_RESPONSE},
)
def update_calendar_subscription(
    subscription_id: int,
    payload: CalendarSubscriptionUpdate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    subscription = _require_managed_subscription(db, subscription_id, user.id)
    changed = False
    if "name" in payload.model_fields_set and subscription.name != payload.name:
        subscription.name = payload.name
        db.query(CalendarEvent).filter(CalendarEvent.subscription_id == subscription.id).update(
            {CalendarEvent.source_name: payload.name},
            synchronize_session=False,
        )
        changed = True
    if "color" in payload.model_fields_set and subscription.color != payload.color:
        subscription.color = payload.color
        changed = True
    if changed:
        db.commit()
        cache.invalidate_pattern(f"tribu:dashboard:{subscription.family_id}:*")
    return _subscription_response(subscription)


@router.post(
    "/subscriptions/{subscription_id}/refresh",
    response_model=CalendarSubscriptionResponse,
    summary="Refresh a managed calendar subscription",
    description="Fetch a stored external ICS feed now and update its owned events. Adult only. Scope: `calendar:write`.",
    responses={**NOT_FOUND_RESPONSE},
)
def refresh_calendar_subscription(
    subscription_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    subscription = _require_managed_subscription(db, subscription_id, user.id)
    _refresh_calendar_subscription(db, subscription=subscription, user_id=user.id)
    return _subscription_response(subscription)


@router.delete(
    "/subscriptions/{subscription_id}",
    summary="Delete a managed calendar subscription",
    description="Remove the stored feed record. Imported events remain in the calendar with their source metadata. Adult only. Scope: `calendar:write`.",
    responses={**NOT_FOUND_RESPONSE},
)
def delete_calendar_subscription(
    subscription_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    subscription = _require_managed_subscription(db, subscription_id, user.id)
    family_id = subscription.family_id
    db.query(CalendarEvent).filter(CalendarEvent.subscription_id == subscription.id).update({CalendarEvent.subscription_id: None})
    db.delete(subscription)
    db.commit()
    cache.invalidate_pattern(f"tribu:dashboard:{family_id}:*")
    return {"status": "deleted", "subscription_id": subscription_id, "family_id": family_id}


@router.post(
    "/events",
    response_model=CalendarEventResponse,
    summary="Create a calendar event",
    description="Create a new calendar event with optional recurrence. Adult only. Scope: `calendar:write`.",
    response_description="The created calendar event",
)
def create_calendar_event(
    payload: CalendarEventCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    ensure_adult(db, user.id, payload.family_id)

    starts_at = to_local_wall_naive(payload.starts_at)
    ends_at = to_local_wall_naive(payload.ends_at)
    if ends_at and ends_at < starts_at:
        raise HTTPException(status_code=400, detail=error_detail(END_BEFORE_START))

    if payload.recurrence is not None and payload.recurrence not in VALID_RECURRENCES:
        raise HTTPException(status_code=400, detail=error_detail(INVALID_RECURRENCE, recurrence=payload.recurrence))

    recurrence_end = to_local_wall_naive(payload.recurrence_end) if payload.recurrence_end else None
    recurrence_weekdays = (
        normalize_weekdays(payload.recurrence_weekdays, starts_at) if payload.recurrence in WEEKLY_RECURRENCES else None
    )

    event = CalendarEvent(
        family_id=payload.family_id,
        title=payload.title,
        description=payload.description,
        location=(payload.location or "").strip() or None,
        starts_at=starts_at,
        ends_at=ends_at,
        all_day=payload.all_day,
        display_as_context=bool(payload.all_day and payload.display_as_context),
        recurrence=payload.recurrence,
        recurrence_end=recurrence_end,
        recurrence_weekdays=recurrence_weekdays,
        assigned_to=payload.assigned_to,
        color=payload.color,
        category=payload.category,
        icon=payload.icon,
        created_by_user_id=user.id,
        remind_only_creator=payload.remind_only_creator,
    )
    db.add(event)
    db.flush()

    _create_assignment_notifications(db, event, user.id)
    _record_calendar_activity(db, event=event, user=user, action="created")

    db.commit()
    db.refresh(event)
    cache.invalidate_pattern(f"tribu:dashboard:{payload.family_id}:*")
    dispatch_webhook_event(
        db,
        family_id=event.family_id,
        event_type="calendar.event.created",
        data={"event_id": event.id, "title": event.title, "starts_at": event.starts_at.isoformat(), "all_day": event.all_day},
    )
    return event


_EXTERNAL_EVENT_PATCH_FIELDS = frozenset({"assigned_to", "remind_only_creator", "display_as_context"})


def _ensure_series_uid(db: Session, series: CalendarEvent) -> str:
    """Stable fallback UID for a local series, or a unique variant if already taken in the family."""
    if series.ical_uid:
        return series.ical_uid
    uid = default_ical_uid(series.id)
    taken = db.query(CalendarEvent.id).filter(
        CalendarEvent.family_id == series.family_id,
        CalendarEvent.ical_uid == uid,
        CalendarEvent.id != series.id,
    ).first()
    return f"tribu-event-{series.id}-{uuid4().hex[:8]}@tribu.local" if taken else uid


@router.patch(
    "/events/{event_id}",
    response_model=CalendarEventResponse,
    summary="Update a calendar event",
    description=(
        "Partially update an existing calendar event or a single occurrence of a recurring series via "
        "`occurrence_start` (subscription feed events only allow `assigned_to`, `remind_only_creator`, and `display_as_context`; "
        "core edits to imported events turn them local so re-imports do not overwrite them). "
        "Adult only. Scope: `calendar:write`."
    ),
    response_description="The updated calendar event",
    responses={**NOT_FOUND_RESPONSE},
)
def update_calendar_event(
    event_id: int,
    payload: CalendarEventUpdate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    event = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail=error_detail(EVENT_NOT_FOUND))

    ensure_adult(db, user.id, event.family_id)
    is_occurrence_patch = payload.occurrence_start is not None
    is_exception = event.recurrence_id is not None and not event.recurrence
    if event.source_type in EXTERNAL_EVENT_SOURCES and payload.model_fields_set - _EXTERNAL_EVENT_PATCH_FIELDS:
        raise HTTPException(status_code=400, detail=error_detail(EVENT_EXTERNAL_READONLY))
    if (
        (event.source_type != "local" or is_occurrence_patch or is_exception)
        and isinstance(payload.assigned_to, list)
        and (set(payload.assigned_to) - _assigned_user_ids(db, event.family_id, "all"))
    ):
        raise HTTPException(status_code=400, detail=error_detail(ASSIGNEE_NOT_FAMILY_MEMBER))

    if (is_occurrence_patch or is_exception) and (
        bool(payload.recurrence)
        or payload.recurrence_end is not None
        or bool(payload.recurrence_weekdays)
        or (payload.all_day is not None and payload.all_day != bool(event.all_day))
    ):
        raise HTTPException(status_code=400, detail=error_detail(INVALID_RECURRENCE, recurrence=payload.recurrence or "all_day"))

    series = None
    if is_occurrence_patch:
        occurrence = (
            find_occurrence(db, event, to_local_wall_naive(payload.occurrence_start))
            if event.recurrence_id is None
            else None
        )
        if occurrence is None:
            raise HTTPException(status_code=400, detail=error_detail(EVENT_OCCURRENCE_NOT_FOUND))
        if payload.remind_only_creator is not None and payload.remind_only_creator != bool(event.remind_only_creator):
            status = 403 if event.created_by_user_id != user.id else 400
            raise HTTPException(status_code=status, detail=error_detail(EVENT_REMINDER_CREATOR_ONLY))
        series = event
        event = CalendarEvent(
            family_id=series.family_id,
            title=series.title,
            description=series.description,
            location=series.location,
            starts_at=occurrence["starts_at"],
            ends_at=occurrence["ends_at"],
            all_day=series.all_day,
            display_as_context=bool(series.display_as_context),
            assigned_to=series.assigned_to,
            color=series.color,
            category=series.category,
            icon=series.icon,
            created_by_user_id=series.created_by_user_id,
            remind_only_creator=bool(series.remind_only_creator),
            ical_uid=_ensure_series_uid(db, series),
            recurrence_id=occurrence["starts_at"].replace(microsecond=0, tzinfo=None),
        )
    elif payload.remind_only_creator is not None:
        _set_remind_only_creator(db, event, payload.remind_only_creator, user)

    before = _calendar_event_snapshot(event)
    core_before = event_core_snapshot(event)
    old_assigned = event.assigned_to
    original_duration = (event.ends_at - event.starts_at) if is_occurrence_patch and event.ends_at else None

    if payload.title is not None:
        event.title = payload.title
    if payload.description is not None:
        event.description = payload.description
    if "location" in payload.model_fields_set:
        event.location = (payload.location or "").strip() or None
    if payload.starts_at is not None:
        event.starts_at = to_local_wall_naive(payload.starts_at)
        if original_duration is not None and "ends_at" not in payload.model_fields_set:
            event.ends_at = event.starts_at + original_duration
    if "ends_at" in payload.model_fields_set:
        event.ends_at = to_local_wall_naive(payload.ends_at)
    if payload.all_day is not None:
        event.all_day = payload.all_day
    if payload.display_as_context is not None:
        event.display_as_context = bool(payload.display_as_context and event.all_day)
    if not event.all_day:
        event.display_as_context = False

    if payload.recurrence is not None:
        if payload.recurrence == "":
            event.recurrence = None
            event.recurrence_end = None
        elif payload.recurrence not in VALID_RECURRENCES:
            raise HTTPException(status_code=400, detail=error_detail(INVALID_RECURRENCE, recurrence=payload.recurrence))
        else:
            event.recurrence = payload.recurrence
    if "recurrence_end" in payload.model_fields_set:
        event.recurrence_end = to_local_wall_naive(payload.recurrence_end)
    if "recurrence_weekdays" in payload.model_fields_set:
        event.recurrence_weekdays = payload.recurrence_weekdays
    if event.source_type not in EXTERNAL_EVENT_SOURCES:
        event.recurrence_weekdays = (
            normalize_weekdays(event.recurrence_weekdays, event.starts_at) if event.recurrence in WEEKLY_RECURRENCES else None
        )

    if payload.assigned_to is not None:
        event.assigned_to = payload.assigned_to
    if payload.color is not None:
        event.color = payload.color or None
    if payload.category is not None:
        event.category = payload.category or None
    if "icon" in payload.model_fields_set:
        event.icon = normalize_calendar_event_icon(payload.icon)

    if event.ends_at and event.ends_at < event.starts_at:
        raise HTTPException(status_code=400, detail=error_detail(END_BEFORE_START))

    if series is None and event.source_type == "import" and event_core_snapshot(event) != core_before:
        event.source_type = "local"

    if series is not None:
        series.ical_uid = event.ical_uid
        db.add(event)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(status_code=409, detail=error_detail(EVENT_OCCURRENCE_NOT_FOUND))

    # Changing the series' presentation also changes its existing exception
    # rows. A single-occurrence edit changes that occurrence only.
    if payload.display_as_context is not None and series is None and event.recurrence and event.recurrence_id is None and event.ical_uid:
        db.query(CalendarEvent).filter(
            CalendarEvent.family_id == event.family_id,
            CalendarEvent.ical_uid == event.ical_uid,
            CalendarEvent.recurrence_id.isnot(None),
        ).update(
            {CalendarEvent.display_as_context: CalendarEvent.all_day if event.display_as_context else False},
            synchronize_session="fetch",
        )

    if payload.assigned_to is not None and payload.assigned_to != old_assigned:
        _create_assignment_notifications(db, event, user.id, previously_assigned=old_assigned)

    if _calendar_event_snapshot(event) != before:
        _record_calendar_activity(db, event=event, user=user, action="updated")

    db.commit()
    db.refresh(event)
    cache.invalidate_pattern(f"tribu:dashboard:{event.family_id}:*")
    return _event_response(event, series_reminder_owners(db, [event]), reminder_mute_states(db, user.id, [event])[0])


@router.delete(
    "/events/{event_id}",
    summary="Delete a calendar event",
    description="Delete a calendar event or exclude a single occurrence from a recurring series. Adult only. Scope: `calendar:write`.",
    response_description="Deletion or exclusion confirmation",
    responses={**NOT_FOUND_RESPONSE},
)
def delete_calendar_event(
    event_id: int,
    occurrence_date: Optional[str] = Query(None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    event = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail=error_detail(EVENT_NOT_FOUND))

    ensure_adult(db, user.id, event.family_id)

    family_id = event.family_id

    if occurrence_date and event.recurrence:
        excluded = list(event.excluded_dates or [])
        if occurrence_date not in excluded:
            excluded.append(occurrence_date)
        event.excluded_dates = excluded
        _record_calendar_activity(db, event=event, user=user, action="removed occurrence")
        db.commit()
        cache.invalidate_pattern(f"tribu:dashboard:{family_id}:*")
        return {"status": "occurrence_excluded", "event_id": event_id, "excluded_date": occurrence_date}

    object_label = event.title
    _record_calendar_activity(db, event=event, user=user, action="deleted", object_label=object_label)
    if event.ical_uid:
        same_uid = db.query(CalendarEvent).filter(
            CalendarEvent.family_id == family_id,
            CalendarEvent.ical_uid == event.ical_uid,
        )
        if event.recurrence_id is None:
            # Changed occurrences belong to the series and go with it.
            same_uid.filter(CalendarEvent.recurrence_id.isnot(None)).delete(synchronize_session=False)
        elif event.recurrence:
            # Deleting a series that changed all following occurrences
            # cancels those too: the earlier series rows end before it.
            new_end = event.recurrence_id - timedelta(seconds=1)
            for earlier in same_uid.filter(CalendarEvent.recurrence.isnot(None), CalendarEvent.id != event.id):
                if (earlier.recurrence_id is None or earlier.recurrence_id < event.recurrence_id) and (
                    earlier.recurrence_end is None or earlier.recurrence_end > new_end
                ):
                    earlier.recurrence_end = new_end
        else:
            # Deleting a changed occurrence cancels it instead of letting
            # the regular series occurrence reappear.
            cancelled_date = event.recurrence_id.strftime("%Y-%m-%d")
            for series in same_uid.filter(CalendarEvent.recurrence.isnot(None)):
                excluded = list(series.excluded_dates or [])
                if cancelled_date not in excluded:
                    series.excluded_dates = excluded + [cancelled_date]
    db.delete(event)
    db.commit()
    cache.invalidate_pattern(f"tribu:dashboard:{family_id}:*")
    return {"status": "deleted", "event_id": event_id}


def _event_for_reminder_mute(db: Session, event_id: int, user: User) -> CalendarEvent:
    event = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event:
        raise HTTPException(status_code=404, detail=error_detail(EVENT_NOT_FOUND))
    # Any member can be reminded, so any member may take themselves off:
    # children and members who cannot edit the event too.
    ensure_family_membership(db, user.id, event.family_id)
    return event


@router.put(
    "/events/{event_id}/reminder-mute",
    response_model=EventReminderMuteResponse,
    summary="Stop reminding me of an event",
    description=(
        "Take the signed-in user off the reminder before this event starts, in the app, by push and in the "
        "count for household destinations. Taking part (`assigned_to`) is not affected. Any family member "
        "may do this, also children and members who cannot edit the event. For a series, `scope` "
        "`occurrence` mutes the occurrence starting at `occurrence_start` (a changed occurrence needs none) "
        "and `series` every occurrence; a single event is muted as a whole. Undo with DELETE. "
        "Scope: `calendar:write`."
    ),
    response_description="The user's reminder state for the event or occurrence",
    responses={**NOT_FOUND_RESPONSE},
)
def mute_event_reminder(
    event_id: int,
    payload: EventReminderMuteRequest,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    event = _event_for_reminder_mute(db, event_id, user)
    try:
        state = set_reminder_mute(db, user.id, event, payload.scope, payload.occurrence_start)
    except ReminderMuteError as exc:
        raise HTTPException(status_code=400, detail=error_detail(exc.code))
    db.commit()
    return EventReminderMuteResponse(event_id=event_id, occurrence_start=payload.occurrence_start, reminder_muted=state)


@router.delete(
    "/events/{event_id}/reminder-mute",
    response_model=EventReminderMuteResponse,
    summary="Remind me of an event again",
    description=(
        "Undo a mute of the signed-in user. With `occurrence_start` (or for a changed occurrence) that "
        "occurrence reminds again, which also lifts a mute of the whole series; without it, every mute of "
        "the series or event goes. Scope: `calendar:write`."
    ),
    response_description="The user's reminder state for the event or occurrence",
    responses={**NOT_FOUND_RESPONSE},
)
def unmute_event_reminder(
    event_id: int,
    occurrence_start: Optional[datetime] = Query(None, description="Start of the occurrence as the calendar lists it"),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("calendar:write"),
):
    clear_reminder_mute(db, user.id, _event_for_reminder_mute(db, event_id, user), occurrence_start)
    db.commit()
    return EventReminderMuteResponse(event_id=event_id, occurrence_start=occurrence_start, reminder_muted=None)


def _set_remind_only_creator(db: Session, event: CalendarEvent, value: bool, user: User) -> None:
    """Switch whether only the creator of ``event`` is reminded.

    Only the creator may change it; sending the current value is fine for
    anyone, so clients can send the whole form back. The setting belongs to
    the series, so a changed occurrence and the series always agree.
    """
    series = reminder_settings_row(db, event)
    if value == bool(series.remind_only_creator):
        return
    if series.created_by_user_id != user.id:
        raise HTTPException(status_code=403, detail=error_detail(EVENT_REMINDER_CREATOR_ONLY))
    series.remind_only_creator = value
    if series.ical_uid:
        (
            db.query(CalendarEvent)
            .filter(
                CalendarEvent.family_id == series.family_id,
                CalendarEvent.ical_uid == series.ical_uid,
                CalendarEvent.recurrence_id.isnot(None),
            )
            .update({CalendarEvent.remind_only_creator: value}, synchronize_session="fetch")
        )


def _assigned_user_ids(db: Session, family_id: int, assigned) -> set[int]:
    """The members an ``assigned_to`` value stands for."""
    if assigned == "all":
        return {uid for (uid,) in db.query(Membership.user_id).filter(Membership.family_id == family_id)}
    if not isinstance(assigned, list):
        return set()
    ids = set()
    for value in assigned:
        try:
            ids.add(int(value))
        except (TypeError, ValueError):
            continue
    return ids


def _assignment_expiry(event: CalendarEvent) -> datetime | None:
    """When an assignment notice is moot: once a single event is over, or a
    series has ended. Naive UTC."""
    if event.recurrence:
        if event.recurrence_end is None:
            return None
        return local_day_bounds_as_utc_naive(event.recurrence_end.date())[1]
    if event.starts_at is None:
        return None
    if event.all_day:
        # All-day spans end at midnight after their last day (exclusive),
        # read the same way as for calendar feeds.
        last_day_after = _all_day_end(event.starts_at.date(), event.ends_at)
        return local_day_bounds_as_utc_naive(last_day_after)[0]
    return local_wall_to_utc_naive(event.ends_at or event.starts_at)


def _create_assignment_notifications(db: Session, event: CalendarEvent, actor_user_id: int, previously_assigned=None):
    """Tells members they were assigned to an event.

    After an edit only members who were not assigned before hear about it;
    the others already have a notice for this event.
    """
    user_ids = _assigned_user_ids(db, event.family_id, event.assigned_to)
    if previously_assigned is not None:
        user_ids -= _assigned_user_ids(db, event.family_id, previously_assigned)
    user_ids.discard(actor_user_id)
    if not user_ids:
        return
    expires_at = _assignment_expiry(event)

    for uid in sorted(user_ids):
        notification = Notification(
            user_id=uid,
            family_id=event.family_id,
            type="event_assigned",
            title=event.title,
            body=None,
            link=event_link(event.id, event.family_id, event.starts_at),
            expires_at=expires_at,
        )
        db.add(notification)
        pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == uid).first()
        if pref and should_push_notification_type(pref, notification.type)[0]:
            try:
                send_push_for_user(db, uid, notification.title, notification.body or "You were assigned to an event.", notification.link)
            except Exception:
                logger.exception("Push notification failed for event assignment user %s", uid)
