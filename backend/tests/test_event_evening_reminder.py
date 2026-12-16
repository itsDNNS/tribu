"""Optional evening-before calendar event reminders (18:00 local time)."""

from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest

from app.core import notification_actions, scheduler as scheduler_module
from app.core.clock import app_timezone, local_wall_to_utc_naive
from app.core.event_reminders import MUTE_OCCURRENCE, MUTE_SERIES, set_reminder_mute
from app.core.reminder_text import _KEYS, _TEXTS, event_start_text
from app.models import (
    CalendarEvent,
    EventReminderMute,
    Notification,
    NotificationPreference,
    NotificationSentLog,
    ReminderSnooze,
    UserNavOrder,
)
from tests.reminder_support import add_event, add_family, reminded, run_scheduler
from tests.support import TestSession, capture_pushes, new_client, seed_member

pytestmark = pytest.mark.usefixtures("scheduler_db", "berlin_tz")
TOMORROW = datetime(2026, 4, 26, 9, 0)
TOMORROW_ALL_DAY = datetime(2026, 4, 26, 0, 0)
BERLIN_ALL_DAY_END_UTC = datetime(2026, 4, 26, 21, 59, 59, 999999)


def _run_at(monkeypatch, wall: datetime) -> None:
    monkeypatch.setattr(scheduler_module, "utcnow", lambda: local_wall_to_utc_naive(wall))
    run_scheduler()


def _prefs(user_ids, **fields) -> None:
    with TestSession() as db:
        for uid in user_ids:
            pref = db.get(NotificationPreference, uid)
            for key, value in fields.items():
                setattr(pref, key, value)
        db.commit()


@pytest.mark.parametrize(
    "all_day, tz_name, utc, expected_expiry",
    [
        (False, "Europe/Berlin", datetime(2026, 4, 25, 15, 59), None),
        (False, "Europe/Berlin", datetime(2026, 4, 25, 16, 0), datetime(2026, 4, 26, 7, 0)),
        (False, "Europe/Berlin", datetime(2026, 4, 25, 21, 59), datetime(2026, 4, 26, 7, 0)),
        (False, "Europe/Berlin", datetime(2026, 4, 25, 22, 5), None),
        (True, "Europe/Berlin", datetime(2026, 4, 25, 15, 59), None),
        (True, "Europe/Berlin", datetime(2026, 4, 25, 16, 0), BERLIN_ALL_DAY_END_UTC),
        (True, "Europe/Berlin", datetime(2026, 4, 25, 21, 50), BERLIN_ALL_DAY_END_UTC),
        # UTC is still Apr 25 22:30, local is already Apr 26 00:30.
        (True, "Europe/Berlin", datetime(2026, 4, 25, 22, 30), None),
        # UTC is already Apr 26 00:30, local is still Apr 25 20:30.
        (True, "America/New_York", datetime(2026, 4, 26, 0, 30), datetime(2026, 4, 27, 3, 59, 59, 999999)),
    ],
)
def test_evening_window_and_timezone(destinations, monkeypatch, all_day, tz_name, utc, expected_expiry):
    monkeypatch.setenv("TZ", tz_name)
    app_timezone.cache_clear()
    family_id, users = add_family()
    _prefs([users[0]], **{"reminder_evening_all_day" if all_day else "reminder_evening_before": True})
    event_id = add_event(family_id, starts_at=TOMORROW_ALL_DAY if all_day else TOMORROW, all_day=all_day)
    monkeypatch.setattr(scheduler_module, "utcnow", lambda: utc)
    run_scheduler()
    assert reminded(event_id) == ([users[0]] if expected_expiry else [])
    assert destinations == []
    if expected_expiry:
        with TestSession() as db:
            assert db.query(Notification).one().expires_at == expected_expiry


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


@pytest.mark.parametrize(
    "all_day, pref_key, base, other_start, today_start, moved_start",
    [
        (
            False,
            "reminder_evening_before",
            TOMORROW,
            TOMORROW_ALL_DAY,
            datetime(2026, 4, 25, 22, 0),
            TOMORROW + timedelta(hours=5),
        ),
        (
            True,
            "reminder_evening_all_day",
            TOMORROW_ALL_DAY,
            TOMORROW,
            datetime(2026, 4, 25, 0, 0),
            TOMORROW_ALL_DAY,
        ),
    ],
    ids=["timed", "all_day"],
)
def test_filters_series_mutes_and_creator_only(
    destinations, monkeypatch, all_day, pref_key, base, other_start, today_start, moved_start
):
    family_id, users = add_family()
    _prefs(users, **{pref_key: True})
    primary = add_event(family_id, starts_at=base, all_day=all_day)
    skipped_other = add_event(family_id, starts_at=other_start, all_day=not all_day)
    today_event = add_event(family_id, starts_at=today_start, all_day=all_day)
    day_after = add_event(family_id, starts_at=base + timedelta(days=1), all_day=all_day)
    creator_only = add_event(
        family_id,
        starts_at=base,
        all_day=all_day,
        created_by_user_id=users[1],
        remind_only_creator=True,
    )
    series = add_event(
        family_id,
        recurrence="daily",
        starts_at=base - timedelta(days=3),
        all_day=all_day,
    )
    moved_series = add_event(
        family_id,
        recurrence="weekly",
        starts_at=base - timedelta(days=7),
        all_day=all_day,
        ical_uid="choir@example.com",
    )
    moved = add_event(
        family_id,
        ical_uid="choir@example.com",
        recurrence_id=base,
        starts_at=moved_start,
        all_day=all_day,
    )
    with TestSession() as db:
        for uid, eid, scope, occ in (
            (users[0], series, MUTE_SERIES, None),
            (users[1], series, MUTE_OCCURRENCE, base),
            (users[2], series, MUTE_OCCURRENCE, base + timedelta(days=1)),
            (users[0], moved_series, MUTE_SERIES, None),
        ):
            set_reminder_mute(db, uid, db.get(CalendarEvent, eid), scope, occ)
        db.commit()

    _run_at(monkeypatch, datetime(2026, 4, 25, 18, 10))
    assert reminded(primary) == sorted(users)
    assert reminded(skipped_other) == []
    assert reminded(today_event) == []
    assert reminded(day_after) == []
    assert reminded(moved_series) == []
    assert reminded(creator_only) == [users[1]]
    assert reminded(series) == [users[2]]
    assert reminded(moved) == sorted(users[1:])
    assert destinations == []


@pytest.mark.parametrize(
    "all_day, pref_key, start, expected_en, expected_de, expected_expiry",
    [
        (False, "reminder_evening_before", TOMORROW, "Starts Apr 26 at 09:00", "Beginnt am 26.04. um 09:00", datetime(2026, 4, 26, 7, 0)),
        (True, "reminder_evening_all_day", TOMORROW_ALL_DAY, "Apr 26 · all day", "26.04. · ganztägig", BERLIN_ALL_DAY_END_UTC),
    ],
    ids=["timed", "all_day"],
)
def test_quiet_hours_and_push_delivery(
    destinations, monkeypatch, all_day, pref_key, start, expected_en, expected_de, expected_expiry
):
    family_id, users = add_family()
    _prefs([users[0]], **{pref_key: True}, quiet_start="18:00", quiet_end="21:00", push_enabled=True)
    _prefs([users[1]], **{pref_key: True}, push_enabled=True, push_categories={"calendar_reminders": False})
    with TestSession() as db:
        db.add(UserNavOrder(user_id=users[0], nav_order=[], ui_language="de"))
        db.commit()
    event_id = add_event(family_id, title="Bins", starts_at=start, all_day=all_day)
    pushes = capture_pushes(monkeypatch)

    _run_at(monkeypatch, datetime(2026, 4, 25, 18, 30))
    assert reminded(event_id) == [users[1]]
    assert pushes == []
    with TestSession() as db:
        en_notif = db.query(Notification).filter_by(user_id=users[1]).one()
        assert (en_notif.body, en_notif.expires_at) == (expected_en, expected_expiry)

    late = datetime(2026, 4, 25, 23, 30)
    _run_at(monkeypatch, late)
    assert reminded(event_id) == sorted(users[:2])
    assert len(pushes) == 1
    assert (pushes[0]["body"], pushes[0]["expires_at"]) == (expected_de, expected_expiry)
    assert destinations == []

    if all_day:
        token = pushes[0]["action_token"]
        day_end_sec = expected_expiry.replace(microsecond=0)
        monkeypatch.setattr(notification_actions, "utcnow", lambda: local_wall_to_utc_naive(late))
        with TestSession() as db:
            notification_actions.apply_action(db, token, "snooze")
            snooze = db.query(ReminderSnooze).one()
            assert (snooze.expires_at, snooze.occurrence_start) == (day_end_sec, TOMORROW_ALL_DAY)

        # Snooze delivers across midnight with date-stable text and keeps end-of-day expiry.
        _run_at(monkeypatch, datetime(2026, 4, 26, 0, 35))
        with TestSession() as db:
            de_notifs = db.query(Notification).filter_by(user_id=users[0]).order_by(Notification.id).all()
            assert [(n.body, n.expires_at) for n in de_notifs] == [(expected_de, expected_expiry), (expected_de, day_end_sec)]
            # Single event turned into a series after push: mute token targets only the reminded day.
            db.get(CalendarEvent, event_id).recurrence = "weekly"
            db.commit()
            assert notification_actions.apply_action(db, token, "mute")["reminder_muted"] == "occurrence"
            assert {(m.user_id, m.event_id, m.occurrence_start) for m in db.query(EventReminderMute)} == {
                (users[0], event_id, TOMORROW_ALL_DAY)
            }

        for lang, texts in _TEXTS.items():
            assert len(texts) == len(_KEYS), lang
            rendered = event_start_text(lang, TOMORROW_ALL_DAY, date(2026, 4, 25), all_day=True)
            assert "{" not in rendered and "26" in rendered, lang


def test_all_day_sources_multiday_independence_and_no_normal_near_midnight(destinations, monkeypatch):
    family_id, users = add_family()
    _prefs([users[0]], reminder_evening_all_day=True)
    _prefs([users[1]], reminder_evening_before=True)
    _prefs([users[2]], reminder_evening_all_day=True, reminders_enabled=False)
    by_source = [
        add_event(
            family_id,
            starts_at=TOMORROW_ALL_DAY,
            ends_at=TOMORROW_ALL_DAY + timedelta(days=3) if source == "local" else None,
            all_day=True,
            source_type=source,
        )
        for source in ("local", "import", "subscription")
    ]
    ongoing = add_event(
        family_id,
        starts_at=TOMORROW_ALL_DAY - timedelta(days=1),
        ends_at=TOMORROW_ALL_DAY + timedelta(days=2),
        all_day=True,
    )
    timed = add_event(family_id, starts_at=TOMORROW)

    # First evening before start day: repeat run and near-midnight check must not duplicate.
    for wall in (
        datetime(2026, 4, 25, 18, 5),
        datetime(2026, 4, 25, 20, 0),
        datetime(2026, 4, 25, 23, 50),
    ):
        _run_at(monkeypatch, wall)

    assert all(reminded(eid) == [users[0]] for eid in by_source)
    assert reminded(ongoing) == []
    assert reminded(timed) == [users[1]]
    assert destinations == []

    # Evening before day 2 of the multi-day local event must not send a second reminder.
    _run_at(monkeypatch, datetime(2026, 4, 26, 18, 5))
    assert reminded(by_source[0]) == [users[0]]
    with TestSession() as db:
        keys = [
            key
            for (key,) in db.query(NotificationSentLog.trigger_key).filter_by(
                user_id=users[0],
                source_type="event",
            )
        ]
    assert len(keys) == 3 and all(key.endswith(":evening") for key in keys)


@pytest.mark.parametrize(
    "field, other",
    [
        ("reminder_evening_before", "reminder_evening_all_day"),
        ("reminder_evening_all_day", "reminder_evening_before"),
    ],
)
def test_preferences_api_evening_options(field, other):
    member = seed_member(f"{field}-api@example.com")
    client = new_client()
    initial = client.get("/notifications/preferences", headers=member.headers).json()
    assert initial[field] is False and initial[other] is False
    for value in (True, False):
        resp = client.put("/notifications/preferences", json={field: value}, headers=member.headers)
        assert resp.status_code == 200
        assert resp.json()[field] is value and resp.json()[other] is False
        fetched = client.get("/notifications/preferences", headers=member.headers).json()
        assert fetched[field] is value and fetched[other] is False
    resp = client.put("/notifications/preferences", json={field: None}, headers=member.headers)
    assert resp.status_code == 422
