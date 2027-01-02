"""Changed occurrences of recurring events (RFC 5545 RECURRENCE-ID).

Calendar feeds such as Google's describe a changed occurrence as a second
VEVENT with the series UID and a RECURRENCE-ID naming the occurrence it
replaces. Tribu stores it as its own row next to the series, shows it in
place of the regular occurrence, and keeps it in sync with the feed
(issue #510).
"""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from icalendar import Calendar
from sqlalchemy.exc import IntegrityError

from app.core.ics_utils import events_to_ics, ics_to_event_dicts
from app.main import app
from app.models import CalendarEvent, CalendarSubscription, Notification
from tests.calendar_feed_support import patch_ics_fetch, seed_calendar_admin
from tests.support import TestSession, auth, seed_member


pytestmark = pytest.mark.usefixtures("app_db")

FEED_URL = "https://feed.example.com/pack.ics"
SERIES_UID = "pack@google.com"

client = TestClient(app)


@pytest.fixture
def app_tz(monkeypatch):
    """Switch Tribu's time zone; app_timezone() caches the TZ lookup."""
    from app.core.clock import app_timezone

    def _set(name: str) -> None:
        monkeypatch.setenv("TZ", name)
        app_timezone.cache_clear()

    yield _set
    app_timezone.cache_clear()


def _calendar(*vevents: str) -> str:
    return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n" + "".join(vevents) + "END:VCALENDAR\r\n"


def _vevent(*lines: str) -> str:
    return "BEGIN:VEVENT\r\n" + "".join(f"{line}\r\n" for line in lines) + "END:VEVENT\r\n"


SERIES = _vevent(
    f"UID:{SERIES_UID}",
    "SEQUENCE:1",
    "SUMMARY:Pack Meeting",
    "DTSTART:20261008T184500",
    "DTEND:20261008T200000",
    "RRULE:FREQ=WEEKLY;UNTIL=20261231T000000",
)
BOWLING = _vevent(
    f"UID:{SERIES_UID}",
    "RECURRENCE-ID:20261015T184500",
    "SEQUENCE:2",
    "SUMMARY:Bowling Outing",
    "DTSTART:20261016T180000",
    "DTEND:20261016T200000",
)
DINNER = _vevent(
    f"UID:{SERIES_UID}",
    "RECURRENCE-ID:20261022T184500",
    "SEQUENCE:3",
    "SUMMARY:Dinner",
    "DTSTART:20261022T183000",
    "DTEND:20261022T200000",
)


def _patch_fetch(monkeypatch, ics_text: str):
    patch_ics_fetch(monkeypatch, lambda url, **kw: ics_text)


def _subscribe(client: TestClient, token: str, family_id: int) -> dict:
    resp = client.post(
        "/calendar/subscriptions",
        json={"family_id": family_id, "source_url": FEED_URL, "source_name": "Pack"},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _titles_between(client: TestClient, token: str, family_id: int, start: str, end: str) -> list[tuple[str, str]]:
    resp = client.get(
        "/calendar/events",
        params={"family_id": family_id, "range_start": start, "range_end": end, "limit": 200},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    return [(item["starts_at"][:10], item["title"]) for item in resp.json()["items"]]


def _rows() -> list[CalendarEvent]:
    db = TestSession()
    try:
        return db.query(CalendarEvent).order_by(CalendarEvent.id).all()
    finally:
        db.close()


class TestParser:
    def test_changed_occurrence_carries_recurrence_id(self):
        valid, errors = ics_to_event_dicts(_calendar(SERIES, BOWLING), 1, 1)

        assert errors == []
        series, bowling = valid
        assert series["recurrence_id"] is None
        assert series["recurrence"] == "weekly"
        assert bowling["ical_uid"] == SERIES_UID
        assert bowling["recurrence_id"] == datetime(2026, 10, 15, 18, 45)
        assert bowling["recurrence"] is None

    def test_changed_occurrence_ignores_its_own_rrule(self):
        occurrence = BOWLING.replace("SEQUENCE:2\r\n", "SEQUENCE:2\r\nRRULE:FREQ=DAILY\r\n")
        valid, _ = ics_to_event_dicts(_calendar(SERIES, occurrence), 1, 1)

        assert valid[1]["recurrence"] is None

    def test_cancelled_occurrence_is_excluded_from_its_series(self):
        cancelled = _vevent(
            f"UID:{SERIES_UID}",
            "RECURRENCE-ID:20261029T184500",
            "STATUS:CANCELLED",
            "DTSTART:20261029T184500",
        )
        valid, errors = ics_to_event_dicts(_calendar(cancelled, SERIES), 1, 1)

        assert errors == []
        assert len(valid) == 1
        assert valid[0]["excluded_dates"] == ["2026-10-29"]

    def test_repeated_vevent_keeps_highest_sequence(self):
        newer = BOWLING.replace("SEQUENCE:2", "SEQUENCE:5").replace("Bowling Outing", "Bowling (moved)")
        valid, _ = ics_to_event_dicts(_calendar(SERIES, newer, BOWLING), 1, 1)

        assert [d["title"] for d in valid] == ["Pack Meeting", "Bowling (moved)"]

    def test_export_writes_recurrence_id(self):
        valid, _ = ics_to_event_dicts(_calendar(SERIES, BOWLING), 1, 1)
        rows = [CalendarEvent(id=index + 1, **d) for index, d in enumerate(valid)]

        ics = events_to_ics(rows)

        assert ics.count(f"UID:{SERIES_UID}") == 2
        changed = next(component for component in Calendar.from_ical(ics).walk("VEVENT") if component.get("RECURRENCE-ID"))
        assert changed["RECURRENCE-ID"].dt.strftime("%Y%m%dT%H%M%S") == "20261015T184500"


class TestSubscriptionImport:
    def test_feed_with_changed_occurrences_imports_all_of_them(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING, DINNER))

        subscription = _subscribe(client, token, family_id)

        assert subscription["last_sync_status"] == "success"
        assert subscription["last_created"] == 3
        rows = _rows()
        assert [(r.title, r.recurrence_id) for r in rows] == [
            ("Pack Meeting", None),
            ("Bowling Outing", datetime(2026, 10, 15, 18, 45)),
            ("Dinner", datetime(2026, 10, 22, 18, 45)),
        ]
        assert all(r.subscription_id == subscription["id"] for r in rows)

    def test_changed_occurrence_replaces_the_regular_one(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING, DINNER))
        _subscribe(client, token, family_id)

        titles = _titles_between(client, token, family_id, "2026-10-05T00:00:00", "2026-10-31T00:00:00")

        assert titles == [
            ("2026-10-08", "Pack Meeting"),
            ("2026-10-16", "Bowling Outing"),
            ("2026-10-22", "Dinner"),
            ("2026-10-29", "Pack Meeting"),
        ]

    def test_moved_occurrence_is_hidden_even_outside_the_range_it_moved_to(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        far_away = BOWLING.replace("DTSTART:20261016T180000", "DTSTART:20261120T180000").replace(
            "DTEND:20261016T200000", "DTEND:20261120T200000"
        )
        _patch_fetch(monkeypatch, _calendar(SERIES, far_away))
        _subscribe(client, token, family_id)

        titles = _titles_between(client, token, family_id, "2026-10-12T00:00:00", "2026-10-19T00:00:00")

        assert titles == []

    def test_refresh_removes_occurrences_the_feed_no_longer_changes(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING, DINNER))
        subscription = _subscribe(client, token, family_id)

        _patch_fetch(monkeypatch, _calendar(SERIES, DINNER.replace("Dinner", "Dinner out")))
        resp = client.post(f"/calendar/subscriptions/{subscription['id']}/refresh", headers=auth(token))

        assert resp.status_code == 200, resp.text
        assert resp.json()["last_sync_status"] == "success"
        assert [r.title for r in _rows()] == ["Pack Meeting", "Dinner out"]
        titles = _titles_between(client, token, family_id, "2026-10-12T00:00:00", "2026-10-19T00:00:00")
        assert titles == [("2026-10-15", "Pack Meeting")]

    def test_changed_occurrence_does_not_attach_to_another_sources_series(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        db = TestSession()
        db.add(CalendarEvent(
            family_id=family_id,
            title="Local series",
            starts_at=datetime(2026, 10, 8, 18, 45),
            recurrence="weekly",
            ical_uid=SERIES_UID,
            source_type="local",
        ))
        db.commit()
        db.close()
        _patch_fetch(monkeypatch, _calendar(BOWLING))

        subscription = _subscribe(client, token, family_id)

        assert subscription["last_skipped"] == 1
        assert [r.title for r in _rows()] == ["Local series"]
        titles = _titles_between(client, token, family_id, "2026-10-12T00:00:00", "2026-10-19T00:00:00")
        assert titles == [("2026-10-15", "Local series")]

    def test_manual_import_stores_changed_occurrences(self):
        token, family_id = seed_calendar_admin()

        resp = client.post(
            "/calendar/events/import-ics",
            json={"family_id": family_id, "ics_text": _calendar(SERIES, BOWLING)},
            headers=auth(token),
        )
        before = {row.recurrence_id: row.id for row in _rows()}
        again = client.post(
            "/calendar/events/import-ics",
            json={"family_id": family_id, "ics_text": _calendar(SERIES, BOWLING.replace("Bowling Outing", "Bowling updated"))},
            headers=auth(token),
        )

        assert resp.json()["created"] == 2
        assert again.json()["updated"] == 2
        rows = _rows()
        assert len(rows) == 2
        assert {row.recurrence_id: row.id for row in rows} == before
        assert {row.recurrence_id: row.title for row in rows} == {
            None: "Pack Meeting", datetime(2026, 10, 15, 18, 45): "Bowling updated",
        }

    def test_preview_counts_changed_occurrences_as_updates_after_import(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING))
        _subscribe(client, token, family_id)

        resp = client.post(
            "/calendar/events/subscribe-ics/preview",
            json={"family_id": family_id, "source_url": FEED_URL},
            headers=auth(token),
        )

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert (body["would_create"], body["would_update"], body["would_skip"]) == (0, 2, 0)

    def test_storage_failure_is_recorded_instead_of_a_500(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES))
        from app.modules import calendar_router as router_mod

        def _fail(*args, **kwargs):
            raise IntegrityError("INSERT", {}, Exception("duplicate key"))

        monkeypatch.setattr(router_mod, "_apply_ics_events", _fail)

        subscription = _subscribe(client, token, family_id)

        assert subscription["last_sync_status"] == "failed"
        assert subscription["last_sync_error"] == "Could not store the feed's events"
        assert subscription["sync_history"][0]["status"] == "failed"
        assert _rows() == []
        db = TestSession()
        assert db.query(CalendarSubscription).count() == 1
        db.close()

    def test_new_changed_occurrence_inherits_series_assignment_while_existing_keeps_own(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(SERIES))
        subscription = _subscribe(client, token, family_id)
        [series] = _rows()
        owner_id = series.created_by_user_id

        assert client.patch(f"/calendar/events/{series.id}", json={"assigned_to": [owner_id]}, headers=auth(token)).status_code == 200
        ranged = client.get(
            "/calendar/events",
            params={"family_id": family_id, "range_start": "2026-10-05T00:00:00", "range_end": "2026-10-31T00:00:00"},
            headers=auth(token),
        ).json()["items"]
        assert len(ranged) >= 3 and all(item["assigned_to"] == [owner_id] for item in ranged)

        # A newly imported exception inherits the series' assignment.
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING))
        assert client.post(f"/calendar/subscriptions/{subscription['id']}/refresh", headers=auth(token)).status_code == 200
        bowling = next(r for r in _rows() if r.recurrence_id is not None)
        assert bowling.assigned_to == [owner_id]

        # Reassigning the series updates regular occurrences; existing exception keeps its own (as in local series).
        assert client.patch(f"/calendar/events/{bowling.id}", json={"assigned_to": []}, headers=auth(token)).status_code == 200
        assert client.patch(f"/calendar/events/{series.id}", json={"assigned_to": "all"}, headers=auth(token)).status_code == 200
        _patch_fetch(monkeypatch, _calendar(SERIES, BOWLING.replace("Bowling Outing", "Bowling (hall 2)"), DINNER))
        assert client.post(f"/calendar/subscriptions/{subscription['id']}/refresh", headers=auth(token)).status_code == 200
        assert {r.title: r.assigned_to for r in _rows()} == {"Pack Meeting": "all", "Bowling (hall 2)": [], "Dinner": "all"}


class TestDeleting:
    def _import(self, client: TestClient, token: str, family_id: int):
        resp = client.post(
            "/calendar/events/import-ics",
            json={"family_id": family_id, "ics_text": _calendar(SERIES, BOWLING)},
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text

    def test_deleting_a_changed_occurrence_cancels_it(self):
        token, family_id = seed_calendar_admin()
        self._import(client, token, family_id)
        bowling = next(r for r in _rows() if r.recurrence_id is not None)

        resp = client.delete(f"/calendar/events/{bowling.id}", headers=auth(token))

        assert resp.status_code == 200, resp.text
        rows = _rows()
        assert [r.title for r in rows] == ["Pack Meeting"]
        assert rows[0].excluded_dates == ["2026-10-15"]
        assert _titles_between(client, token, family_id, "2026-10-12T00:00:00", "2026-10-19T00:00:00") == []

    def test_deleting_the_series_deletes_its_changed_occurrences(self):
        token, family_id = seed_calendar_admin()
        self._import(client, token, family_id)
        series = next(r for r in _rows() if r.recurrence_id is None)

        resp = client.delete(f"/calendar/events/{series.id}", headers=auth(token))

        assert resp.status_code == 200, resp.text
        assert _rows() == []


class TestUniqueness:
    def test_series_uid_stays_unique_per_family(self):
        _, family_id = seed_calendar_admin()
        db = TestSession()
        try:
            for title in ("One", "Two"):
                db.add(CalendarEvent(family_id=family_id, title=title, starts_at=datetime(2026, 1, 1), ical_uid="same@example.com"))
            with pytest.raises(IntegrityError):
                db.commit()
        finally:
            db.close()

    def test_changed_occurrence_is_unique_per_recurrence_id(self):
        _, family_id = seed_calendar_admin()
        db = TestSession()
        try:
            for title in ("One", "Two"):
                db.add(CalendarEvent(
                    family_id=family_id,
                    title=title,
                    starts_at=datetime(2026, 1, 1),
                    ical_uid="same@example.com",
                    recurrence_id=datetime(2026, 1, 1),
                ))
            with pytest.raises(IntegrityError):
                db.commit()
        finally:
            db.close()


def _monthly(rule: str, dtstart: str = "DTSTART:20261008T184500") -> tuple[list[dict], list[dict]]:
    return ics_to_event_dicts(
        _calendar(_vevent("UID:m@example.com", "SUMMARY:Monthly", dtstart, f"RRULE:{rule}")), 1, 1
    )


class TestMonthlyByWeekdayImport:
    @pytest.mark.parametrize(
        ("rule", "dtstart", "expected"),
        [
            ("FREQ=MONTHLY;BYDAY=2TH", "DTSTART:20261008T184500", "monthly_weekday"),
            ("FREQ=MONTHLY;BYDAY=+2TH", "DTSTART:20261008T184500", "monthly_weekday"),
            ("FREQ=MONTHLY;BYDAY=TH;BYSETPOS=2", "DTSTART:20261008T184500", "monthly_weekday"),
            ("FREQ=MONTHLY;BYDAY=5TH", "DTSTART:20261029T184500", "monthly_weekday"),
            ("FREQ=MONTHLY;BYDAY=-1TH", "DTSTART:20261029T184500", "monthly_last_weekday"),
            ("FREQ=MONTHLY;BYDAY=-1FR", "DTSTART;VALUE=DATE:20261030", "monthly_last_weekday"),
            ("FREQ=MONTHLY;BYMONTHDAY=8", "DTSTART:20261008T184500", "monthly"),
            ("FREQ=MONTHLY", "DTSTART:20261008T184500", "monthly"),
        ],
    )
    def test_supported_rules(self, rule, dtstart, expected):
        valid, errors = _monthly(rule, dtstart)

        assert errors == []
        assert valid[0]["recurrence"] == expected

    @pytest.mark.parametrize(
        ("rule", "dtstart"),
        [
            ("FREQ=MONTHLY;BYDAY=2TH", "DTSTART:20261015T184500"),  # DTSTART is the 3rd Thursday
            ("FREQ=MONTHLY;BYDAY=2FR", "DTSTART:20261008T184500"),  # DTSTART is a Thursday
            ("FREQ=MONTHLY;BYDAY=-1TH", "DTSTART:20261022T184500"),  # not the last Thursday
            ("FREQ=MONTHLY;BYDAY=TH", "DTSTART:20261008T184500"),  # every Thursday
            ("FREQ=MONTHLY;BYDAY=2TH,4TH", "DTSTART:20261008T184500"),
            ("FREQ=MONTHLY;BYMONTHDAY=9", "DTSTART:20261008T184500"),
            ("FREQ=MONTHLY;BYMONTH=10;BYDAY=2TH", "DTSTART:20261008T184500"),
        ],
    )
    def test_unsupported_rules_import_a_single_event_with_an_error(self, rule, dtstart):
        valid, errors = _monthly(rule, dtstart)

        assert valid[0]["recurrence"] is None
        assert len(errors) == 1
        assert errors[0]["error"].startswith("Unsupported RRULE FREQ=MONTHLY")
        assert errors[0]["error"].endswith("imported without recurrence")

    def test_weekday_rule_that_would_move_to_another_day_is_not_imported_as_series(self, app_tz):
        app_tz("Europe/Berlin")

        valid, errors = _monthly("FREQ=MONTHLY;BYDAY=2TH", "DTSTART;TZID=America/Chicago:20261008T184500")

        # 18:45 in Chicago is 01:45 on Friday in Berlin; the 2nd Thursday rule cannot follow.
        assert valid[0]["starts_at"] == datetime(2026, 10, 9, 1, 45)
        assert valid[0]["recurrence"] is None
        assert len(errors) == 1

    @pytest.mark.parametrize(
        ("recurrence", "starts_at", "rrule"),
        [
            ("monthly_weekday", datetime(2026, 10, 8, 18, 45), "RRULE:FREQ=MONTHLY;BYDAY=2TH"),
            ("monthly_last_weekday", datetime(2026, 10, 30, 9, 0), "RRULE:FREQ=MONTHLY;BYDAY=-1FR"),
        ],
    )
    def test_export_round_trips(self, recurrence, starts_at, rrule):
        event = CalendarEvent(id=1, family_id=1, title="Monthly", starts_at=starts_at, all_day=False, recurrence=recurrence)

        ics = events_to_ics([event])
        valid, errors = ics_to_event_dicts(ics, 1, 1)

        assert rrule in ics
        assert errors == []
        assert valid[0]["recurrence"] == recurrence

    def test_issue_510_feed_shows_every_second_thursday_with_its_changes(self, monkeypatch, app_tz):
        app_tz("America/Chicago")
        token, family_id = seed_calendar_admin()
        _patch_fetch(monkeypatch, _calendar(
            _vevent(
                "DTSTART;TZID=America/Chicago:20261008T184500",
                "DTEND;TZID=America/Chicago:20261008T200000",
                "RRULE:FREQ=MONTHLY;UNTIL=20270613T045959Z;BYDAY=2TH",
                f"UID:{SERIES_UID}",
                "SEQUENCE:1",
                "STATUS:CONFIRMED",
                "SUMMARY:Pack Meeting",
            ),
            _vevent(
                "DTSTART;TZID=America/Chicago:20261208T180000",
                "DTEND;TZID=America/Chicago:20261208T200000",
                f"UID:{SERIES_UID}",
                "RECURRENCE-ID;TZID=America/Chicago:20261210T184500",
                "SEQUENCE:2",
                "STATUS:CONFIRMED",
                "SUMMARY:Bowling Outing",
            ),
            _vevent(
                "DTSTART;TZID=America/Chicago:20270225T183000",
                "DTEND;TZID=America/Chicago:20270225T200000",
                f"UID:{SERIES_UID}",
                "RECURRENCE-ID;TZID=America/Chicago:20270211T184500",
                "SEQUENCE:3",
                "STATUS:CONFIRMED",
                "SUMMARY:Dinner",
            ),
        ))

        subscription = _subscribe(client, token, family_id)

        assert subscription["last_sync_status"] == "success", subscription["last_sync_error"]
        assert _titles_between(client, token, family_id, "2026-10-01T00:00:00", "2027-08-01T00:00:00") == [
            ("2026-10-08", "Pack Meeting"),
            ("2026-11-12", "Pack Meeting"),
            ("2026-12-08", "Bowling Outing"),
            ("2027-01-14", "Pack Meeting"),
            ("2027-02-25", "Dinner"),
            ("2027-03-11", "Pack Meeting"),
            ("2027-04-08", "Pack Meeting"),
            ("2027-05-13", "Pack Meeting"),
            ("2027-06-10", "Pack Meeting"),
        ]

    @pytest.mark.parametrize("recurrence", ["monthly_weekday", "monthly_last_weekday"])
    def test_events_can_be_created_with_weekday_rules(self, recurrence):
        token, family_id = seed_calendar_admin()

        resp = client.post(
            "/calendar/events",
            json={"family_id": family_id, "title": "Club", "starts_at": "2026-10-29T18:00:00", "recurrence": recurrence},
            headers=auth(token),
        )

        assert resp.status_code == 200, resp.text
        assert resp.json()["recurrence"] == recurrence


def _rule(rule: str, dtstart: str) -> tuple[list[dict], list[dict]]:
    return ics_to_event_dicts(_calendar(_vevent("UID:r@example.com", "SUMMARY:Rule", dtstart, f"RRULE:{rule}")), 1, 1)


class TestWeeklyAndYearlyImport:
    @pytest.mark.parametrize(
        ("rule", "dtstart", "recurrence", "weekdays"),
        [
            ("FREQ=WEEKLY;BYDAY=MO,WE,FR", "DTSTART:20261005T070000", "weekly", [0, 2, 4]),
            ("FREQ=WEEKLY;WKST=SU;BYDAY=MO,TU,WE,TH,FR", "DTSTART:20261005T070000", "weekly", [0, 1, 2, 3, 4]),
            ("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", "DTSTART:20261005T070000", "weekly", [0, 1, 2, 3, 4]),
            ("FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=TU,TH", "DTSTART:20261006T070000", "biweekly", [1, 3]),
            ("FREQ=WEEKLY;BYDAY=MO", "DTSTART:20261005T070000", "weekly", None),
            ("FREQ=WEEKLY", "DTSTART:20261005T070000", "weekly", None),
            ("FREQ=DAILY", "DTSTART:20261005T070000", "daily", None),
            ("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "DTSTART:20261126T150000", "yearly_weekday", None),
            ("FREQ=YEARLY;BYMONTH=5;BYDAY=-1MO", "DTSTART;VALUE=DATE:20260525", "yearly_last_weekday", None),
            ("FREQ=YEARLY;BYMONTH=11;BYDAY=TH;BYSETPOS=4", "DTSTART:20261126T150000", "yearly_weekday", None),
            ("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=26", "DTSTART:20261126T150000", "yearly", None),
            ("FREQ=YEARLY", "DTSTART:20261126T150000", "yearly", None),
        ],
    )
    def test_supported_rules(self, rule, dtstart, recurrence, weekdays):
        valid, errors = _rule(rule, dtstart)

        assert errors == []
        assert (valid[0]["recurrence"], valid[0]["recurrence_weekdays"]) == (recurrence, weekdays)

    @pytest.mark.parametrize(
        ("rule", "dtstart"),
        [
            ("FREQ=WEEKLY;INTERVAL=3", "DTSTART:20261005T070000"),
            ("FREQ=DAILY;INTERVAL=2", "DTSTART:20261005T070000"),
            ("FREQ=WEEKLY;BYDAY=1MO", "DTSTART:20261005T070000"),
            ("FREQ=WEEKLY;BYMONTH=10;BYDAY=MO", "DTSTART:20261005T070000"),
            ("FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=SU,MO", "DTSTART:20261005T070000"),
            ("FREQ=YEARLY;BYDAY=20MO", "DTSTART:20260518T070000"),
            ("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "DTSTART:20261119T150000"),  # the 3rd Thursday
            ("FREQ=YEARLY;BYMONTH=10;BYDAY=4TH", "DTSTART:20261126T150000"),  # another month
            ("FREQ=YEARLY;BYMONTHDAY=26", "DTSTART:20261126T150000"),  # the 26th of every month
            ("FREQ=YEARLY;INTERVAL=2", "DTSTART:20261126T150000"),
        ],
    )
    def test_unsupported_rules(self, rule, dtstart):
        valid, errors = _rule(rule, dtstart)

        assert valid[0]["recurrence"] is None
        assert len(errors) == 1
        # icalendar may reorder the rule parts.
        message = errors[0]["error"]
        assert message.startswith("Unsupported RRULE ") and message.endswith(", imported without recurrence")
        assert sorted(message[len("Unsupported RRULE "):-len(", imported without recurrence")].split(";")) == sorted(rule.split(";"))

    def test_weekdays_follow_a_start_that_moves_to_another_day(self, app_tz):
        app_tz("Europe/Berlin")

        valid, errors = _rule("FREQ=WEEKLY;BYDAY=MO,WE", "DTSTART;TZID=America/Chicago:20261005T184500")

        # 18:45 on Monday in Chicago is 01:45 on Tuesday in Berlin.
        assert errors == []
        assert valid[0]["starts_at"] == datetime(2026, 10, 6, 1, 45)
        assert valid[0]["recurrence_weekdays"] == [1, 3]

    @pytest.mark.parametrize(
        ("recurrence", "weekdays", "starts_at", "rrule"),
        [
            ("weekly", [0, 2, 4], datetime(2026, 10, 5, 7, 0), "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR"),
            ("biweekly", [1, 3], datetime(2026, 10, 6, 7, 0), "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH"),
            ("yearly_weekday", None, datetime(2026, 11, 26, 15, 0), "RRULE:FREQ=YEARLY;BYDAY=4TH;BYMONTH=11"),
            ("yearly_last_weekday", None, datetime(2026, 5, 25, 9, 0), "RRULE:FREQ=YEARLY;BYDAY=-1MO;BYMONTH=5"),
        ],
    )
    def test_export_round_trips(self, recurrence, weekdays, starts_at, rrule):
        event = CalendarEvent(
            id=1, family_id=1, title="Rule", starts_at=starts_at, all_day=False,
            recurrence=recurrence, recurrence_weekdays=weekdays,
        )

        ics = events_to_ics([event])
        valid, errors = ics_to_event_dicts(ics, 1, 1)

        assert rrule in ics
        assert errors == []
        assert (valid[0]["recurrence"], valid[0]["recurrence_weekdays"]) == (recurrence, weekdays)

    def test_api_stores_and_normalizes_weekdays(self):
        token, family_id = seed_calendar_admin()

        created = client.post(
            "/calendar/events",
            json={
                "family_id": family_id, "title": "Training", "starts_at": "2026-10-05T18:00:00",
                "recurrence": "weekly", "recurrence_weekdays": [3, 0, 3],
            },
            headers=auth(token),
        )
        assert created.status_code == 200, created.text
        assert created.json()["recurrence_weekdays"] == [0, 3]
        event_id = created.json()["id"]

        listed = _titles_between(client, token, family_id, "2026-10-05T00:00:00", "2026-10-12T00:00:00")
        assert listed == [("2026-10-05", "Training"), ("2026-10-08", "Training")]

        monthly = client.patch(f"/calendar/events/{event_id}", json={"recurrence": "monthly"}, headers=auth(token))
        assert monthly.json()["recurrence_weekdays"] is None

        invalid = client.post(
            "/calendar/events",
            json={"family_id": family_id, "title": "X", "starts_at": "2026-10-05T18:00:00", "recurrence": "weekly", "recurrence_weekdays": [7]},
            headers=auth(token),
        )
        assert invalid.status_code == 422

    @pytest.mark.parametrize("recurrence", ["yearly_weekday", "yearly_last_weekday"])
    def test_events_can_be_created_with_yearly_weekday_rules(self, recurrence):
        token, family_id = seed_calendar_admin()

        resp = client.post(
            "/calendar/events",
            json={"family_id": family_id, "title": "Holiday", "starts_at": "2026-11-26T00:00:00", "all_day": True, "recurrence": recurrence},
            headers=auth(token),
        )

        assert resp.status_code == 200, resp.text
        assert resp.json()["recurrence"] == recurrence


CHOIR_UID = "choir@example.com"
CHOIR = _vevent(
    f"UID:{CHOIR_UID}",
    "SUMMARY:Choir",
    "DTSTART:20261005T180000",
    "DTEND:20261005T193000",
    "RRULE:FREQ=WEEKLY;UNTIL=20261231T000000",
    "EXDATE:20261214T180000",
)
CHOIR_FROM_NOW_ON = _vevent(
    f"UID:{CHOIR_UID}",
    "RECURRENCE-ID;RANGE=THISANDFUTURE:20261026T180000",
    "SUMMARY:Choir (Tuesdays)",
    "DTSTART:20261027T190000",
    "DTEND:20261027T203000",
)


class TestThisAndFuture:
    def test_parser_continues_the_series_rule(self):
        valid, errors = ics_to_event_dicts(_calendar(CHOIR, CHOIR_FROM_NOW_ON), 1, 1)

        assert errors == []
        split = valid[1]
        assert split["recurrence_id"] == datetime(2026, 10, 26, 18, 0)
        assert split["recurrence"] == "weekly"
        assert split["recurrence_end"] == datetime(2026, 12, 31)
        assert split["excluded_dates"] == ["2026-12-14"]

    def test_weekdays_shift_with_the_start(self):
        series = CHOIR.replace("RRULE:FREQ=WEEKLY;", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;")
        valid, _ = ics_to_event_dicts(_calendar(series, CHOIR_FROM_NOW_ON), 1, 1)

        assert valid[0]["recurrence_weekdays"] == [0, 2]
        assert valid[1]["recurrence_weekdays"] == [1, 3]

    def test_cancelling_this_and_future_ends_the_series(self):
        cancelled = _vevent(
            f"UID:{CHOIR_UID}",
            "RECURRENCE-ID;RANGE=THISANDFUTURE:20261102T180000",
            "STATUS:CANCELLED",
            "DTSTART:20261102T180000",
        )
        valid, errors = ics_to_event_dicts(_calendar(CHOIR, cancelled), 1, 1)

        assert errors == []
        assert len(valid) == 1
        assert valid[0]["recurrence_end"] == datetime(2026, 11, 2, 17, 59, 59)

    def test_feed_shows_the_changed_series_from_the_change_on(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        moved = _vevent(
            f"UID:{CHOIR_UID}",
            "RECURRENCE-ID:20261110T190000",
            "SUMMARY:Choir (moved)",
            "DTSTART:20261111T190000",
        )
        _patch_fetch(monkeypatch, _calendar(CHOIR, CHOIR_FROM_NOW_ON, moved))

        subscription = _subscribe(client, token, family_id)

        assert subscription["last_sync_status"] == "success", subscription["last_sync_error"]
        assert _titles_between(client, token, family_id, "2026-10-01T00:00:00", "2026-11-18T00:00:00") == [
            ("2026-10-05", "Choir"),
            ("2026-10-12", "Choir"),
            ("2026-10-19", "Choir"),
            ("2026-10-27", "Choir (Tuesdays)"),
            ("2026-11-03", "Choir (Tuesdays)"),
            ("2026-11-11", "Choir (moved)"),
            ("2026-11-17", "Choir (Tuesdays)"),
        ]

    def test_export_writes_range_and_no_rrule_for_the_change(self):
        valid, _ = ics_to_event_dicts(_calendar(CHOIR, CHOIR_FROM_NOW_ON), 1, 1)
        rows = [CalendarEvent(id=index + 1, **d) for index, d in enumerate(valid)]

        ics = events_to_ics(rows)

        changed = next(component for component in Calendar.from_ical(ics).walk("VEVENT") if component.get("RECURRENCE-ID"))
        assert changed["RECURRENCE-ID"].dt.strftime("%Y%m%dT%H%M%S") == "20261026T180000"
        assert changed["RECURRENCE-ID"].params["RANGE"] == "THISANDFUTURE"
        assert ics.count("RRULE:") == 1
        assert ics.count("EXDATE") == 1

    def test_deleting_the_changed_series_ends_the_series_before_it(self):
        token, family_id = seed_calendar_admin()
        resp = client.post(
            "/calendar/events/import-ics",
            json={"family_id": family_id, "ics_text": _calendar(CHOIR, CHOIR_FROM_NOW_ON)},
            headers=auth(token),
        )
        assert resp.json()["created"] == 2
        split = next(r for r in _rows() if r.recurrence_id is not None)

        deleted = client.delete(f"/calendar/events/{split.id}", headers=auth(token))

        assert deleted.status_code == 200, deleted.text
        rows = _rows()
        assert [(r.title, r.recurrence_end) for r in rows] == [("Choir", datetime(2026, 10, 26, 17, 59, 59))]
        assert _titles_between(client, token, family_id, "2026-10-20T00:00:00", "2026-11-18T00:00:00") == []


class TestLocalSingleOccurrenceEdit:
    OCC = "2026-05-12T18:00:00"

    def _create_series(self, headers: dict, family_id: int, **overrides) -> int:
        resp = client.post(
            "/calendar/events",
            headers=headers,
            json={
                "family_id": family_id,
                "title": "Handball",
                "location": "Hall 1",
                "description": "Indoor shoes",
                "starts_at": "2026-05-05T18:00:00",
                "ends_at": "2026-05-05T19:30:00",
                "recurrence": "weekly",
                "recurrence_end": "2026-06-30T00:00:00",
                **overrides,
            },
        )
        assert resp.status_code == 200, resp.text
        return resp.json()["id"]

    def _patch(self, event_id: int, headers: dict, **payload):
        return client.patch(f"/calendar/events/{event_id}", headers=headers, json=payload)

    def test_moves_occurrence_re_edits_exports_ics_and_handles_uid_collision(self):
        token, family_id = seed_calendar_admin()
        headers = auth(token)
        sid = self._create_series(headers, family_id)

        moved = self._patch(
            sid,
            headers,
            occurrence_start=self.OCC,
            title="Handball (Away)",
            location="Hall 2",
            description="Meet early",
            starts_at="2026-05-13T17:00:00",
        )
        assert moved.status_code == 200, moved.text
        occ = moved.json()
        assert occ["recurrence"] is None
        assert occ["recurrence_id"] == self.OCC
        assert (occ["starts_at"], occ["ends_at"]) == ("2026-05-13T17:00:00", "2026-05-13T18:30:00")
        assert occ["location"] == "Hall 2"

        ranged = client.get(
            "/calendar/events",
            params={"family_id": family_id, "range_start": "2026-05-04T00:00:00", "range_end": "2026-05-25T00:00:00"},
            headers=headers,
        ).json()["items"]
        assert [(i["starts_at"], i["title"], i["location"]) for i in ranged] == [
            ("2026-05-05T18:00:00", "Handball", "Hall 1"),
            ("2026-05-13T17:00:00", "Handball (Away)", "Hall 2"),
            ("2026-05-19T18:00:00", "Handball", "Hall 1"),
        ]
        assert ranged[2]["series_starts_at"] == "2026-05-05T18:00:00"
        assert ranged[2]["series_ends_at"] == "2026-05-05T19:30:00"

        for bad in ({"recurrence": "weekly"}, {"all_day": True}):
            resp = self._patch(occ["id"], headers, **bad)
            assert resp.status_code == 400
            assert resp.json()["detail"]["code"] == "INVALID_RECURRENCE"

        again = self._patch(occ["id"], headers, location="Hall 3", ends_at=None)
        assert again.status_code == 200
        assert (again.json()["id"], again.json()["location"], again.json()["ends_at"]) == (occ["id"], "Hall 3", None)
        assert self._patch(sid, headers, location="Main Hall").json()["starts_at"] == "2026-05-05T18:00:00"

        exported = client.get(f"/calendar/events/export.ics?family_id={family_id}", headers=headers)
        vevents = list(Calendar.from_ical(exported.text).walk("VEVENT"))
        assert {str(v["UID"]) for v in vevents} == {f"tribu-event-{sid}@tribu.local"}
        ov = next(v for v in vevents if v.get("RECURRENCE-ID"))
        assert ov["RECURRENCE-ID"].dt.strftime("%Y%m%dT%H%M%S") == "20260512T180000"
        assert str(ov["LOCATION"]) == "Hall 3"
        assert ov.get("RRULE") is None

        s2 = self._create_series(headers, family_id, title="Yoga")
        fallback_uid = f"tribu-event-{s2}@tribu.local"
        with TestSession() as db:
            db.add(CalendarEvent(
                family_id=family_id,
                title="Imported",
                starts_at=datetime(2026, 5, 1, 9, 0),
                ical_uid=fallback_uid,
                source_type="import",
            ))
            db.commit()
        safe = self._patch(s2, headers, occurrence_start=self.OCC, location="Studio B")
        assert safe.status_code == 200, safe.text
        s2_rows = [r for r in _rows() if r.id in {s2, safe.json()["id"]}]
        assert len({r.ical_uid for r in s2_rows}) == 1
        assert s2_rows[0].ical_uid != fallback_uid

    def test_preserves_creator_mutes_assignment_and_guards_notifications(self):
        anna = seed_member(scopes="calendar:read,calendar:write", display_name="Anna")
        ben = seed_member(scopes="calendar:read,calendar:write", family_id=anna.family_id, display_name="Ben")
        clara = seed_member(scopes="calendar:read,calendar:write", family_id=anna.family_id, display_name="Clara")
        outsider = seed_member(scopes="calendar:read,calendar:write", display_name="Outsider")
        sid = self._create_series(
            anna.headers, anna.family_id, assigned_to=[anna.user_id, ben.user_id], remind_only_creator=True,
        )
        muted = client.put(
            f"/calendar/events/{sid}/reminder-mute",
            headers=ben.headers,
            json={"scope": "occurrence", "occurrence_start": self.OCC},
        )
        assert muted.status_code == 200

        with TestSession() as db:
            db.query(Notification).delete()
            db.commit()

        for actor, payload, status, code in [
            (ben, {"remind_only_creator": False}, 403, "EVENT_REMINDER_CREATOR_ONLY"),
            (anna, {"remind_only_creator": False}, 400, "EVENT_REMINDER_CREATOR_ONLY"),
            (anna, {"assigned_to": [outsider.user_id]}, 400, "ASSIGNEE_NOT_FAMILY_MEMBER"),
        ]:
            resp = self._patch(sid, actor.headers, occurrence_start=self.OCC, **payload)
            assert (resp.status_code, resp.json()["detail"]["code"]) == (status, code)
        assert len(_rows()) == 1 and _rows()[0].ical_uid is None and _rows()[0].remind_only_creator is True

        moved = self._patch(
            sid,
            ben.headers,
            occurrence_start=self.OCC,
            starts_at="2026-05-13T17:00:00",
            location="Hall 2",
            assigned_to=[anna.user_id, ben.user_id, clara.user_id],
        )
        assert moved.status_code == 200
        occ = moved.json()
        assert (occ["created_by_user_id"], occ["remind_only_creator"], occ["reminder_muted"]) == (
            anna.user_id, True, "occurrence",
        )
        bad_assignee = self._patch(occ["id"], ben.headers, assigned_to=[outsider.user_id])
        assert (bad_assignee.status_code, bad_assignee.json()["detail"]["code"]) == (400, "ASSIGNEE_NOT_FAMILY_MEMBER")

        inherited = self._patch(sid, anna.headers, occurrence_start="2026-05-19T18:00:00", location="Hall 4")
        assert inherited.json()["assigned_to"] == [anna.user_id, ben.user_id]
        with TestSession() as db:
            notices = db.query(Notification).filter(Notification.type == "event_assigned").all()
            expected_link = f"/calendar?event={occ['id']}&family={anna.family_id}&at=2026-05-13T17:00:00"
            assert [(n.user_id, n.link) for n in notices] == [(clara.user_id, expected_link)]

    @pytest.mark.parametrize(
        ("scenario", "payload", "code"),
        [
            ("wrong_day", {"occurrence_start": "2026-05-13T18:00:00"}, "EVENT_OCCURRENCE_NOT_FOUND"),
            ("wrong_time", {"occurrence_start": "2026-05-12T19:00:00"}, "EVENT_OCCURRENCE_NOT_FOUND"),
            ("excluded", {"occurrence_start": "2026-05-19T18:00:00"}, "EVENT_OCCURRENCE_NOT_FOUND"),
            ("overridden", {"occurrence_start": "2026-05-12T18:00:00"}, "EVENT_OCCURRENCE_NOT_FOUND"),
            ("split", {"occurrence_start": "2026-05-26T18:00:00"}, "EVENT_OCCURRENCE_NOT_FOUND"),
            ("all_day", {"occurrence_start": "2026-05-26T18:00:00", "all_day": True}, "INVALID_RECURRENCE"),
            ("recurrence", {"occurrence_start": "2026-05-26T18:00:00", "recurrence": "daily"}, "INVALID_RECURRENCE"),
            (
                "end_before",
                {
                    "occurrence_start": "2026-05-26T18:00:00",
                    "starts_at": "2026-05-26T20:00:00",
                    "ends_at": "2026-05-26T19:00:00",
                },
                "END_BEFORE_START",
            ),
        ],
    )
    def test_validates_occurrence_and_rolls_back(self, scenario, payload, code):
        adult = seed_member(scopes="calendar:read,calendar:write")
        target_id = self._create_series(adult.headers, adult.family_id)
        if scenario == "excluded":
            resp = client.delete(f"/calendar/events/{target_id}?occurrence_date=2026-05-19", headers=adult.headers)
            assert resp.status_code == 200
        elif scenario == "overridden":
            assert self._patch(target_id, adult.headers, occurrence_start=self.OCC, location="Hall 2").status_code == 200
        elif scenario == "split":
            with TestSession() as db:
                row = CalendarEvent(
                    family_id=adult.family_id,
                    title="Split",
                    starts_at=datetime(2026, 5, 26, 18, 0),
                    recurrence="weekly",
                    ical_uid="split@local",
                    recurrence_id=datetime(2026, 5, 26, 18, 0),
                )
                db.add(row)
                db.commit()
                target_id = row.id
        rows_before = len(_rows())
        resp = self._patch(target_id, adult.headers, **payload)
        assert (resp.status_code, resp.json()["detail"]["code"], len(_rows())) == (400, code, rows_before)
        if scenario == "end_before":
            assert _rows()[0].ical_uid is None

    def test_rejects_child_outsider_single_and_external(self, monkeypatch):
        adult = seed_member(scopes="calendar:read,calendar:write")
        child = seed_member(scopes="calendar:read,calendar:write", family_id=adult.family_id, is_adult=False)
        outsider = seed_member(scopes="calendar:read,calendar:write")
        sid = self._create_series(adult.headers, adult.family_id)
        single = self._create_series(
            adult.headers, adult.family_id, title="One-off", recurrence=None, recurrence_end=None,
        )
        _patch_fetch(monkeypatch, _calendar(SERIES))
        _subscribe(client, adult.token, adult.family_id)
        ext = next(r.id for r in _rows() if r.source_type == "subscription")
        for eid, headers, status, code in [
            (sid, child.headers, 403, "ADULT_REQUIRED"),
            (sid, outsider.headers, 403, "NO_FAMILY_ACCESS"),
            (single, adult.headers, 400, "EVENT_OCCURRENCE_NOT_FOUND"),
            (ext, adult.headers, 400, "EVENT_EXTERNAL_READONLY"),
        ]:
            resp = self._patch(eid, headers, occurrence_start=self.OCC, location="Hall 2")
            assert (resp.status_code, resp.json()["detail"]["code"]) == (status, code)

    def test_imported_series_supports_series_and_occurrence_edits_without_reimport_clobber(self, monkeypatch):
        adult = seed_member(scopes="calendar:read,calendar:write")
        do_import = lambda *parts: client.post(
            "/calendar/events/import-ics",
            json={"family_id": adult.family_id, "ics_text": _calendar(*parts)},
            headers=adult.headers,
        )
        assert do_import(SERIES, BOWLING).status_code == 200
        series = next(r for r in _rows() if r.recurrence_id is None)
        bowling = next(r for r in _rows() if r.recurrence_id is not None)

        _patch_fetch(monkeypatch, _calendar(SERIES.replace(SERIES_UID, "sub-pack@google.com").replace("Pack Meeting", "Sub Pack")))
        _subscribe(client, adult.token, adult.family_id)
        ranged = client.get(
            "/calendar/events",
            params={"family_id": adult.family_id, "range_start": "2026-10-05T00:00:00", "range_end": "2026-10-31T00:00:00"},
            headers=adult.headers,
        ).json()["items"]
        imp_occ = next(i for i in ranged if i["id"] == series.id and i["starts_at"] == "2026-10-22T18:45:00")
        sub_occ = next(i for i in ranged if i["title"] == "Sub Pack")
        assert (imp_occ["series_starts_at"], imp_occ["series_ends_at"]) == ("2026-10-08T18:45:00", "2026-10-08T20:00:00")
        assert "series_starts_at" not in sub_occ and "series_ends_at" not in sub_occ

        assert self._patch(series.id, adult.headers, occurrence_start="2026-10-22T18:45:00", title="Local Dinner", location="Room 2").json()["source_type"] == "local"
        assert self._patch(bowling.id, adult.headers, location="Lane 9").json()["source_type"] == "local"

        reimport = do_import(SERIES.replace("Pack Meeting", "Pack Meeting v2"), BOWLING, DINNER).json()
        assert (reimport["updated"], reimport["skipped"]) == (1, 2)
        by_title = {r.title: r for r in _rows() if r.ical_uid == SERIES_UID}
        assert (by_title["Pack Meeting v2"].source_type, by_title["Local Dinner"].location, by_title["Bowling Outing"].location) == ("import", "Room 2", "Lane 9")

        assert self._patch(series.id, adult.headers, title="Family Pack").json()["source_type"] == "local"
        again = do_import(SERIES.replace("Pack Meeting", "Pack Meeting v3")).json()
        assert (again["updated"], again["skipped"]) == (0, 1)
        assert next(r for r in _rows() if r.id == series.id).title == "Family Pack"
