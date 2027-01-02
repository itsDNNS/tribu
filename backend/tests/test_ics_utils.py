"""Tests for ICS import/export utilities."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from types import SimpleNamespace

import vobject
from icalendar import Calendar

from app.core.ics_utils import events_to_ics, ics_to_event_dicts


def make_event(**kwargs):
    """Create a mock CalendarEvent object."""
    defaults = {
        "id": 1,
        "family_id": 1,
        "title": "Team Meeting",
        "description": None,
        "starts_at": datetime(2026, 3, 10, 14, 0),
        "ends_at": datetime(2026, 3, 10, 15, 0),
        "all_day": False,
        "recurrence": None,
        "recurrence_end": None,
        "excluded_dates": None,
        "created_by_user_id": 1,
        "created_at": datetime(2026, 1, 1, 12, 0),
    }
    defaults.update(kwargs)
    return SimpleNamespace(**defaults)


# --- events_to_ics ---

class TestEventsToIcs:
    def test_single_timed_event(self):
        ev = make_event()
        ics = events_to_ics([ev])
        assert "BEGIN:VCALENDAR" in ics
        assert "BEGIN:VEVENT" in ics
        assert "SUMMARY:Team Meeting" in ics
        assert "tribu-event-1@tribu.local" in ics
        assert "END:VCALENDAR" in ics
        (vevent,) = _vevents(ics)
        assert vevent.decoded("dtstart").replace(tzinfo=None) == datetime(2026, 3, 10, 14)
        assert vevent.decoded("dtend").replace(tzinfo=None) == datetime(2026, 3, 10, 15)

    def test_timed_events_include_timezone_and_daylight_rules(self, monkeypatch):
        from app.core.clock import app_timezone

        monkeypatch.setenv("TZ", "Europe/Berlin")
        app_timezone.cache_clear()
        try:
            winter = make_event(id=1, starts_at=datetime(2026, 1, 15, 7), ends_at=datetime(2026, 1, 15, 8))
            summer = make_event(id=2, starts_at=datetime(2026, 7, 15, 7), ends_at=datetime(2026, 7, 15, 8))
            ics = events_to_ics([winter, summer])
            calendar = Calendar.from_ical(ics)
            events = [component for component in calendar.walk("VEVENT")]

            assert ics.count("BEGIN:VTIMEZONE") == 1
            assert "TZID:Europe/Berlin" in ics
            assert ics.count("DTSTART;TZID=Europe/Berlin:2026") == 2
            assert calendar.get_missing_tzids() == set()
            assert events[0].decoded("dtstart").utcoffset() == timedelta(hours=1)
            assert events[1].decoded("dtstart").utcoffset() == timedelta(hours=2)
            assert events[0].decoded("dtstart").astimezone(ZoneInfo("UTC")).hour == 6
            assert events[1].decoded("dtstart").astimezone(ZoneInfo("UTC")).hour == 5
            assert len(vobject.readOne(ics).vevent_list) == 2
        finally:
            app_timezone.cache_clear()

    def test_utc_alias_writes_utc_times_without_a_timezone_definition(self, monkeypatch):
        from app.core.clock import app_timezone

        monkeypatch.setenv("TZ", "Etc/UTC")
        app_timezone.cache_clear()
        try:
            ics = events_to_ics([make_event()])
            assert "DTSTART:20260310T140000Z" in ics
            assert "BEGIN:VTIMEZONE" not in ics
        finally:
            app_timezone.cache_clear()

    def test_unknown_client_tzid_does_not_break_the_export(self):
        raw = "BEGIN:VEVENT\r\nX-CLIENT-START;TZID=Custom/Nowhere:20260310T140000\r\nEND:VEVENT\r\n"
        ics = events_to_ics([make_event(raw_vevent=raw)])
        assert "X-CLIENT-START;TZID=Custom/Nowhere:20260310T140000" in ics
        assert "TZID:Custom/Nowhere" not in ics

    def test_timezone_definitions_have_a_stable_order(self, monkeypatch):
        from app.core.clock import app_timezone

        monkeypatch.setenv("TZ", "Europe/Berlin")
        app_timezone.cache_clear()
        try:
            raw = "BEGIN:VEVENT\r\nX-CLIENT-START;TZID=America/New_York:20260310T140000\r\nEND:VEVENT\r\n"
            calendar = Calendar.from_ical(events_to_ics([make_event(raw_vevent=raw)]))
            assert [str(tz["TZID"]) for tz in calendar.walk("VTIMEZONE")] == ["America/New_York", "Europe/Berlin"]
            assert calendar.get_missing_tzids() == set()
        finally:
            app_timezone.cache_clear()

    def test_all_day_event(self):
        ev = make_event(
            all_day=True,
            starts_at=datetime(2026, 6, 15, 0, 0),
            ends_at=None,
        )
        ics = events_to_ics([ev])
        assert "DTSTART;VALUE=DATE:20260615" in ics
        # All-day DTEND should be start + 1 day (exclusive end)
        assert "DTEND;VALUE=DATE:20260616" in ics

    def test_recurrence_daily(self):
        ev = make_event(recurrence="daily")
        ics = events_to_ics([ev])
        assert "RRULE:FREQ=DAILY" in ics

    def test_recurrence_weekly(self):
        ev = make_event(recurrence="weekly")
        ics = events_to_ics([ev])
        assert "RRULE:FREQ=WEEKLY" in ics

    def test_recurrence_biweekly(self):
        ev = make_event(recurrence="biweekly")
        ics = events_to_ics([ev])
        assert "FREQ=WEEKLY" in ics
        assert "INTERVAL=2" in ics

    def test_recurrence_monthly(self):
        ev = make_event(recurrence="monthly")
        ics = events_to_ics([ev])
        assert "RRULE:FREQ=MONTHLY" in ics

    def test_recurrence_yearly(self):
        ev = make_event(recurrence="yearly")
        ics = events_to_ics([ev])
        assert "RRULE:FREQ=YEARLY" in ics

    def test_recurrence_end_until(self):
        ev = make_event(
            recurrence="weekly",
            recurrence_end=datetime(2026, 6, 30, 23, 59),
        )
        ics = events_to_ics([ev])
        assert "UNTIL=" in ics
        assert "20260630" in ics

    def test_excluded_dates_exdate(self):
        ev = make_event(
            recurrence="daily",
            excluded_dates=["2026-03-12", "2026-03-15"],
        )
        ics = events_to_ics([ev])
        (vevent,) = _vevents(ics)
        assert [d.dt.replace(tzinfo=None) for prop in vevent["EXDATE"] for d in prop.dts] == [
            datetime(2026, 3, 12, 14), datetime(2026, 3, 15, 14),
        ]

    def test_description_included(self):
        ev = make_event(description="Important meeting about Q2 goals")
        ics = events_to_ics([ev])
        assert "DESCRIPTION:Important meeting about Q2 goals" in ics

    def test_no_description_when_none(self):
        ev = make_event(description=None)
        ics = events_to_ics([ev])
        assert "DESCRIPTION" not in ics

    def test_prodid_and_version(self):
        ics = events_to_ics([make_event()])
        assert "-//Tribu//Family Calendar//EN" in ics
        assert "VERSION:2.0" in ics

    def test_multiple_events(self):
        events = [
            make_event(id=1, title="Event A"),
            make_event(id=2, title="Event B"),
            make_event(id=3, title="Event C"),
        ]
        ics = events_to_ics(events)
        assert ics.count("BEGIN:VEVENT") == 3
        assert "Event A" in ics
        assert "Event B" in ics
        assert "Event C" in ics


# --- member/category/color projection ---


def _vevents(ics: str):
    return [c for c in Calendar.from_ical(ics).walk("VEVENT")]


def _attendees(component):
    value = component.get("attendee")
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


class TestMemberProjection:
    MEMBERS = {1: "Anna", 2: "Ben", 3: "Chris, the 3rd"}

    def test_attendee_per_assigned_member(self):
        ev = make_event(assigned_to=[1, 2])
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        (vevent,) = _vevents(ics)
        attendees = _attendees(vevent)
        assert len(attendees) == 2
        by_id = {str(a.params["X-TRIBU-USER-ID"]): a for a in attendees}
        assert set(by_id) == {"1", "2"}
        for user_id, name in (("1", "Anna"), ("2", "Ben")):
            attendee = by_id[user_id]
            assert str(attendee) == f"mailto:user-{user_id}@tribu.invalid"
            assert str(attendee.params["CN"]) == name
            assert str(attendee.params["CUTYPE"]) == "INDIVIDUAL"
            assert str(attendee.params["ROLE"]) == "REQ-PARTICIPANT"
            assert str(attendee.params["PARTSTAT"]) == "ACCEPTED"
            assert str(attendee.params["RSVP"]) == "FALSE"

    def test_assigned_all_emits_every_member_and_marker(self):
        ev = make_event(assigned_to="all")
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        (vevent,) = _vevents(ics)
        attendees = _attendees(vevent)
        assert len(attendees) == len(self.MEMBERS)
        ids = {str(a.params["X-TRIBU-USER-ID"]) for a in attendees}
        assert ids == {"1", "2", "3"}
        assert str(vevent.get("X-TRIBU-ASSIGNED")) == "ALL"

    def test_list_assignment_has_no_all_marker(self):
        ev = make_event(assigned_to=[1])
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        assert "X-TRIBU-ASSIGNED" not in ics

    def test_stale_member_ids_are_skipped(self):
        ev = make_event(assigned_to=[1, 999, "not-an-id", None])
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        (vevent,) = _vevents(ics)
        attendees = _attendees(vevent)
        assert len(attendees) == 1
        assert str(attendees[0].params["X-TRIBU-USER-ID"]) == "1"

    def test_no_attendees_without_mapping(self):
        ev = make_event(assigned_to=[1, 2])
        ics = events_to_ics([ev])
        assert "ATTENDEE" not in ics
        assert "X-TRIBU-ASSIGNED" not in ics

    def test_no_attendees_for_null_or_empty_assignment(self):
        for assigned in (None, []):
            ev = make_event(assigned_to=assigned)
            ics = events_to_ics([ev], member_names=self.MEMBERS)
            assert "ATTENDEE" not in ics
            assert "X-TRIBU-ASSIGNED" not in ics

    def test_no_real_email_addresses_leak(self):
        members = {1: "anna.real@example.com"}
        ev = make_event(assigned_to=[1])
        ics = events_to_ics([ev], member_names=members)
        (vevent,) = _vevents(ics)
        (attendee,) = _attendees(vevent)
        # The cal-address must be synthetic even if a display name looks
        # like an email; the name only ever appears as the CN parameter.
        assert str(attendee) == "mailto:user-1@tribu.invalid"
        assert "mailto:anna.real@example.com" not in ics

    def test_no_organizer_emitted(self):
        ev = make_event(assigned_to=[1, 2])
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        assert "ORGANIZER" not in ics

    def test_attendee_output_reparses_cleanly(self):
        ev = make_event(assigned_to="all")
        ics = events_to_ics([ev], member_names=self.MEMBERS)
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert errors == []
        assert len(valid) == 1


class TestCategoryProjection:
    def test_category_emitted_as_categories(self):
        ev = make_event(category="Sport")
        ics = events_to_ics([ev])
        (vevent,) = _vevents(ics)
        cats = vevent.get("categories")
        assert [str(c) for c in cats.cats] == ["Sport"]

    def test_category_with_comma_survives_as_single_category(self):
        ev = make_event(category="Family, Fun")
        ics = events_to_ics([ev])
        (vevent,) = _vevents(ics)
        cats = vevent.get("categories")
        # One Tribu category containing a comma must stay ONE category
        # (escaped per RFC 5545), not split into two.
        assert [str(c) for c in cats.cats] == ["Family, Fun"]

    def test_no_categories_for_empty_or_missing_category(self):
        for category in (None, "", "   "):
            ev = make_event(category=category)
            ics = events_to_ics([ev])
            assert "CATEGORIES" not in ics


class TestColorProjection:
    def test_hex_color_emitted_as_x_prop_only(self):
        ev = make_event(color="#a1b2c3")
        ics = events_to_ics([ev])
        (vevent,) = _vevents(ics)
        assert str(vevent.get("X-TRIBU-COLOR")) == "#a1b2c3"
        # RFC 7986 COLOR only allows CSS3 named colors; emitting the hex
        # value there would be lossy/non-conformant, so it must be absent.
        assert vevent.get("COLOR") is None

    def test_no_color_props_when_color_missing(self):
        ev = make_event(color=None)
        ics = events_to_ics([ev])
        assert "X-TRIBU-COLOR" not in ics
        assert "COLOR" not in ics.replace("X-TRIBU-COLOR", "")


# --- ics_to_event_dicts ---

class TestIcsToEventDicts:
    def test_valid_timed_event(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Standup\r\n"
            "DTSTART:20260310T090000\r\n"
            "DTEND:20260310T093000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:test-1@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=5, user_id=10)
        assert len(valid) == 1
        assert valid[0]["title"] == "Standup"
        assert valid[0]["family_id"] == 5
        assert valid[0]["created_by_user_id"] == 10
        assert valid[0]["all_day"] is False
        assert valid[0]["starts_at"] == datetime(2026, 3, 10, 9, 0)
        assert valid[0]["ends_at"] == datetime(2026, 3, 10, 9, 30)

    def test_all_day_event(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Holiday\r\n"
            "DTSTART;VALUE=DATE:20260615\r\n"
            "DTEND;VALUE=DATE:20260616\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:test-2@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert valid[0]["all_day"] is True
        assert valid[0]["starts_at"] == datetime(2026, 6, 15)
        assert valid[0]["ends_at"] is None  # All-day: no ends_at stored

    def test_rrule_weekly(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Weekly Sync\r\n"
            "DTSTART:20260302T160000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "RRULE:FREQ=WEEKLY\r\n"
            "UID:test-3@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert valid[0]["recurrence"] == "weekly"

    def test_rrule_biweekly(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Biweekly\r\n"
            "DTSTART:20260302T160000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "RRULE:FREQ=WEEKLY;INTERVAL=2\r\n"
            "UID:test-4@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert valid[0]["recurrence"] == "biweekly"

    def test_rrule_until(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Limited\r\n"
            "DTSTART:20260302T100000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "RRULE:FREQ=DAILY;UNTIL=20260310\r\n"
            "UID:test-5@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert valid[0]["recurrence"] == "daily"
        assert valid[0]["recurrence_end"] == datetime(2026, 3, 10)

    def test_exdate_parsing(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:With Exclusions\r\n"
            "DTSTART:20260302T100000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "RRULE:FREQ=DAILY\r\n"
            "EXDATE;VALUE=DATE:20260305\r\n"
            "UID:test-6@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert "2026-03-05" in valid[0]["excluded_dates"]

    def test_missing_summary_error(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "DTSTART:20260302T100000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:test-7@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 0
        assert len(errors) == 1
        assert "SUMMARY" in errors[0]["error"]

    def test_missing_dtstart_error(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:No Start\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:test-8@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 0
        assert len(errors) == 1
        assert "DTSTART" in errors[0]["error"]

    def test_unsupported_rrule_freq_warning(self):
        ics = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Secondly\r\n"
            "DTSTART:20260302T100000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "RRULE:FREQ=SECONDLY\r\n"
            "UID:test-9@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, family_id=1, user_id=1)
        assert len(valid) == 1
        assert valid[0]["recurrence"] is None
        assert any("Unsupported" in e["error"] for e in errors)

    def test_invalid_ics_data(self):
        valid, errors = ics_to_event_dicts("not valid ics at all", family_id=1, user_id=1)
        assert len(valid) == 0
        assert len(errors) == 1
        assert errors[0]["error"] == "Invalid ICS data"

    def test_invalid_ics_error_does_not_expose_parser_details(self):
        valid, errors = ics_to_event_dicts(
            "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:bad-date", family_id=1, user_id=1
        )
        assert len(valid) == 0
        assert len(errors) == 1
        assert errors[0]["error"] == "Invalid ICS data"

    def test_roundtrip(self):
        """Export events to ICS, then re-import. Core fields should match."""
        events = [
            make_event(id=1, title="Daily Standup", recurrence="daily", description="Morning sync"),
            make_event(id=2, title="All Day", all_day=True, starts_at=datetime(2026, 5, 1, 0, 0), ends_at=None, recurrence=None),
            make_event(id=3, title="Biweekly", recurrence="biweekly", recurrence_end=datetime(2026, 12, 31)),
        ]
        ics_text = events_to_ics(events)
        valid, errors = ics_to_event_dicts(ics_text, family_id=99, user_id=42)

        assert errors == []
        assert len(valid) == 3
        titles = {e["title"] for e in valid}
        assert titles == {"Daily Standup", "All Day", "Biweekly"}

        daily = next(e for e in valid if e["title"] == "Daily Standup")
        assert daily["recurrence"] == "daily"
        assert daily["description"] == "Morning sync"
        assert (daily["starts_at"], daily["ends_at"]) == (datetime(2026, 3, 10, 14), datetime(2026, 3, 10, 15))

        allday = next(e for e in valid if e["title"] == "All Day")
        assert allday["all_day"] is True
        assert (allday["starts_at"], allday["ends_at"]) == (datetime(2026, 5, 1), None)

        biweekly = next(e for e in valid if e["title"] == "Biweekly")
        assert biweekly["recurrence"] == "biweekly"
        assert biweekly["recurrence_end"] == datetime(2026, 12, 31, 23, 59, 59)


# --- What phones and desktop clients send over CalDAV ---

def _vcal(body: str) -> str:
    return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n" + body + "END:VCALENDAR\r\n"


class TestClientRoundTrip:
    def test_multi_day_all_day_event_keeps_its_days(self):
        ics = _vcal(
            "BEGIN:VEVENT\r\nUID:weekend\r\nDTSTAMP:20260101T000000Z\r\n"
            "DTSTART;VALUE=DATE:20261010\r\nDTEND;VALUE=DATE:20261012\r\n"
            "SUMMARY:Weekend away\r\nEND:VEVENT\r\n"
        )
        valid, _ = ics_to_event_dicts(ics, 1, 1)
        assert valid[0]["all_day"] is True
        # Midnight after the last day, as Tribu's calendar reads spans.
        assert valid[0]["ends_at"] == datetime(2026, 10, 12)
        assert valid[0]["starts_at"] == datetime(2026, 10, 10)
        out = events_to_ics([make_event(all_day=True, starts_at=valid[0]["starts_at"], ends_at=valid[0]["ends_at"])])
        assert "DTEND;VALUE=DATE:20261012" in out

    def test_all_day_end_from_the_editor_is_the_last_day(self):
        # The web editor stores the last day with a time of day.
        ev = make_event(all_day=True, starts_at=datetime(2026, 10, 10), ends_at=datetime(2026, 10, 13, 15, 0))
        assert "DTEND;VALUE=DATE:20261014" in events_to_ics([ev])

    def test_duration_gives_the_end(self):
        ics = _vcal(
            "BEGIN:VEVENT\r\nUID:dentist\r\nDTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20261020T090000\r\nDURATION:PT90M\r\n"
            "SUMMARY:Dentist\r\nEND:VEVENT\r\n"
        )
        valid, _ = ics_to_event_dicts(ics, 1, 1)
        assert valid[0]["ends_at"] == datetime(2026, 10, 20, 10, 30)

    def test_count_ends_the_series_on_its_last_occurrence(self):
        ics = _vcal(
            "BEGIN:VEVENT\r\nUID:course\r\nDTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20261005T170000\r\nDTEND:20261005T180000\r\n"
            "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=6\r\n"
            "SUMMARY:Swimming course\r\nEND:VEVENT\r\n"
        )
        valid, errors = ics_to_event_dicts(ics, 1, 1)
        assert errors == []
        assert valid[0]["recurrence"] == "weekly"
        assert valid[0]["recurrence_end"] == datetime(2026, 11, 9, 17, 0)

    def test_timed_series_writes_exdate_and_until_with_a_time(self, monkeypatch):
        from app.core.clock import app_timezone

        monkeypatch.setenv("TZ", "Europe/Berlin")
        app_timezone.cache_clear()
        ev = make_event(
            starts_at=datetime(2026, 10, 5, 17, 0),
            ends_at=datetime(2026, 10, 5, 18, 0),
            recurrence="weekly",
            recurrence_end=datetime(2026, 11, 9, 17, 0),
            excluded_dates=["2026-10-19"],
        )
        try:
            out = events_to_ics([ev])
            assert "EXDATE;TZID=Europe/Berlin:20261019T170000" in out
            assert "UNTIL=20261109T225959Z" in out
        finally:
            app_timezone.cache_clear()

    def test_all_day_series_keeps_date_exdate_and_until(self):
        ev = make_event(
            all_day=True,
            starts_at=datetime(2026, 10, 5),
            ends_at=None,
            recurrence="weekly",
            recurrence_end=datetime(2026, 11, 9),
            excluded_dates=["2026-10-19"],
        )
        out = events_to_ics([ev])
        assert "EXDATE;VALUE=DATE:20261019" in out
        assert "UNTIL=20261109" in out
        assert "UNTIL=20261109T" not in out
