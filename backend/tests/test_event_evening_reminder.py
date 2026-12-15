"""Optional evening-before calendar event reminders (18:00 local time)."""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app.core.clock import local_wall_to_utc_naive
from app.core.event_reminders import MUTE_OCCURRENCE, MUTE_SERIES, set_reminder_mute
from app.models import CalendarEvent, NotificationPreference, NotificationSentLog
from tests.reminder_support import add_event, add_family, reminded, run_scheduler
from tests.support import TestSession, capture_pushes, freeze_scheduler, new_client, seed_member

pytestmark = pytest.mark.usefixtures("scheduler_db", "berlin_tz")
TOMORROW = datetime(2026, 4, 26, 9, 0)


def _run_at(monkeypatch, wall: datetime) -> None:
    freeze_scheduler(monkeypatch, local_wall_to_utc_naive(wall), wall)
    run_scheduler()


def _prefs(user_ids, **fields) -> None:
    with TestSession() as db:
        for uid in user_ids:
            pref = db.get(NotificationPreference, uid)
            for key, value in fields.items():
                setattr(pref, key, value)
        db.commit()


@pytest.mark.parametrize(
    "wall, expected",
    [
        (datetime(2026, 4, 25, 17, 59), False),
        (datetime(2026, 4, 25, 18, 0), True),
        (datetime(2026, 4, 25, 23, 59), True),
        (datetime(2026, 4, 26, 0, 5), False),
    ],
)
def test_evening_window_and_timezone(destinations, monkeypatch, wall, expected):
    family_id, users = add_family()
    _prefs([users[0]], reminder_evening_before=True)
    event_id = add_event(family_id, starts_at=TOMORROW)
    _run_at(monkeypatch, wall)
    assert reminded(event_id) == ([users[0]] if expected else [])
    assert destinations == []


def test_opt_in_repeat_overlap_and_normal_reminder(destinations, monkeypatch):
    family_id, users = add_family()
    _prefs([users[0]], reminder_evening_before=True)
    _prefs([users[2]], reminder_evening_before=True, reminders_enabled=False)
    event_id = add_event(family_id, starts_at=TOMORROW)

    _run_at(monkeypatch, datetime(2026, 4, 25, 18, 5))
    _run_at(monkeypatch, datetime(2026, 4, 25, 20, 0))
    assert reminded(event_id) == [users[0]]
    assert destinations == []

    # Normal lead time already due (23:50 for 00:10): normal delivery only, no evening duplicate.
    soon = add_event(family_id, starts_at=datetime(2026, 4, 26, 0, 10))
    _run_at(monkeypatch, datetime(2026, 4, 25, 23, 50))
    assert reminded(soon) == sorted(users[:2])
    assert [call["source_id"] for call in destinations] == [soon]

    _run_at(monkeypatch, TOMORROW - timedelta(minutes=20))
    assert reminded(event_id) == sorted([users[0], users[0], users[1]])
    assert [call["source_id"] for call in destinations] == [soon, event_id]
    with TestSession() as db:
        keys = {
            key
            for (key,) in db.query(NotificationSentLog.trigger_key).filter_by(
                user_id=users[0],
                source_type="event",
                source_id=event_id,
            )
        }
    assert len(keys) == 2


def test_filters_series_mutes_and_creator_only(destinations, monkeypatch):
    family_id, users = add_family()
    _prefs(users, reminder_evening_before=True)
    timed = add_event(family_id, starts_at=TOMORROW)
    all_day = add_event(family_id, starts_at=datetime(2026, 4, 26, 0, 0), all_day=True)
    today_later = add_event(family_id, starts_at=datetime(2026, 4, 25, 22, 0))
    day_after = add_event(family_id, starts_at=TOMORROW + timedelta(days=1))
    creator_only = add_event(
        family_id,
        starts_at=TOMORROW + timedelta(hours=2),
        created_by_user_id=users[1],
        remind_only_creator=True,
    )
    series = add_event(
        family_id,
        recurrence="daily",
        starts_at=TOMORROW - timedelta(days=3),
    )
    moved_series = add_event(
        family_id,
        recurrence="weekly",
        starts_at=datetime(2026, 4, 19, 10, 0),
        ical_uid="choir@example.com",
    )
    moved = add_event(
        family_id,
        ical_uid="choir@example.com",
        recurrence_id=datetime(2026, 4, 26, 10, 0),
        starts_at=datetime(2026, 4, 26, 15, 0),
    )
    with TestSession() as db:
        for uid, eid, scope, occ in (
            (users[0], series, MUTE_SERIES, None),
            (users[1], series, MUTE_OCCURRENCE, TOMORROW),
            (users[2], series, MUTE_OCCURRENCE, TOMORROW + timedelta(days=1)),
            (users[0], moved_series, MUTE_SERIES, None),
        ):
            set_reminder_mute(db, uid, db.get(CalendarEvent, eid), scope, occ)
        db.commit()

    _run_at(monkeypatch, datetime(2026, 4, 25, 18, 10))
    assert reminded(timed) == sorted(users)
    assert reminded(all_day) == []
    assert reminded(today_later) == []
    assert reminded(day_after) == []
    assert reminded(moved_series) == []
    assert reminded(creator_only) == [users[1]]
    assert reminded(series) == [users[2]]
    assert reminded(moved) == sorted(users[1:])
    assert destinations == []


def test_quiet_hours_and_push_delivery(destinations, monkeypatch):
    family_id, users = add_family()
    _prefs([users[0]], reminder_evening_before=True, quiet_start="18:00", quiet_end="21:00", push_enabled=True)
    _prefs([users[1]], reminder_evening_before=True, push_enabled=True, push_categories={"calendar_reminders": False})
    event_id = add_event(family_id, starts_at=TOMORROW)
    pushes = capture_pushes(monkeypatch)

    _run_at(monkeypatch, datetime(2026, 4, 25, 18, 30))
    assert reminded(event_id) == [users[1]]
    assert pushes == []

    _run_at(monkeypatch, datetime(2026, 4, 25, 21, 5))
    assert reminded(event_id) == sorted(users[:2])
    assert len(pushes) == 1
    assert destinations == []


def test_preferences_api_reminder_evening_before():
    member = seed_member("evening-api@example.com")
    client = new_client()
    assert client.get("/notifications/preferences", headers=member.headers).json()["reminder_evening_before"] is False
    for value in (True, False):
        resp = client.put("/notifications/preferences", json={"reminder_evening_before": value}, headers=member.headers)
        assert resp.status_code == 200
        assert resp.json()["reminder_evening_before"] is value
        assert client.get("/notifications/preferences", headers=member.headers).json()["reminder_evening_before"] is value
    resp = client.put("/notifications/preferences", json={"reminder_evening_before": None}, headers=member.headers)
    assert resp.status_code == 422
