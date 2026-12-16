"""Tests for the manual ICS subscription URL endpoint.

The endpoint fetches an external ``.ics`` URL and stores its events as
``source_type="subscription"``. Repeated calls with the same URL refresh
the same rows (matched by VEVENT UID); rows owned by another source
are never overwritten.
"""

from datetime import timedelta
import socket

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event as sa_event

from app.core.calendar_subscriptions import IcsSubscriptionError, fetch_ics_text
from app.core.clock import local_wall_now, utcnow
from app.main import app
from app.models import CalendarEvent, CalendarSubscription, CalendarSubscriptionSync, Notification
from app.modules import calendar_router
from tests.calendar_feed_support import (
    events_with_uid,
    ics_event,
    patch_ics_fetch,
    refuse_fetch,
    seed_calendar_admin,
    seed_calendar_event,
)
from tests.support import TestSession, add_member, auth, engine, seed_member


pytestmark = pytest.mark.usefixtures("app_db")

client = TestClient(app)


# --- URL safety -------------------------------------------------------------


class TestUrlSafety:
    def test_rejects_non_http_scheme(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        called = refuse_fetch(monkeypatch)
        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": "file:///etc/passwd"},
            headers=auth(token),
        )
        assert resp.status_code == 400, resp.text
        assert called["hit"] is False
        body = resp.json()
        text = repr(body)
        # Should not leak parser/network internals.
        assert "Traceback" not in text
        assert "/etc/passwd" not in text

    def test_rejects_blank_url(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        patch_ics_fetch(monkeypatch, lambda url, **kw: "")
        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": "   "},
            headers=auth(token),
        )
        assert resp.status_code == 400, resp.text


    def test_fetch_rejects_hosts_resolving_to_private_addresses(self, monkeypatch):
        def _private_addrinfo(host, port, type=0):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port or 443))]

        monkeypatch.setattr(socket, "getaddrinfo", _private_addrinfo)

        with pytest.raises(IcsSubscriptionError, match="not allowed"):
            fetch_ics_text("https://feed.example.com/holidays.ics")

    @pytest.mark.parametrize("resolved_ip", ["10.0.0.8", "100.100.100.200", "fec0::1"])
    def test_fetch_rejects_non_public_hosts_before_socket_connect(self, monkeypatch, resolved_ip):
        calls = {"connected": False}

        def _private_addrinfo(host, port, type=0):
            if ":" in resolved_ip:
                return [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", (resolved_ip, port or 443, 0, 0))]
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (resolved_ip, port or 443))]

        class _Socket:
            def __init__(self, *args, **kwargs):
                pass
            def settimeout(self, timeout):
                pass
            def connect(self, sockaddr):
                calls["connected"] = True
            def close(self):
                pass

        monkeypatch.setattr(socket, "getaddrinfo", _private_addrinfo)
        monkeypatch.setattr(socket, "socket", _Socket)

        with pytest.raises(IcsSubscriptionError, match="not allowed"):
            fetch_ics_text("https://feed.example.com/holidays.ics")
        assert calls["connected"] is False


    def test_fetch_allows_private_hosts_with_explicit_opt_in(self, monkeypatch):
        calls = {"connected": False}

        def _private_addrinfo(host, port, type=0):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.20", port or 80))]

        class _Socket:
            def __init__(self, *args, **kwargs):
                pass
            def settimeout(self, timeout):
                pass
            def connect(self, sockaddr):
                calls["connected"] = True
                raise OSError("stop before network I/O")
            def close(self):
                pass

        monkeypatch.setattr(socket, "getaddrinfo", _private_addrinfo)
        monkeypatch.setattr(socket, "socket", _Socket)

        with pytest.raises(IcsSubscriptionError, match="unreachable"):
            fetch_ics_text("http://calendar.lan/family.ics", allow_private_networks=True)
        assert calls["connected"] is True

    def test_fetch_private_host_env_opt_in(self, monkeypatch):
        from app.core import calendar_subscriptions as sub_mod

        def _private_addrinfo(host, port, type=0):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", port or 80))]

        monkeypatch.setenv("SUBSCRIPTIONS_ALLOW_PRIVATE_NETWORKS", "true")
        monkeypatch.setattr(socket, "getaddrinfo", _private_addrinfo)
        monkeypatch.setattr(socket, "socket", lambda *a, **kw: (_ for _ in ()).throw(OSError("stop")))

        with pytest.raises(IcsSubscriptionError, match="unreachable"):
            sub_mod.fetch_ics_text("http://calendar.lan/family.ics")

    def test_fetch_rejects_all_resolved_addresses_when_none_are_public(self, monkeypatch):
        def _addrinfo(host, port, type=0):
            return [
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("100.100.100.200", port or 443)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port or 443)),
            ]

        monkeypatch.setattr(socket, "getaddrinfo", _addrinfo)

        with pytest.raises(IcsSubscriptionError, match="not allowed"):
            fetch_ics_text("https://feed.example.com/holidays.ics")

    def test_malformed_url_returns_safe_400(self):
        token, family_id = seed_calendar_admin()
        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": "https://[::1/holidays.ics"},
            headers=auth(token),
        )
        assert resp.status_code == 400, resp.text
        assert "Traceback" not in resp.text


# --- Successful subscription ------------------------------------------------


class TestSubscribeCreates:
    def test_first_fetch_creates_subscription_rows(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        patch_ics_fetch(monkeypatch, lambda url, **kw: ics_event("evt-1@feed.example.com", summary="Holiday"))

        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/holidays.ics",
                "source_name": "Public Holidays",
            },
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "ok"
        assert body["created"] == 1
        assert body["updated"] == 0
        assert body["skipped"] == 0
        assert body["errors"] == []

        [row] = events_with_uid(family_id, "evt-1@feed.example.com")
        assert row.source_type == "subscription"
        assert row.source_url == "https://feed.example.com/holidays.ics"
        assert row.source_name == "Public Holidays"
        assert row.last_synced_at is not None
        assert row.sync_status == "ok"

    def test_default_source_name_uses_hostname_when_omitted(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        patch_ics_fetch(monkeypatch, lambda url, **kw: ics_event("evt-2@feed.example.com"))

        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/holidays.ics",
            },
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text

        [row] = events_with_uid(family_id, "evt-2@feed.example.com")
        # When no source_name was provided we fall back to a label
        # derived from the URL so the UI can still show provenance.
        assert row.source_name == "feed.example.com"


# --- Refresh / re-subscription ---------------------------------------------


class TestSubscribeRefresh:
    def test_refresh_updates_existing_subscription_row(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        ics_v1 = ics_event("evt-1@feed.example.com", summary="Holiday")
        ics_v2 = ics_event("evt-1@feed.example.com", summary="Holiday (renamed)")

        url = "https://feed.example.com/holidays.ics"

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_v1)
        first = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": url, "source_name": "Holidays"},
            headers=auth(token),
        )
        assert first.status_code == 200, first.text
        assert first.json()["created"] == 1

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_v2)
        second = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": url, "source_name": "Holidays"},
            headers=auth(token),
        )
        assert second.status_code == 200, second.text
        body = second.json()
        assert body["created"] == 0
        assert body["updated"] == 1

        rows = events_with_uid(family_id, "evt-1@feed.example.com")
        assert len(rows) == 1
        assert rows[0].title == "Holiday (renamed)"
        assert rows[0].source_type == "subscription"
        assert rows[0].source_url == url

    def test_refresh_does_not_overwrite_local_event(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        seed_calendar_event(family_id, "Local copy", "shared@example.com", source_type="local")

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("shared@example.com", summary="External"))
        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/holidays.ics",
                "source_name": "Holidays",
            },
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["created"] == 0
        assert body["updated"] == 0
        assert body["skipped"] == 1
        assert body["errors"]
        assert "non-subscription" in body["errors"][0]["error"] or "not owned" in body["errors"][0]["error"]

        [row] = events_with_uid(family_id, "shared@example.com")
        assert row.title == "Local copy"
        assert row.source_type == "local"

    def test_refresh_does_not_overwrite_subscription_from_different_url(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        url_a = "https://feed-a.example.com/cal.ics"
        url_b = "https://feed-b.example.com/cal.ics"

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("dup@example.com", summary="From A"))
        first = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": url_a, "source_name": "Feed A"},
            headers=auth(token),
        )
        assert first.status_code == 200
        assert first.json()["created"] == 1

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("dup@example.com", summary="From B"))
        second = client.post(
            "/calendar/events/subscribe-ics",
            json={"family_id": family_id, "source_url": url_b, "source_name": "Feed B"},
            headers=auth(token),
        )
        assert second.status_code == 200, second.text
        body = second.json()
        assert body["created"] == 0
        assert body["updated"] == 0
        assert body["skipped"] == 1

        [row] = events_with_uid(family_id, "dup@example.com")
        assert row.title == "From A"
        assert row.source_url == url_a


# --- Network / parser failure ----------------------------------------------


class TestFetchFailureSafe:
    def test_fetch_failure_returns_user_safe_400_no_traceback(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        def _boom(url, **kw):
            raise IcsSubscriptionError("could not fetch")

        patch_ics_fetch(monkeypatch, _boom)

        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/holidays.ics",
                "source_name": "Holidays",
            },
            headers=auth(token),
        )
        assert resp.status_code == 400, resp.text
        text = resp.text
        assert "Traceback" not in text

    def test_unexpected_exception_does_not_leak_to_user(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        def _boom(url, **kw):
            raise RuntimeError("internal proxy host unreachable: 10.0.0.5:8080")

        patch_ics_fetch(monkeypatch, _boom)

        resp = client.post(
            "/calendar/events/subscribe-ics",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/holidays.ics",
            },
            headers=auth(token),
        )
        assert resp.status_code == 400, resp.text
        text = resp.text
        assert "10.0.0.5" not in text
        assert "Traceback" not in text



class TestManagedSubscriptions:
    def test_create_persists_feed_status_and_sync_history(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        patch_ics_fetch(monkeypatch, lambda url, **kw: ics_event("managed-1@feed.example.com", summary="Practice"))

        resp = client.post(
            "/calendar/subscriptions",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/team.ics",
                "source_name": "Team",
            },
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["name"] == "Team"
        assert body["source_url"] == "https://feed.example.com/team.ics"
        assert body["last_sync_status"] == "success"
        assert body["last_created"] == 1
        assert body["last_updated"] == 0
        assert body["last_skipped"] == 0
        assert body["sync_history"][0]["status"] == "success"

        db = TestSession()
        try:
            subscription = db.query(CalendarSubscription).one()
            assert subscription.name == "Team"
            event = db.query(CalendarEvent).filter(CalendarEvent.ical_uid == "managed-1@feed.example.com").one()
            assert event.subscription_id == subscription.id
            assert event.source_type == "subscription"
            assert db.query(CalendarSubscriptionSync).count() == 1
        finally:
            db.close()

    def test_list_refresh_and_delete_managed_subscription(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        url = "https://feed.example.com/team.ics"

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("managed-refresh@feed.example.com", summary="Practice"))
        first = client.post(
            "/calendar/subscriptions",
            json={"family_id": family_id, "source_url": url, "source_name": "Team"},
            headers=auth(token),
        )
        assert first.status_code == 200, first.text
        subscription_id = first.json()["id"]

        listed = client.get(f"/calendar/subscriptions?family_id={family_id}", headers=auth(token))
        assert listed.status_code == 200, listed.text
        assert listed.json()[0]["id"] == subscription_id

        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("managed-refresh@feed.example.com", summary="Practice updated"))
        refreshed = client.post(f"/calendar/subscriptions/{subscription_id}/refresh", headers=auth(token))
        assert refreshed.status_code == 200, refreshed.text
        assert refreshed.json()["last_updated"] == 1

        deleted = client.delete(f"/calendar/subscriptions/{subscription_id}", headers=auth(token))
        assert deleted.status_code == 200, deleted.text

        db = TestSession()
        try:
            assert db.query(CalendarSubscription).count() == 0
            event = db.query(CalendarEvent).filter(CalendarEvent.ical_uid == "managed-refresh@feed.example.com").one()
            assert event.title == "Practice updated"
            assert event.subscription_id is None
            assert event.source_type == "subscription"
        finally:
            db.close()

    def test_managed_refresh_failure_records_safe_status(self, monkeypatch):
        token, family_id = seed_calendar_admin()

        def _boom(url, **kw):
            raise RuntimeError("internal host 10.1.2.3 failed")

        patch_ics_fetch(monkeypatch, _boom)
        resp = client.post(
            "/calendar/subscriptions",
            json={"family_id": family_id, "source_url": "https://feed.example.com/bad.ics"},
            headers=auth(token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["last_sync_status"] == "failed"
        assert body["last_sync_error"] == "Could not fetch subscription URL"
        assert "10.1.2.3" not in resp.text
        assert body["sync_history"][0]["status"] == "failed"


class TestSubscriptionColors:
    @pytest.fixture
    def managed_subscription(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("sub-color@feed.example.com"))
        resp = client.post(
            "/calendar/subscriptions",
            json={"family_id": family_id, "source_url": "https://feed.example.com/sub.ics", "source_name": "Team"},
            headers=auth(token),
        )
        return token, family_id, resp.json()["id"]

    def test_create_upsert_patch_reset_and_cache_invalidation(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        url = "https://feed.example.com/team.ics"
        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("color-1@feed.example.com", summary="Practice"))
        invalidated: list[str] = []
        monkeypatch.setattr(calendar_router.cache, "invalidate_pattern", invalidated.append)
        dash_key = f"tribu:dashboard:{family_id}:*"

        def post_sub(**extra):
            return client.post(
                "/calendar/subscriptions",
                json={"family_id": family_id, "source_url": url, **extra},
                headers=auth(token),
            )

        created = post_sub(source_name="Team", color="#71A4DC")
        assert created.status_code == 200, created.text
        sub_id = created.json()["id"]
        assert created.json()["color"] == "#71a4dc"
        assert client.get(f"/calendar/subscriptions?family_id={family_id}", headers=auth(token)).json()[0]["color"] == "#71a4dc"

        # Upsert without color keeps it; changed color invalidates once (even with updated events or fetch failure).
        assert post_sub(source_name="Team").json()["color"] == "#71a4dc"
        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event("color-1@feed.example.com", summary="Practice 2"))
        invalidated.clear()
        assert post_sub(color="#759C5D").json()["color"] == "#759c5d"
        assert invalidated == [dash_key]

        patch_ics_fetch(monkeypatch, lambda u, **kw: (_ for _ in ()).throw(IcsSubscriptionError("offline")))
        invalidated.clear()
        assert post_sub(color=None).json()["color"] is None
        assert invalidated == [dash_key]

        # PATCH updates and resets without refetching, and rejects empty payload.
        called = refuse_fetch(monkeypatch)
        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={}, headers=auth(token)).status_code == 422
        for sent, expected in (("#D67E70", "#d67e70"), (None, None)):
            invalidated.clear()
            resp = client.patch(f"/calendar/subscriptions/{sub_id}", json={"color": sent}, headers=auth(token))
            assert resp.status_code == 200 and resp.json()["color"] == expected
            assert invalidated == [dash_key]
        assert called["hit"] is False

        invalidated.clear()
        assert client.delete(f"/calendar/subscriptions/{sub_id}", headers=auth(token)).status_code == 200
        assert invalidated == [dash_key]

    @pytest.mark.parametrize("bad_color", ["", "   ", " #71a4dc ", "red", "#123", "#1234567", "#gggggg", "url(https://evil.example)"])
    def test_rejects_invalid_color_format(self, monkeypatch, managed_subscription, bad_color):
        token, family_id, sub_id = managed_subscription
        refuse_fetch(monkeypatch)
        assert client.post(
            "/calendar/subscriptions",
            json={"family_id": family_id, "source_url": "https://feed.example.com/other.ics", "color": bad_color},
            headers=auth(token),
        ).status_code == 422
        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"color": bad_color}, headers=auth(token)).status_code == 422

    @pytest.mark.parametrize("actor", ["child", "outsider", "read_only"])
    def test_patch_enforces_family_adult_and_scope(self, managed_subscription, actor):
        _, family_id, sub_id = managed_subscription
        opts = {
            "child": {"family_id": family_id, "is_adult": False, "scopes": "calendar:read,calendar:write"},
            "outsider": {"scopes": "calendar:read,calendar:write"},
            "read_only": {"family_id": family_id, "is_adult": True, "scopes": "calendar:read"},
        }[actor]
        other = seed_member(**opts)
        for payload in ({"color": "#71a4dc"}, {"name": "Other"}):
            assert client.patch(f"/calendar/subscriptions/{sub_id}", json=payload, headers=other.headers).status_code == 403

    @pytest.mark.parametrize("bad_name", ["", "   ", None, "x" * 201])
    def test_rejects_invalid_name(self, managed_subscription, bad_name):
        token, family_id, sub_id = managed_subscription
        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"name": bad_name}, headers=auth(token)).status_code == 422
        assert events_with_uid(family_id, "sub-color@feed.example.com")[0].source_name == "Team"

    def test_rename_updates_only_own_events_without_fetching(self, monkeypatch, managed_subscription):
        token, family_id, sub_id = managed_subscription
        seed_calendar_event(family_id, "Imported", "other@example.com", source_type="import", source_name="Other Feed")
        called = refuse_fetch(monkeypatch)
        max_name = "A" * 200
        resp = client.patch(f"/calendar/subscriptions/{sub_id}", json={"name": max_name, "color": "#71a4dc"}, headers=auth(token))
        assert resp.status_code == 200 and (resp.json()["name"], resp.json()["color"]) == (max_name, "#71a4dc")
        assert called["hit"] is False
        assert events_with_uid(family_id, "sub-color@feed.example.com")[0].source_name == max_name
        assert events_with_uid(family_id, "other@example.com")[0].source_name == "Other Feed"

    def test_patch_unknown_subscription_returns_404(self):
        token, _ = seed_calendar_admin()
        assert client.patch("/calendar/subscriptions/999999", json={"color": "#71a4dc"}, headers=auth(token)).status_code == 404

    def test_resolves_feed_color_with_priority_and_without_n_plus_one(self, monkeypatch):
        token, family_id = seed_calendar_admin()
        uids = ("single@feed.example.com", "series@feed.example.com", "own@feed.example.com")
        patch_ics_fetch(monkeypatch, lambda u, **kw: ics_event(*uids))
        sub_id = client.post(
            "/calendar/subscriptions",
            json={
                "family_id": family_id,
                "source_url": "https://feed.example.com/club.ics",
                "source_name": "Sports Club",
                "color": "#71a4dc",
            },
            headers=auth(token),
        ).json()["id"]

        start = (local_wall_now(utcnow()) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
        # Feed color is never copied into calendar_events; configure upcoming single, series, and own-colored events.
        with TestSession() as db:
            by_uid = {row.ical_uid: row for row in db.query(CalendarEvent).filter(CalendarEvent.subscription_id == sub_id)}
            assert set(by_uid) == set(uids) and all(row.color is None for row in by_uid.values())
            for offset, (uid, title) in enumerate(zip(uids, ("Single Feed", "Weekly Feed", "Own Color Feed"))):
                by_uid[uid].title = title
                by_uid[uid].starts_at = start + timedelta(days=offset)
                by_uid[uid].ends_at = by_uid[uid].starts_at + timedelta(hours=1)
            by_uid["series@feed.example.com"].recurrence = "weekly"
            by_uid["own@feed.example.com"].color = "#d67e70"
            db.commit()

        range_qs = (
            f"family_id={family_id}"
            f"&range_start={(start - timedelta(hours=1)).isoformat()}"
            f"&range_end={(start + timedelta(days=12)).isoformat()}"
        )

        def check_views(expected_feed_color: str | None, expected_name: str = "Sports Club") -> list[dict]:
            sub_selects: list[str] = []

            def _track(conn, cursor, statement, parameters, context, executemany):
                low = statement.lower()
                if "from calendar_subscriptions" in low and "join" not in low:
                    sub_selects.append(statement)

            sa_event.listen(engine, "before_cursor_execute", _track)
            try:
                plain = client.get(f"/calendar/events?family_id={family_id}", headers=auth(token)).json()["items"]
                ranged = client.get(f"/calendar/events?{range_qs}", headers=auth(token)).json()["items"]
                dash = client.get(f"/dashboard/summary?family_id={family_id}", headers=auth(token)).json()["next_events"]
            finally:
                sa_event.remove(engine, "before_cursor_execute", _track)

            assert sub_selects == []
            for items in (plain, ranged, dash):
                assert {e["title"] for e in items} == {"Single Feed", "Weekly Feed", "Own Color Feed"}
                assert {e["color"] for e in items if e["title"] != "Own Color Feed"} == {expected_feed_color}
                assert {e["color"] for e in items if e["title"] == "Own Color Feed"} == {"#d67e70"}
                assert all(e["source_name"] == expected_name for e in items)
            return ranged

        ranged = check_views("#71a4dc")
        assert len([e for e in ranged if e["title"] == "Weekly Feed"]) >= 2

        called = refuse_fetch(monkeypatch)
        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"color": "#759c5d"}, headers=auth(token)).status_code == 200
        check_views("#759c5d")
        with TestSession() as db:
            assert all(row.color is None for row in db.query(CalendarEvent).filter(CalendarEvent.ical_uid != "own@feed.example.com"))

        invalidated: list[str] = []
        monkeypatch.setattr(calendar_router.cache, "invalidate_pattern", invalidated.append)
        renamed = client.patch(f"/calendar/subscriptions/{sub_id}", json={"name": "  Varsity Club  "}, headers=auth(token))
        assert renamed.status_code == 200 and (renamed.json()["name"], renamed.json()["color"]) == ("Varsity Club", "#759c5d")
        assert invalidated == [f"tribu:dashboard:{family_id}:*"] and called["hit"] is False
        check_views("#759c5d", "Varsity Club")
        invalidated.clear()
        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"name": "Varsity Club"}, headers=auth(token)).status_code == 200
        assert invalidated == []

        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"color": None}, headers=auth(token)).status_code == 200
        check_views(None, "Varsity Club")

        assert client.patch(f"/calendar/subscriptions/{sub_id}", json={"color": "#759c5d"}, headers=auth(token)).status_code == 200
        assert client.delete(f"/calendar/subscriptions/{sub_id}", headers=auth(token)).status_code == 200
        check_views(None, "Varsity Club")


# --- Size limits set by the instance admin (#662) ----------------------------


def test_imports_feeds_and_previews_report_events_above_the_limit(monkeypatch):
    monkeypatch.setenv("ICS_MAX_EVENTS", "2")
    token, family_id = seed_calendar_admin()
    three = ics_event(*(f"cap-{i}@feed.example.com" for i in range(3)))
    patch_ics_fetch(monkeypatch, lambda url, **kw: three)
    feed = {"family_id": family_id, "source_url": "https://feed.example.com/big.ics"}

    preview = client.post("/calendar/events/subscribe-ics/preview", json=feed, headers=auth(token)).json()
    assert (preview["would_create"], preview["would_skip"]) == (2, 1)
    assert preview["errors"][-1]["error"] == "Only the first 2 events would be processed"
    synced = client.post("/calendar/subscriptions", json=feed, headers=auth(token)).json()
    assert (synced["last_created"], synced["last_skipped"], synced["last_sync_error"]) == (2, 1, "Only the first 2 events were processed")
    imported = client.post(
        "/calendar/events/import-ics",
        json={"family_id": family_id, "ics_text": ics_event(*(f"file-{i}@example.com" for i in range(3)))},
        headers=auth(token),
    ).json()
    assert (imported["created"], imported["skipped"]) == (2, 1)
    assert imported["errors"][-1]["error"] == "Only the first 2 events were processed"


def test_fetch_refuses_a_feed_above_the_byte_limit(monkeypatch):
    import http.server
    import threading

    class _Feed(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(feed)

        def log_message(self, *args):
            pass

    feed = b"x" * (64 * 1024 + 5)  # more than one read chunk
    server = http.server.HTTPServer(("127.0.0.1", 0), _Feed)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/feed.ics"
    try:
        monkeypatch.setenv("ICS_FEED_MAX_BYTES", str(len(feed)))
        assert fetch_ics_text(url, allow_private_networks=True) == feed.decode()
        monkeypatch.setenv("ICS_FEED_MAX_BYTES", str(len(feed) - 1))
        with pytest.raises(IcsSubscriptionError, match=f"exceeds {len(feed) - 1} bytes"):
            fetch_ics_text(url, allow_private_networks=True)
    finally:
        server.shutdown()
        server.server_close()


# --- Feed event assignment & write restrictions (#677 PR 3) -----------------


class TestFeedEventAssignment:
    @pytest.mark.parametrize("source_type", ["import", "subscription"])
    @pytest.mark.parametrize("patch_body", [
        {"title": "Renamed"},
        {"starts_at": "2026-03-11T09:00:00"},
        {"ends_at": None},
        {"description": "Changed"},
        {"location": "Gym"},
        {"all_day": True},
        {"recurrence": "weekly"},
        {"recurrence_end": None},
        {"recurrence_weekdays": [0]},
        {"color": "#759c5d"},
        {"category": "School"},
        {"icon": "soccer"},
        {"assigned_to": "all", "title": "Mixed"},
        {"remind_only_creator": True, "color": "#759c5d"},
    ])
    def test_rejects_core_and_mixed_patches(self, source_type, patch_body):
        adult = seed_member(scopes="calendar:read,calendar:write")
        uid = f"ro-{source_type}@example.com"
        seed_calendar_event(adult.family_id, "School trip", uid, source_type=source_type)
        [row] = events_with_uid(adult.family_id, uid)

        resp = client.patch(f"/calendar/events/{row.id}", json=patch_body, headers=adult.headers)
        assert resp.status_code == 400, resp.text
        assert resp.json()["detail"]["code"] == "EVENT_EXTERNAL_READONLY"
        [after] = events_with_uid(adult.family_id, uid)
        assert (after.title, after.assigned_to, after.remind_only_creator, after.color) == ("School trip", None, False, None)
        with TestSession() as db:
            assert db.query(Notification).count() == 0

    @pytest.mark.parametrize("source_type", ["import", "subscription"])
    def test_permissions_validation_notification_clear_and_sync_preserve(self, monkeypatch, source_type):
        with TestSession() as db:
            adult = add_member(db, scopes="calendar:read,calendar:write", display_name="Anna")
            partner = add_member(db, family_id=adult.family_id, scopes="calendar:read,calendar:write", display_name="Ben")
            child = add_member(db, family_id=adult.family_id, scopes="calendar:read,calendar:write", is_adult=False, display_name="Lena")
            outsider = add_member(db, scopes="calendar:read,calendar:write", display_name="Other")
            db.commit()
        uid = f"assign-{source_type}@example.com"
        if source_type == "subscription":
            patch_ics_fetch(monkeypatch, lambda url, **kw: ics_event(uid, summary="School trip"))
            sub_id = client.post(
                "/calendar/subscriptions",
                json={"family_id": adult.family_id, "source_url": "https://feed.example.com/assign.ics", "source_name": "School"},
                headers=adult.headers,
            ).json()["id"]
        else:
            assert client.post(
                "/calendar/events/import-ics",
                json={"family_id": adult.family_id, "ics_text": ics_event(uid, summary="School trip"), "source_name": "School"},
                headers=adult.headers,
            ).status_code == 200
            sub_id = None
        [row] = events_with_uid(adult.family_id, uid)

        # Child forbidden; non-family assignee rejected without mutating or notifying.
        assert client.patch(f"/calendar/events/{row.id}", json={"assigned_to": [child.user_id]}, headers=child.headers).json()["detail"]["code"] == "ADULT_REQUIRED"
        bad = client.patch(f"/calendar/events/{row.id}", json={"assigned_to": [outsider.user_id]}, headers=adult.headers)
        assert bad.status_code == 400 and bad.json()["detail"]["code"] == "ASSIGNEE_NOT_FAMILY_MEMBER"
        assert events_with_uid(adult.family_id, uid)[0].assigned_to is None

        # Adult assigns; partner gets notification (not actor); sync/reimport preserves assignment.
        ok = client.patch(f"/calendar/events/{row.id}", json={"assigned_to": [adult.user_id, partner.user_id]}, headers=adult.headers)
        assert ok.status_code == 200 and ok.json()["assigned_to"] == [adult.user_id, partner.user_id]
        with TestSession() as db:
            assert [n.user_id for n in db.query(Notification).filter(Notification.type == "event_assigned").all()] == [partner.user_id]

        if source_type == "subscription":
            patch_ics_fetch(monkeypatch, lambda url, **kw: ics_event(uid, summary="School trip (updated)"))
            assert client.post(f"/calendar/subscriptions/{sub_id}/refresh", headers=adult.headers).status_code == 200
        else:
            assert client.post(
                "/calendar/events/import-ics",
                json={"family_id": adult.family_id, "ics_text": ics_event(uid, summary="School trip (updated)"), "source_name": "School"},
                headers=adult.headers,
            ).status_code == 200
        [synced] = events_with_uid(adult.family_id, uid)
        assert (synced.title, synced.assigned_to) == ("School trip (updated)", [adult.user_id, partner.user_id])

        # Clearing via [] works without extra notifications.
        cleared = client.patch(f"/calendar/events/{row.id}", json={"assigned_to": []}, headers=adult.headers)
        assert cleared.status_code == 200 and cleared.json()["assigned_to"] == []
        with TestSession() as db:
            assert db.query(Notification).filter(Notification.type == "event_assigned").count() == 1
