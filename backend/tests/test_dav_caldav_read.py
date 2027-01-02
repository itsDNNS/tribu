"""CalDAV storage integration tests.

Seeds a user, family membership, and a handful of calendar events,
then exercises the DAV mount with CalDAV-specific PROPFIND and REPORT
queries. Confirms that VEVENT items round-trip and unsupported writes
are rejected without changing stored events.
"""
from __future__ import annotations

import logging
import re

import pytest
from fastapi.testclient import TestClient
from icalendar import Calendar

from app.database import SessionLocal
from app.models import CalendarEvent, User
from tests.support import add_member, dav_basic, propfind


# The DAV plugins read the production database; remove what each test adds.
pytestmark = pytest.mark.usefixtures("production_rows")


EMAIL = "dav-caldav@example.com"


@pytest.fixture
def seeded(dav_app):
    from datetime import datetime

    with SessionLocal() as db:
        member = add_member(db, EMAIL, scopes="calendar:read,calendar:write", family_name="CalDAV Family", display_name="CalDAV User")
        # Two events
        db.add(CalendarEvent(
            family_id=member.family_id,
            title="Team sync",
            starts_at=datetime(2026, 5, 4, 10, 0),
            ends_at=datetime(2026, 5, 4, 11, 0),
            all_day=False,
            created_by_user_id=member.user_id,
            assigned_to=[member.user_id],
            category="Sport, Outdoor",
            color="#ff0000",
        ))
        db.add(CalendarEvent(
            family_id=member.family_id,
            title="Picnic",
            starts_at=datetime(2026, 5, 10, 0, 0),
            ends_at=datetime(2026, 5, 10, 23, 59),
            all_day=True,
            recurrence="yearly",
            created_by_user_id=member.user_id,
        ))
        db.commit()
    return member.token, member.family_id


def _fetch_ctag(client: TestClient, headers: dict, family_id: int) -> str:
    import re

    body = (
        '<?xml version="1.0"?>'
        '<propfind xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/">'
        '<prop><CS:getctag/></prop></propfind>'
    )
    resp = propfind(client, f"/dav/{EMAIL}/cal-{family_id}/", body, headers=headers, depth="0")
    assert resp.status_code == 207, resp.text
    match = re.search(r"<CS:getctag[^>]*>([^<]+)</CS:getctag>", resp.text)
    assert match, "ctag must be present"
    return match.group(1)


def _propfind(client: TestClient, path: str, *, headers=None, depth="1"):
    body = (
        '<?xml version="1.0"?>'
        '<propfind xmlns="DAV:"><prop>'
        '<resourcetype/><displayname/><getetag/><getcontenttype/>'
        '</prop></propfind>'
    )
    return propfind(client, path, body, headers=headers, depth=depth)


class TestCalDAVRead:
    def test_principal_home_lists_the_family_calendar(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {"Authorization": dav_basic(EMAIL, token)}
        resp = _propfind(client, f"/dav/{EMAIL}/", headers=headers, depth="1")
        assert resp.status_code == 207, resp.text
        body = resp.text
        assert f"cal-{family_id}" in body

    def test_collection_exposes_both_events(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {"Authorization": dav_basic(EMAIL, token)}
        with SessionLocal() as db:
            ids = [event_id for (event_id,) in db.query(CalendarEvent.id).filter(CalendarEvent.family_id == family_id)]
        assert len(ids) == 2
        resp = _propfind(client, f"/dav/{EMAIL}/cal-{family_id}/", headers=headers, depth="1")
        assert resp.status_code == 207, resp.text
        hrefs = [href.rsplit("/", 1)[-1] for href in re.findall(r"<href>([^<]+)</href>", resp.text) if not href.endswith("/")]
        assert sorted(hrefs) == sorted(f"tribu-event-{event_id}.ics" for event_id in ids)

    def test_item_fetch_returns_vevent_with_summary(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        # GET the VEVENT ics body of the first event
        # We don't know the event id in advance, grab it via PROPFIND
        headers = {"Authorization": dav_basic(EMAIL, token)}
        listing = _propfind(
            client,
            f"/dav/{EMAIL}/cal-{family_id}/",
            headers=headers,
            depth="1",
        )
        assert "tribu-event-" in listing.text
        # Extract first href
        import re

        match = re.search(r"tribu-event-(\d+)\.ics", listing.text)
        assert match, listing.text
        event_id = match.group(1)
        get_resp = client.get(
            f"/dav/{EMAIL}/cal-{family_id}/tribu-event-{event_id}.ics",
            headers=headers,
        )
        assert get_resp.status_code == 200, get_resp.text
        assert "BEGIN:VCALENDAR" in get_resp.text
        assert "BEGIN:VEVENT" in get_resp.text
        # One of our seeded events must be in there
        assert ("Team sync" in get_resp.text) or ("Picnic" in get_resp.text)

    def test_ctag_changes_when_event_is_edited(self, dav_app, seeded):
        """Editing a stored event must bump the collection ctag so clients
        that poll CS:getctag before refetching notice the change."""
        import time

        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {"Authorization": dav_basic(EMAIL, token)}

        ctag_before = _fetch_ctag(client, headers, family_id)

        # Edit an existing event directly and bump updated_at.
        db = SessionLocal()
        try:
            ev = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).first()
            assert ev is not None
            time.sleep(0.01)  # make sure updated_at lands after the first ctag read
            ev.title = ev.title + " (edited)"
            db.commit()
        finally:
            db.close()

        ctag_after = _fetch_ctag(client, headers, family_id)
        assert ctag_after != ctag_before, (
            f"Expected ctag to change after edit. before={ctag_before!r} after={ctag_after!r}"
        )

    def test_sync_token_refresh_is_rejected_until_phase_d(self, dav_app, seeded):
        """A sync-collection REPORT with an old token must force a full refresh.

        Radicale converts the storage plugin's ``ValueError`` into a
        ``valid-sync-token`` precondition failure (HTTP 403) so the
        client re-runs without a token.
        """
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Depth": "1",
            "Content-Type": "application/xml",
        }
        body = (
            '<?xml version="1.0"?>'
            '<sync-collection xmlns="DAV:">'
            '<sync-token>http://radicale.org/ns/sync/stale</sync-token>'
            '<sync-level>1</sync-level>'
            '<prop><getetag/></prop>'
            '</sync-collection>'
        )
        resp = client.request(
            "REPORT",
            f"/dav/{EMAIL}/cal-{family_id}/",
            headers=headers,
            content=body,
        )
        assert resp.status_code == 403, resp.text
        assert "valid-sync-token" in resp.text

    def test_put_creates_a_row(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Content-Type": "text/calendar",
        }
        ics = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"
            "PRODID:-//Test//EN\r\n"
            "BEGIN:VEVENT\r\nUID:new-from-dav@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20260601T120000Z\r\nDTEND:20260601T130000Z\r\n"
            "SUMMARY:From DAV\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        put = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/from-dav.ics",
            headers=headers,
            content=ics,
        )
        assert put.status_code in (201, 204), put.text
        # The row should be fetchable at the same href.
        get = client.get(
            f"/dav/{EMAIL}/cal-{family_id}/from-dav.ics",
            headers={"Authorization": dav_basic(EMAIL, token)},
        )
        assert get.status_code == 200, get.text
        assert "From DAV" in get.text

    def test_put_keeps_the_location_a_phone_sets(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {"Authorization": dav_basic(EMAIL, token), "Content-Type": "text/calendar"}
        ics = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
            "BEGIN:VEVENT\r\nUID:with-location@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20260602T120000\r\nDTEND:20260602T130000\r\n"
            "SUMMARY:Swimming\r\nLOCATION:Indoor pool\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        path = f"/dav/{EMAIL}/cal-{family_id}/with-location.ics"
        assert client.put(path, headers=headers, content=ics).status_code in (201, 204)
        assert "LOCATION:Indoor pool" in client.get(path, headers=headers).text
        # A changed location from the phone replaces the old one.
        moved = ics.replace("Indoor pool", "Outdoor pool")
        assert client.put(path, headers=headers, content=moved).status_code in (201, 204)
        assert "LOCATION:Outdoor pool" in client.get(path, headers=headers).text

    def test_put_overwrite_and_delete(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        ics_v1 = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
            "BEGIN:VEVENT\r\nUID:overwrite@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20260701T090000Z\r\nDTEND:20260701T100000Z\r\n"
            "SUMMARY:Original\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        ics_v2 = ics_v1.replace("Original", "Renamed")

        put1 = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/overwrite.ics",
            headers={**auth, "Content-Type": "text/calendar"},
            content=ics_v1,
        )
        assert put1.status_code in (201, 204)

        put2 = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/overwrite.ics",
            headers={**auth, "Content-Type": "text/calendar"},
            content=ics_v2,
        )
        assert put2.status_code in (201, 204)

        get = client.get(f"/dav/{EMAIL}/cal-{family_id}/overwrite.ics", headers=auth)
        assert get.status_code == 200
        assert "Renamed" in get.text
        assert "Original" not in get.text

        delete = client.request(
            "DELETE",
            f"/dav/{EMAIL}/cal-{family_id}/overwrite.ics",
            headers=auth,
        )
        assert delete.status_code in (200, 204)

        get_after = client.get(
            f"/dav/{EMAIL}/cal-{family_id}/overwrite.ics",
            headers=auth,
        )
        assert get_after.status_code == 404

    def test_concurrent_put_same_href_does_not_500(self, dav_app, seeded):
        """Two threads racing on the same href must not both commit and
        must not surface a 500. The write lock serializes them; either
        both succeed (with one overwriting the other) or the second
        surfaces as a deterministic 4xx from the unique-constraint
        fallback path."""
        import concurrent.futures

        token, family_id = seeded
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Content-Type": "text/calendar",
        }

        def make_ics(suffix: str) -> str:
            return (
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
                f"BEGIN:VEVENT\r\nUID:race-{suffix}@example.com\r\n"
                "DTSTAMP:20260101T000000Z\r\n"
                "DTSTART:20260801T100000Z\r\nDTEND:20260801T110000Z\r\n"
                f"SUMMARY:Race variant {suffix}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
            )

        def put(suffix: str):
            client = TestClient(dav_app)
            return client.put(
                f"/dav/{EMAIL}/cal-{family_id}/race.ics",
                headers=headers,
                content=make_ics(suffix),
            ).status_code

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            statuses = list(ex.map(put, ["a", "b", "c", "d"]))

        assert all(s in (201, 204) or 400 <= s < 500 for s in statuses), statuses
        assert any(s in (201, 204) for s in statuses), statuses
        with SessionLocal() as db:
            row = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id, CalendarEvent.dav_href == "race.ics").one()
            assert row.title in {f"Race variant {suffix}" for suffix in ("a", "b", "c", "d")}

    def test_put_rejects_invalid_ics(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Content-Type": "text/calendar",
        }
        # Missing SUMMARY -> ics_to_event_dicts rejects it.
        ics = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
            "BEGIN:VEVENT\r\nUID:bad@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\nDTSTART:20260601T120000Z\r\n"
            "END:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        put = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/bad.ics",
            headers=headers,
            content=ics,
        )
        # Radicale maps a ValueError from storage to a 4xx.
        assert 400 <= put.status_code < 500, put.text

    def test_vtodo_put_is_rejected_without_mutating_events(self, dav_app, seeded, caplog):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Content-Type": "text/calendar",
        }
        todo = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
            "BEGIN:VTODO\r\nUID:todo@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\nDUE:20260601T120000Z\r\n"
            "SUMMARY:Buy milk\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"
        )
        db = SessionLocal()
        try:
            before = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).count()
        finally:
            db.close()

        with caplog.at_level(logging.WARNING):
            put = client.put(
                f"/dav/{EMAIL}/cal-{family_id}/todo.ics",
                headers=headers,
                content=todo,
            )

        assert 400 <= put.status_code < 500, put.text
        assert "PUT" in caplog.text
        assert f"cal-{family_id}/todo.ics" in caplog.text
        assert "separate tribu task collection" in caplog.text.lower()
        assert "buy milk" not in caplog.text.lower()
        assert "todo@example.com" not in caplog.text.lower()
        db = SessionLocal()
        try:
            assert db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).count() == before
            assert (
                db.query(CalendarEvent)
                .filter(CalendarEvent.family_id == family_id, CalendarEvent.dav_href == "todo.ics")
                .first()
                is None
            )
        finally:
            db.close()

    def test_whole_collection_put_is_rejected_without_mutation(self, dav_app, seeded, caplog):
        token, family_id = seeded
        client = TestClient(dav_app)
        headers = {
            "Authorization": dav_basic(EMAIL, token),
            "Content-Type": "text/calendar",
        }
        replacement = (
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
            "BEGIN:VEVENT\r\nUID:replacement@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\n"
            "DTSTART:20260601T120000Z\r\nDTEND:20260601T130000Z\r\n"
            "SUMMARY:Replacement event\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        db = SessionLocal()
        try:
            before = [
                (event.id, event.title, event.dav_href)
                for event in db.query(CalendarEvent)
                .filter(CalendarEvent.family_id == family_id)
                .order_by(CalendarEvent.id)
                .all()
            ]
        finally:
            db.close()

        with caplog.at_level(logging.WARNING):
            put = client.put(
                f"/dav/{EMAIL}/cal-{family_id}/",
                headers=headers,
                content=replacement,
            )

        assert 400 <= put.status_code < 500, put.text
        assert "PUT" in caplog.text
        assert f"cal-{family_id}" in caplog.text
        assert "managed by Tribu" in caplog.text
        db = SessionLocal()
        try:
            after = [
                (event.id, event.title, event.dav_href)
                for event in db.query(CalendarEvent)
                .filter(CalendarEvent.family_id == family_id)
                .order_by(CalendarEvent.id)
                .all()
            ]
        finally:
            db.close()
        assert after == before

    def test_collection_delete_is_rejected_without_mutation(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        db = SessionLocal()
        try:
            before = db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).count()
        finally:
            db.close()

        delete = client.request("DELETE", f"/dav/{EMAIL}/cal-{family_id}/", headers=auth)

        assert 400 <= delete.status_code < 500, delete.text
        db = SessionLocal()
        try:
            assert db.query(CalendarEvent).filter(CalendarEvent.family_id == family_id).count() == before
        finally:
            db.close()


def _seeded_ids(family_id: int) -> tuple[int, int]:
    """Return ``(user_id, team_sync_event_id)`` for the seeded fixture."""
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == EMAIL).one()
        ev = (
            db.query(CalendarEvent)
            .filter(CalendarEvent.family_id == family_id, CalendarEvent.title == "Team sync")
            .one()
        )
        return user.id, ev.id
    finally:
        db.close()


def _attendee_list(vevent):
    value = vevent.get("attendee")
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


class TestMembershipFingerprint:
    def test_separator_characters_in_names_cannot_collide(self):
        from app.dav.caldav_storage import _membership_fingerprint

        # A display name containing the old separator characters must not
        # serialize to the same fingerprint as a two-member family.
        tricky = _membership_fingerprint({1: "A,2=B"})
        two_members = _membership_fingerprint({1: "A", 2: "B"})
        assert tricky != two_members

    def test_equivalent_mappings_share_a_stable_fingerprint(self):
        from app.dav.caldav_storage import _membership_fingerprint

        ordered = _membership_fingerprint({1: "Änna", 2: "Ben"})
        reversed_insertion = _membership_fingerprint({2: "Ben", 1: "Änna"})
        assert ordered == reversed_insertion


class TestCalDAVMemberProjection:
    """Discussion #438: assigned members, category, and color must be
    visible to CalDAV clients without letting lossy clients erase them."""

    def test_event_get_emits_member_attendees_category_and_color(self, dav_app, seeded):
        from icalendar import Calendar

        token, family_id = seeded
        user_id, event_id = _seeded_ids(family_id)
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}

        resp = client.get(
            f"/dav/{EMAIL}/cal-{family_id}/tribu-event-{event_id}.ics",
            headers=auth,
        )
        assert resp.status_code == 200, resp.text
        (vevent,) = [c for c in Calendar.from_ical(resp.text).walk("VEVENT")]

        (attendee,) = _attendee_list(vevent)
        assert str(attendee) == f"mailto:user-{user_id}@tribu.invalid"
        assert str(attendee.params["CN"]) == "CalDAV User"
        assert str(attendee.params["X-TRIBU-USER-ID"]) == str(user_id)

        cats = vevent.get("categories")
        assert [str(c) for c in cats.cats] == ["Sport, Outdoor"]
        assert str(vevent.get("X-TRIBU-COLOR")) == "#ff0000"

        # Privacy: the member's real login email must never appear in
        # calendar data, and we do not emit ORGANIZER or lossy COLOR.
        assert EMAIL not in resp.text
        assert "ORGANIZER" not in resp.text
        assert vevent.get("COLOR") is None

    def test_lossy_put_preserves_assignment_category_and_color(self, dav_app, seeded):
        """A phone client that never saw ATTENDEE/CATEGORIES/X-TRIBU-COLOR
        PUTs the event back without them; Tribu's fields must survive and
        the following GET must re-emit them."""
        token, family_id = seeded
        user_id, _ = _seeded_ids(family_id)
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        put_headers = {**auth, "Content-Type": "text/calendar"}

        def phone_ics(summary: str) -> str:
            return (
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Phone//EN\r\n"
                "BEGIN:VEVENT\r\nUID:phone-lossy@example.com\r\n"
                "DTSTAMP:20260101T000000Z\r\n"
                "DTSTART:20260901T100000Z\r\nDTEND:20260901T110000Z\r\n"
                f"SUMMARY:{summary}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
            )

        put1 = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/phone-lossy.ics",
            headers=put_headers,
            content=phone_ics("Doctor"),
        )
        assert put1.status_code in (201, 204), put1.text

        # The family assigns the event in the Tribu UI.
        db = SessionLocal()
        try:
            ev = (
                db.query(CalendarEvent)
                .filter(CalendarEvent.family_id == family_id, CalendarEvent.dav_href == "phone-lossy.ics")
                .one()
            )
            ev.assigned_to = [user_id]
            ev.category = "Health"
            ev.color = "#00ff00"
            db.commit()
            event_pk = ev.id
        finally:
            db.close()

        # Phone-like lossy overwrite: only the summary changed.
        put2 = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/phone-lossy.ics",
            headers=put_headers,
            content=phone_ics("Doctor (moved)"),
        )
        assert put2.status_code in (201, 204), put2.text

        db = SessionLocal()
        try:
            ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_pk).one()
            assert ev.title == "Doctor (moved)"
            assert ev.assigned_to == [user_id]
            assert ev.category == "Health"
            assert ev.color == "#00ff00"
        finally:
            db.close()

        get = client.get(f"/dav/{EMAIL}/cal-{family_id}/phone-lossy.ics", headers=auth)
        assert get.status_code == 200, get.text
        assert "Doctor (moved)" in get.text
        assert f"mailto:user-{user_id}@tribu.invalid" in get.text
        assert "CATEGORIES:Health" in get.text
        assert "X-TRIBU-COLOR:#00ff00" in get.text

    def test_ctag_changes_after_member_rename_and_membership_change(self, dav_app, seeded):
        """Member renames/additions change emitted ATTENDEE content without
        touching any event row, so the collection ctag must change too.
        Radicale derives the ctag from the sync token over the served
        events, so the join needs an event assigned to everyone, which
        lists each member."""
        token, family_id = seeded
        with SessionLocal() as db:
            db.query(CalendarEvent).filter(
                CalendarEvent.family_id == family_id, CalendarEvent.title == "Picnic"
            ).update({"assigned_to": "all"})
            db.commit()
        client = TestClient(dav_app)
        headers = {"Authorization": dav_basic(EMAIL, token)}

        ctag_initial = _fetch_ctag(client, headers, family_id)

        db = SessionLocal()
        try:
            user = db.query(User).filter(User.email == EMAIL).one()
            user.display_name = "CalDAV User (renamed)"
            db.commit()
        finally:
            db.close()

        ctag_after_rename = _fetch_ctag(client, headers, family_id)
        assert ctag_after_rename != ctag_initial

        with SessionLocal() as db:
            add_member(db, "dav-caldav-second@example.com", scopes=None, family_id=family_id, role="member", display_name="Second Member")
            db.commit()

        ctag_after_join = _fetch_ctag(client, headers, family_id)
        assert ctag_after_join not in (ctag_initial, ctag_after_rename)

    def test_collection_serialize_has_no_per_event_member_queries(self, dav_app, seeded):
        """The member mapping must be preloaded once per collection
        operation, not looked up per event (N+1)."""
        from typing import cast

        from sqlalchemy import event as sa_event

        from app.database import engine
        from app.dav.caldav_storage import CalendarCollection, Storage

        token, family_id = seeded
        coll = CalendarCollection(cast(Storage, None), EMAIL, family_id, "CalDAV Family")

        statements: list[str] = []

        def record(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        sa_event.listen(engine, "before_cursor_execute", record)
        try:
            ics = coll.serialize()
        finally:
            sa_event.remove(engine, "before_cursor_execute", record)

        # Both seeded events serialize with member context...
        assert ics.count("BEGIN:VEVENT") == 2
        # ...from exactly one event query and at most one member query.
        event_queries = [s for s in statements if "calendar_events" in s]
        member_queries = [s for s in statements if "users" in s]
        assert len(event_queries) == 1, statements
        assert len(member_queries) <= 1, statements


class TestCalDAVChangedOccurrences:
    """A resource is a series plus the occurrences it changes (RECURRENCE-ID)."""

    SERIES = (
        "BEGIN:VEVENT\r\nUID:series@example.com\r\n"
        "DTSTAMP:20260101T000000Z\r\n"
        "DTSTART:20260805T180000\r\nDTEND:20260805T190000\r\n"
        "RRULE:FREQ=WEEKLY\r\n"
        "SUMMARY:Choir\r\nEND:VEVENT\r\n"
    )
    CHANGED = (
        "BEGIN:VEVENT\r\nUID:series@example.com\r\n"
        "DTSTAMP:20260101T000000Z\r\n"
        "RECURRENCE-ID:20260812T180000\r\n"
        "DTSTART:20260813T180000\r\nDTEND:20260813T190000\r\n"
        "SUMMARY:Choir (moved)\r\nEND:VEVENT\r\n"
    )

    @staticmethod
    def _calendar(*vevents: str) -> str:
        return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n" + "".join(vevents) + "END:VCALENDAR\r\n"

    @staticmethod
    def _rows(family_id: int) -> list[CalendarEvent]:
        db = SessionLocal()
        try:
            return (
                db.query(CalendarEvent)
                .filter(CalendarEvent.family_id == family_id, CalendarEvent.ical_uid == "series@example.com")
                .order_by(CalendarEvent.id)
                .all()
            )
        finally:
            db.close()

    def _put(self, client, token, family_id, ics):
        resp = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/choir.ics",
            headers={"Authorization": dav_basic(EMAIL, token), "Content-Type": "text/calendar"},
            content=ics,
        )
        assert resp.status_code in (201, 204), resp.text

    def test_put_stores_and_serves_the_changed_occurrence(self, dav_app, seeded):
        from datetime import datetime

        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}

        self._put(client, token, family_id, self._calendar(self.SERIES, self.CHANGED))

        rows = self._rows(family_id)
        assert [(r.title, r.recurrence_id, r.dav_href) for r in rows] == [
            ("Choir", None, "choir.ics"),
            ("Choir (moved)", datetime(2026, 8, 12, 18, 0), None),
        ]
        get = client.get(f"/dav/{EMAIL}/cal-{family_id}/choir.ics", headers=auth)
        assert get.status_code == 200, get.text
        assert get.text.count("BEGIN:VEVENT") == 2
        changed = next(component for component in Calendar.from_ical(get.text).walk("VEVENT") if component.get("RECURRENCE-ID"))
        assert changed["RECURRENCE-ID"].dt.strftime("%Y%m%dT%H%M%S") == "20260812T180000"
        listing = _propfind(client, f"/dav/{EMAIL}/cal-{family_id}/", headers=auth, depth="1")
        assert listing.text.count("choir.ics") == 1
        assert f"tribu-event-{rows[1].id}.ics" not in listing.text

    def test_put_without_the_occurrence_restores_it_and_delete_removes_all(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        self._put(client, token, family_id, self._calendar(self.SERIES, self.CHANGED))
        assert [r.title for r in self._rows(family_id)] == ["Choir", "Choir (moved)"]

        self._put(client, token, family_id, self._calendar(self.SERIES))
        assert [r.title for r in self._rows(family_id)] == ["Choir"]

        self._put(client, token, family_id, self._calendar(self.SERIES, self.CHANGED))
        assert [r.title for r in self._rows(family_id)] == ["Choir", "Choir (moved)"]
        delete = client.request(
            "DELETE",
            f"/dav/{EMAIL}/cal-{family_id}/choir.ics",
            headers={"Authorization": dav_basic(EMAIL, token)},
        )
        assert delete.status_code in (200, 204), delete.text
        assert self._rows(family_id) == []

    def test_put_keeps_a_change_to_all_following_occurrences(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        from_now_on = (
            "BEGIN:VEVENT\r\nUID:series@example.com\r\n"
            "DTSTAMP:20260101T000000Z\r\n"
            "RECURRENCE-ID;RANGE=THISANDFUTURE:20260819T180000\r\n"
            "DTSTART:20260820T190000\r\nDTEND:20260820T200000\r\n"
            "SUMMARY:Choir (Thursdays)\r\nEND:VEVENT\r\n"
        )
        series = self.SERIES.replace("RRULE:FREQ=WEEKLY\r\n", "RRULE:FREQ=WEEKLY;BYDAY=WE,FR\r\n")

        self._put(client, token, family_id, self._calendar(series, from_now_on))

        rows = self._rows(family_id)
        assert [(r.title, r.recurrence, r.recurrence_weekdays) for r in rows] == [
            ("Choir", "weekly", [2, 4]),
            ("Choir (Thursdays)", "weekly", [3, 5]),
        ]
        get = client.get(f"/dav/{EMAIL}/cal-{family_id}/choir.ics", headers={"Authorization": dav_basic(EMAIL, token)})
        changed = next(component for component in Calendar.from_ical(get.text).walk("VEVENT") if component.get("RECURRENCE-ID"))
        assert changed["RECURRENCE-ID"].dt.strftime("%Y%m%dT%H%M%S") == "20260819T180000"
        assert changed["RECURRENCE-ID"].params["RANGE"] == "THISANDFUTURE"
        assert get.text.count("RRULE:") == 1

    def test_changed_occurrence_uid_cannot_hijack_another_resource(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        self._put(client, token, family_id, self._calendar(self.SERIES, self.CHANGED))

        resp = client.put(
            f"/dav/{EMAIL}/cal-{family_id}/other.ics",
            headers={"Authorization": dav_basic(EMAIL, token), "Content-Type": "text/calendar"},
            content=self._calendar(self.CHANGED),
        )

        assert 400 <= resp.status_code < 500
        rows = self._rows(family_id)
        assert [r.title for r in rows] == ["Choir", "Choir (moved)"]
        assert rows[0].dav_href == "choir.ics"

    def test_local_single_occurrence_edit_uses_stable_uid_in_single_caldav_resource(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        with SessionLocal() as db:
            picnic_id = (
                db.query(CalendarEvent.id)
                .filter(CalendarEvent.family_id == family_id, CalendarEvent.title == "Picnic")
                .scalar()
            )
        moved = client.patch(
            f"/calendar/events/{picnic_id}",
            headers={"Authorization": f"Bearer {token}"},
            json={"occurrence_start": "2027-05-10T00:00:00", "location": "Lake"},
        )
        assert moved.status_code == 200, moved.text
        dav_headers = {"Authorization": dav_basic(EMAIL, token)}
        get = client.get(f"/dav/{EMAIL}/cal-{family_id}/tribu-event-{picnic_id}.ics", headers=dav_headers)
        vevents = list(Calendar.from_ical(get.text).walk("VEVENT"))
        assert len(vevents) == 2
        assert {str(v["UID"]) for v in vevents} == {f"tribu-event-{picnic_id}@tribu.local"}
        assert str(next(v for v in vevents if v.get("RECURRENCE-ID"))["LOCATION"]) == "Lake"
        listing = _propfind(client, f"/dav/{EMAIL}/cal-{family_id}/", headers=dav_headers, depth="1")
        assert listing.text.count(f"tribu-event-{picnic_id}.ics") == 1
        assert f"tribu-event-{moved.json()['id']}.ics" not in listing.text


def _event_ics(uid: str, title: str, extra: str = "") -> str:
    return (
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n"
        f"BEGIN:VEVENT\r\nUID:{uid}\r\nDTSTAMP:20260101T000000Z\r\n"
        "DTSTART:20261020T100000\r\nDTEND:20261020T110000\r\n"
        f"SUMMARY:{title}\r\n{extra}END:VEVENT\r\nEND:VCALENDAR\r\n"
    )


def _sync_report(client, path, auth, token=""):
    body = (
        '<sync-collection xmlns="DAV:">'
        f"<sync-token>{token}</sync-token><sync-level>1</sync-level>"
        "<prop><getetag/></prop></sync-collection>"
    )
    resp = client.request(
        "REPORT", path, headers={**auth, "Depth": "1", "Content-Type": "application/xml"}, content=body
    )
    responses = re.findall(r"<response><href>([^<]*)</href>(.*?)</response>", resp.text, re.S)
    # A removed member carries its own 404 status instead of a propstat; an ETag may contain "404" too.
    changes = {
        href.rsplit("/", 1)[-1]: ("gone" if rest.startswith("<status>HTTP/1.1 404") else "changed")
        for href, rest in responses
    }
    new_token = re.search(r"<sync-token>([^<]*)</sync-token>", resp.text)
    return resp.status_code, changes, new_token.group(1) if new_token else None


class TestCalDAVIncrementalSync:
    def test_a_sync_token_returns_only_what_changed(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        collection = f"/dav/{EMAIL}/cal-{family_id}/"
        put = {**auth, "Content-Type": "text/calendar"}
        for uid in ("keep", "edit", "drop"):
            assert client.put(f"{collection}sync-{uid}.ics", headers=put, content=_event_ics(f"sync-{uid}", uid)).status_code in (201, 204)

        status, changes, first = _sync_report(client, collection, auth)
        assert status == 207 and first
        assert {"sync-keep.ics", "sync-edit.ics", "sync-drop.ics"} <= set(changes)

        status, changes, same = _sync_report(client, collection, auth, first)
        assert status == 207 and changes == {} and same == first

        client.put(f"{collection}sync-edit.ics", headers=put, content=_event_ics("sync-edit", "edited"))
        client.request("DELETE", f"{collection}sync-drop.ics", headers=auth)
        client.put(f"{collection}sync-new.ics", headers=put, content=_event_ics("sync-new", "new"))
        status, changes, _ = _sync_report(client, collection, auth, first)
        assert status == 207
        assert changes == {"sync-edit.ics": "changed", "sync-drop.ics": "gone", "sync-new.ics": "changed"}

    def test_an_unknown_token_asks_for_a_full_sync(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        status, _, _ = _sync_report(client, f"/dav/{EMAIL}/cal-{family_id}/", auth, "http://radicale.org/ns/sync/unknown")
        assert status == 403


class TestCalDAVKeepsClientProperties:
    def test_alarms_and_links_survive_a_tribu_edit(self, dav_app, seeded):
        token, family_id = seeded
        client = TestClient(dav_app)
        auth = {"Authorization": dav_basic(EMAIL, token)}
        path = f"/dav/{EMAIL}/cal-{family_id}/with-alarm.ics"
        extra = (
            "URL:https://example.com/course\r\nTRANSP:TRANSPARENT\r\n"
            "X-TRIBU-COLOR:#ff0000\r\n"
            "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT30M\r\nDESCRIPTION:Reminder\r\nEND:VALARM\r\n"
        )
        assert client.put(path, headers={**auth, "Content-Type": "text/calendar"}, content=_event_ics("with-alarm", "Course", extra)).status_code in (201, 204)

        db = SessionLocal()
        try:
            row = db.query(CalendarEvent).filter(CalendarEvent.ical_uid == "with-alarm").one()
            row.title = "Course (renamed in Tribu)"
            db.commit()
        finally:
            db.close()

        served = client.get(path, headers=auth).text
        assert "SUMMARY:Course (renamed in Tribu)" in served
        assert "BEGIN:VALARM" in served and "TRIGGER:-PT30M" in served
        assert "URL:https://example.com/course" in served
        assert "TRANSP:TRANSPARENT" in served
        # Tribu's reserved properties never come from a client.
        assert "#ff0000" not in served
