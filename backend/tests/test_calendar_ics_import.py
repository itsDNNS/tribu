"""Tests for ICS import provenance and re-import upsert.

Covers two pieces of the calendar interoperability work:

* The VEVENT UID survives import as ``ical_uid`` so the same event
  can be looked up on a subsequent re-import (unit level, against
  ``ics_to_event_dicts``).
* The ``POST /calendar/events/import-ics`` endpoint updates an
  existing row when an imported VEVENT UID matches, instead of
  inserting a duplicate (integration level, through TestClient).
"""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.core.ics_utils import ics_to_event_dicts
from app.main import app
from app.models import CalendarEvent, User
from tests.calendar_feed_support import events_with_uid
from tests.support import TestSession, auth, seed_member

pytestmark = pytest.mark.usefixtures("app_db", "berlin_tz")


def _seed_adult(scopes: str = "calendar:read,calendar:write") -> tuple[str, int]:
    member = seed_member(
        "cal@example.com", scopes=scopes, family_name="ICS Family", password="p", display_name="Cal", pat_name="cal-pat",
    )
    return member.token, member.family_id


def _ics(uid: str, summary: str = "Standup", dtstart: str = "20260310T090000", dtend: str = "20260310T093000") -> str:
    return (
        "BEGIN:VCALENDAR\r\n"
        "VERSION:2.0\r\n"
        "BEGIN:VEVENT\r\n"
        f"SUMMARY:{summary}\r\n"
        f"DTSTART:{dtstart}\r\n"
        f"DTEND:{dtend}\r\n"
        "DTSTAMP:20260101T000000\r\n"
        f"UID:{uid}\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    )


# --- unit ---------------------------------------------------------------


class TestUidPreservation:
    def test_vevent_uid_kept_as_ical_uid(self):
        valid, errors = ics_to_event_dicts(
            _ics("apple-holidays-2026@example.com"),
            family_id=1,
            user_id=1,
        )
        assert errors == []
        assert len(valid) == 1
        assert valid[0]["ical_uid"] == "apple-holidays-2026@example.com"
        assert valid[0]["source_type"] == "import"

    def test_default_source_metadata_applied(self):
        valid, _ = ics_to_event_dicts(
            _ics("u-2@example.com"),
            family_id=1,
            user_id=1,
            source_name="Apple Holidays",
            source_url="https://example.com/holidays.ics",
        )
        assert valid[0]["source_name"] == "Apple Holidays"
        assert valid[0]["source_url"] == "https://example.com/holidays.ics"
        assert valid[0]["imported_at"] is not None

    def test_aware_ics_datetimes_convert_to_configured_local_wall_time(self):
        valid, errors = ics_to_event_dicts(
            _ics(
                "berlin-match@example.com",
                dtstart="20260509T071500Z",
                dtend="20260509T083000Z",
            ),
            family_id=1,
            user_id=1,
        )

        assert errors == []
        assert valid[0]["starts_at"].isoformat() == "2026-05-09T09:15:00"
        assert valid[0]["ends_at"].isoformat() == "2026-05-09T10:30:00"


# --- integration (endpoint) --------------------------------------------


class TestReimportUpdates:
    def test_first_import_creates_then_reimport_updates(self):
        token, family_id = _seed_adult()
        client = TestClient(app)

        first = client.post(
            "/calendar/events/import-ics",
            json={
                "family_id": family_id,
                "ics_text": _ics("evt-1@example.com", summary="Standup"),
                "source_name": "Team feed",
            },
            headers=auth(token),
        )
        assert first.status_code == 200, first.text
        body = first.json()
        assert body["created"] == 1
        assert body["updated"] == 0

        second = client.post(
            "/calendar/events/import-ics",
            json={
                "family_id": family_id,
                "ics_text": _ics("evt-1@example.com", summary="Standup (renamed)"),
                "source_name": "Team feed",
            },
            headers=auth(token),
        )
        assert second.status_code == 200, second.text
        body = second.json()
        assert body["created"] == 0
        assert body["updated"] == 1

        rows = events_with_uid(family_id, "evt-1@example.com")
        assert len(rows) == 1
        assert rows[0].title == "Standup (renamed)"
        assert rows[0].source_type == "import"
        assert rows[0].source_name == "Team feed"



    def test_reimport_does_not_overwrite_existing_local_uid(self):
        token, family_id = _seed_adult()
        db = TestSession()
        try:
            from datetime import datetime

            local = CalendarEvent(
                family_id=family_id,
                title="Local copy",
                starts_at=datetime(2026, 3, 10, 9, 0),
                created_by_user_id=None,
                ical_uid="shared@example.com",
                source_type="local",
            )
            db.add(local)
            db.commit()
        finally:
            db.close()

        client = TestClient(app)
        resp = client.post(
            "/calendar/events/import-ics",
            json={
                "family_id": family_id,
                "ics_text": _ics("shared@example.com", summary="External version"),
                "source_name": "External feed",
            },
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["created"] == 0
        assert body["updated"] == 0
        assert body["skipped"] == 1
        assert "non-imported event" in body["errors"][0]["error"]

        rows = events_with_uid(family_id, "shared@example.com")
        assert len(rows) == 1
        assert rows[0].title == "Local copy"
        assert rows[0].source_type == "local"

    def test_distinct_uids_create_separate_rows(self):
        token, family_id = _seed_adult()
        client = TestClient(app)

        ics_text = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:A\r\n"
            "DTSTART:20260310T090000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:a@example.com\r\n"
            "END:VEVENT\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:B\r\n"
            "DTSTART:20260311T090000\r\n"
            "DTSTAMP:20260101T000000\r\n"
            "UID:b@example.com\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )

        resp = client.post(
            "/calendar/events/import-ics",
            json={"family_id": family_id, "ics_text": ics_text},
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["created"] == 2
        assert resp.json()["updated"] == 0
        for uid, title in (("a@example.com", "A"), ("b@example.com", "B")):
            [row] = events_with_uid(family_id, uid)
            assert row.title == title

    @pytest.fixture
    def importer(self):
        adult = seed_member(scopes="calendar:read,calendar:write")
        client = TestClient(app)

        def post_import(uid: str, summary: str = "Standup", path: str = "/calendar/events/import-ics", **extra):
            payload = {"family_id": adult.family_id, "ics_text": _ics(uid, summary=summary), **extra}
            return client.post(path, json=payload, headers=adult.headers)

        return adult, client, post_import

    def test_import_optional_color_icon_and_reimport_preservation(self, importer):
        adult, _, post_import = importer
        uid = "waste-1@example.com"

        first = post_import(uid, "Residual waste", source_name="  Waste 2026  ", color="#759C5D", icon="trash")
        assert first.status_code == 200, first.text
        [row] = events_with_uid(adult.family_id, uid)
        assert (row.source_name, row.color, row.icon) == ("Waste 2026", "#759c5d", "trash")

        for extra, expected in [
            ({}, ("#759c5d", "trash")),
            ({"color": "#71A4DC"}, ("#71a4dc", "trash")),
            ({"icon": "household"}, ("#71a4dc", "household")),
            ({"icon": ""}, ("#71a4dc", "household")),
        ]:
            resp = post_import(uid, "Residual waste", source_name="Waste 2026", **extra)
            assert resp.status_code == 200, resp.text
            [row] = events_with_uid(adult.family_id, uid)
            assert (row.color, row.icon) == expected

        for path in ("/calendar/events/import-ics", "/calendar/events/import-ics/preview"):
            for bad in ({"color": "red"}, {"color": ""}, {"color": "#123"}, {"icon": "unknown_icon"}):
                assert post_import(uid, path=path, **bad).status_code == 422

    def test_noop_and_metadata_patches_keep_import_updatable_while_validating_members(self, importer):
        adult, client, post_import = importer
        outsider = seed_member("outsider-imp@example.com", scopes="calendar:read,calendar:write")
        uid = "noop-imp@example.com"
        assert post_import(uid, source_name="Team").status_code == 200
        [row] = events_with_uid(adult.family_id, uid)

        bad = client.patch(
            f"/calendar/events/{row.id}",
            json={"title": "Changed", "assigned_to": [outsider.user_id]},
            headers=adult.headers,
        )
        assert (bad.status_code, bad.json()["detail"]["code"]) == (400, "ASSIGNEE_NOT_FAMILY_MEMBER")
        assert events_with_uid(adult.family_id, uid)[0].source_type == "import"

        noop = client.patch(
            f"/calendar/events/{row.id}",
            json={
                "title": "Standup",
                "description": "",
                "location": None,
                "starts_at": "2026-03-10T09:00:00",
                "ends_at": "2026-03-10T09:30:00",
                "recurrence": "",
                "color": "",
                "icon": None,
                "assigned_to": [adult.user_id],
                "remind_only_creator": True,
            },
            headers=adult.headers,
        )
        assert noop.status_code == 200, noop.text
        assert noop.json()["source_type"] == "import"

        reimport = post_import(uid, "Standup v2", source_name="Team")
        assert reimport.status_code == 200 and reimport.json()["updated"] == 1
        [after] = events_with_uid(adult.family_id, uid)
        assert (after.title, after.source_type, after.assigned_to, after.remind_only_creator) == (
            "Standup v2",
            "import",
            [adult.user_id],
            True,
        )

    @pytest.mark.parametrize("patch_body", [
        {"title": "Renamed"},
        {"description": "Bring bin out"},
        {"starts_at": "2026-03-10T08:00:00"},
        {"color": "#759c5d"},
        {"icon": "trash"},
    ])
    def test_core_patch_localizes_imported_event_and_protects_from_reimport(self, importer, patch_body):
        adult, client, post_import = importer
        uid = "core-edit@example.com"
        assert post_import(uid, source_name="File").status_code == 200
        [row] = events_with_uid(adult.family_id, uid)

        edited = client.patch(f"/calendar/events/{row.id}", json=patch_body, headers=adult.headers)
        assert edited.status_code == 200 and edited.json()["source_type"] == "local"

        reimport = post_import(uid, "From file again", source_name="File").json()
        assert (reimport["updated"], reimport["skipped"]) == (0, 1)
        [after] = events_with_uid(adult.family_id, uid)
        assert after.source_type == "local"
        assert after.title != "From file again"
        field, value = next(iter(patch_body.items()))
        actual = getattr(after, field)
        assert (actual.isoformat() if field == "starts_at" else actual) == value


# --- export / feed member projection -----------------------------------


class TestExportMemberProjection:
    def _seed_assigned_event(self) -> tuple[str, int, int]:
        token, family_id = _seed_adult()
        db = TestSession()
        try:
            user = db.query(User).filter(User.email == "cal@example.com").one()
            db.add(CalendarEvent(
                family_id=family_id,
                title="Swim class",
                starts_at=datetime(2026, 4, 1, 16, 0),
                ends_at=datetime(2026, 4, 1, 17, 0),
                all_day=False,
                created_by_user_id=user.id,
                assigned_to=[user.id],
                category="Sport",
                color="#123abc",
            ))
            db.commit()
            return token, family_id, user.id
        finally:
            db.close()

    def test_export_ics_includes_member_attendees(self):
        token, family_id, user_id = self._seed_assigned_event()
        client = TestClient(app)

        resp = client.get(
            f"/calendar/events/export.ics?family_id={family_id}",
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        assert f"mailto:user-{user_id}@tribu.invalid" in resp.text
        assert "CN=Cal" in resp.text
        assert "CATEGORIES:Sport" in resp.text
        assert "X-TRIBU-COLOR:#123abc" in resp.text
        # Never the real login email.
        assert "cal@example.com" not in resp.text

    def test_feed_ics_includes_member_attendees(self):
        token, family_id, user_id = self._seed_assigned_event()
        client = TestClient(app)

        resp = client.get(
            f"/calendar/events/feed.ics?family_id={family_id}",
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        assert f"mailto:user-{user_id}@tribu.invalid" in resp.text
        assert "cal@example.com" not in resp.text
        assert "BEGIN:VTIMEZONE" in resp.text
        assert "TZID:Europe/Berlin" in resp.text
        assert "DTSTART;TZID=Europe/Berlin:" in resp.text

    @pytest.mark.parametrize(
        ("replace", "expected_counts", "expect_errors"),
        [
            (None, (0, 1, 0), False),
            (("SUMMARY:Swim class", "SUMMARY:Other class"), (0, 0, 1), True),
            (("20260401T160000", "20260401T150000"), (0, 0, 1), True),
        ],
        ids=["unchanged", "changed-title", "changed-start"],
    )
    def test_reimport_exported_local_event(self, replace, expected_counts, expect_errors):
        token, family_id, user_id = self._seed_assigned_event()
        client = TestClient(app)

        exported = client.get(f"/calendar/events/export.ics?family_id={family_id}", headers=auth(token))
        assert exported.status_code == 200, exported.text
        ics_text = exported.text if replace is None else exported.text.replace(*replace)
        assert replace is None or ics_text != exported.text

        payload = {"family_id": family_id, "ics_text": ics_text}
        preview = client.post("/calendar/events/import-ics/preview", json=payload, headers=auth(token))
        imported = client.post("/calendar/events/import-ics", json=payload, headers=auth(token))
        assert preview.status_code == 200, preview.text
        assert imported.status_code == 200, imported.text
        p_body, i_body = preview.json(), imported.json()
        assert (p_body["would_create"], p_body["would_update"], p_body["would_skip"]) == expected_counts
        assert (i_body["created"], i_body["updated"], i_body["skipped"]) == expected_counts
        assert bool(p_body["errors"]) is expect_errors
        assert bool(i_body["errors"]) is expect_errors

        with TestSession() as db:
            event = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).one()
            assert event.source_type == "local"
            assert event.ical_uid is None
            assert event.title == "Swim class"
            assert event.starts_at == datetime(2026, 4, 1, 16, 0)
            assert event.assigned_to == [user_id]
