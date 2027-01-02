"""Integration tests for shared-home display devices (issue #172).

Covers:
- Admin can create + list display devices; plaintext token only returned once.
- Non-admin family members are rejected on create/list/revoke.
- A display token authenticates ``/display/me`` and ``/display/dashboard``.
- A display token CANNOT reach user-facing routes (``/auth/me``, ``/families/me``).
- Revocation makes subsequent display calls fail.
- The display dashboard never leaks member emails.
"""

import json as json_module

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text

from app.main import app
from app.models import FamilyBirthday, Membership, User
from tests.support import TestSession, auth, engine, seed_member

pytestmark = pytest.mark.usefixtures("app_db")

client = TestClient(app)


# ---------------------------------------------------------------------------
# Seed helpers
# ---------------------------------------------------------------------------


def _seed_member_with_pat(
    suffix: str,
    *,
    role: str,
    is_adult: bool,
    scopes: str = "*",
    family_id: int | None = None,
    email: str | None = None,
    profile_image: str | None = None,
    color: str | None = None,
) -> tuple[str, int, int]:
    """Seed a user + family + membership + PAT. Returns (token, user_id, family_id)."""
    member = seed_member(
        email or f"display-{suffix}@example.com",
        scopes=scopes,
        family_id=family_id,
        family_name=f"Family {suffix}",
        role=role,
        is_adult=is_adult,
        display_name=f"User {suffix}",
        # The display serves the derived small size; seed it as that.
        user_fields={"profile_image": profile_image, "profile_image_small": profile_image},
        color=color,
    )
    return member.token, member.user_id, member.family_id


# ---------------------------------------------------------------------------
# Admin CRUD
# ---------------------------------------------------------------------------


class TestAdminCreateAndList:
    def test_admin_can_create_and_token_is_returned_once(self):
        admin_token, _, family_id = _seed_member_with_pat("admin1", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Kitchen Tablet"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["token"].startswith("tribu_display_")
        assert body["device"]["family_id"] == family_id
        assert body["device"]["name"] == "Kitchen Tablet"
        assert body["device"]["revoked_at"] is None

        # Listing must NOT contain the plaintext token.
        list_resp = client.get(
            f"/families/{family_id}/display-devices",
            headers=auth(admin_token),
        )
        assert list_resp.status_code == 200
        items = list_resp.json()
        assert len(items) == 1
        assert "token" not in items[0]
        assert "token_hash" not in items[0]
        assert "token_lookup" not in items[0]

    def test_non_admin_member_cannot_create(self):
        member_token, _, family_id = _seed_member_with_pat(
            "member1", role="member", is_adult=True
        )
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hallway Frame"},
            headers=auth(member_token),
        )
        assert resp.status_code == 403
        assert "ADMIN_REQUIRED" in resp.text

    def test_non_admin_member_cannot_list(self):
        member_token, _, family_id = _seed_member_with_pat(
            "member2", role="member", is_adult=True
        )
        resp = client.get(
            f"/families/{family_id}/display-devices",
            headers=auth(member_token),
        )
        assert resp.status_code == 403

    def test_outsider_cannot_list(self):
        # A different family's admin must not be able to read this one.
        _, _, family_a = _seed_member_with_pat("admA", role="admin", is_adult=True)
        outsider_token, _, _ = _seed_member_with_pat("admB", role="admin", is_adult=True)
        resp = client.get(
            f"/families/{family_a}/display-devices",
            headers=auth(outsider_token),
        )
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# Display token authentication boundary
# ---------------------------------------------------------------------------


def _mint_display_token(family_id: int, name: str = "Test Display") -> str:
    admin_token, _, _ = _seed_member_with_pat(
        f"adminmint-{name.replace(' ', '_')}-{family_id}",
        role="admin",
        is_adult=True,
        family_id=family_id,
    )
    resp = client.post(
        f"/families/{family_id}/display-devices",
        json={"name": name},
        headers=auth(admin_token),
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["token"]


class TestDisplayRuntime:
    def test_display_me_with_display_token_returns_identity(self):
        _, _, family_id = _seed_member_with_pat("dispOwner1", role="admin", is_adult=True)
        token = _mint_display_token(family_id, "Kitchen")

        resp = client.get("/display/me", headers=auth(token))
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["family_id"] == family_id
        assert body["name"] == "Kitchen"
        assert "email" not in body

    def test_display_dashboard_excludes_member_emails(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "dashAdmin",
            role="admin",
            is_adult=True,
            email="secret-admin@example.com",
        )
        # Add a second member whose email must also not leak.
        _seed_member_with_pat(
            "dashKid",
            role="member",
            is_adult=False,
            family_id=family_id,
            email="secret-kid@example.com",
        )

        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Living Room"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        display_token = resp.json()["token"]

        dash = client.get("/display/dashboard", headers=auth(display_token))
        assert dash.status_code == 200, dash.text
        body = dash.json()
        assert body["family_id"] == family_id
        assert body["device_name"] == "Living Room"

        # No email field on any member, and no email value anywhere.
        member_keys = {k for m in body["members"] for k in m.keys()}
        assert "email" not in member_keys
        raw = dash.text
        assert "secret-admin@example.com" not in raw
        assert "secret-kid@example.com" not in raw

    def test_display_dashboard_member_fields_are_display_safe_with_avatar(self):
        """Only display_name + color + profile_image. No user_id, is_adult, role, email."""
        avatar = "data:image/png;base64,iVBORw0KGgo="
        admin_token, _, family_id = _seed_member_with_pat(
            "minAdmin", role="admin", is_adult=True, profile_image=avatar
        )
        _seed_member_with_pat(
            "minKid", role="member", is_adult=False, family_id=family_id
        )
        _seed_member_with_pat(
            "badAvatar",
            role="member",
            is_adult=False,
            family_id=family_id,
            profile_image="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        )

        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Wall"},
            headers=auth(admin_token),
        )
        token = resp.json()["token"]

        dash = client.get("/display/dashboard", headers=auth(token))
        assert dash.status_code == 200
        body = dash.json()
        assert body["members"], "expected at least one member"
        for m in body["members"]:
            assert set(m.keys()) == {"display_name", "color", "profile_image"}, m
        assert {m["display_name"]: m["profile_image"] for m in body["members"]} == {
            "User minAdmin": avatar, "User minKid": None, "User badAvatar": None,
        }
        assert "image/svg+xml" not in dash.text
        # Defensive: even if a future serializer leaks, the field
        # NAMES themselves must not appear in the JSON for a member.
        members_json = json_module.dumps(body["members"])
        for forbidden in ("user_id", "is_adult", "role", "email"):
            assert forbidden not in members_json, forbidden

    def test_display_dashboard_event_fields_are_display_safe(self):
        """Events must not expose user IDs, source URLs, or assignment metadata."""
        admin_token, admin_user_id, family_id = _seed_member_with_pat(
            "evAdmin", role="admin", is_adult=True
        )

        # Seed an event directly so we can prove the response strips
        # the personal/admin fields the underlying CalendarEvent has.
        from datetime import datetime, timedelta, timezone
        from app.models import CalendarEvent
        db = TestSession()
        future = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1)
        ev = CalendarEvent(
            family_id=family_id,
            title="Soccer practice",
            starts_at=future,
            ends_at=future + timedelta(hours=1),
            all_day=False,
            assigned_to=[admin_user_id],
            color="#7c3aed",
            category="sports",
            icon="soccer",
            created_by_user_id=admin_user_id,
            source_type="subscription",
            source_name="Coach Feed",
            source_url="https://leak.example.com/secret-feed.ics",
        )
        db.add(ev)
        db.commit()
        db.close()

        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hall"},
            headers=auth(admin_token),
        )
        token = resp.json()["token"]

        dash = client.get("/display/dashboard", headers=auth(token))
        assert dash.status_code == 200, dash.text
        body = dash.json()
        assert body["next_events"], "event should appear in dashboard"
        evt = body["next_events"][0]
        # Whitelist exactly the keys we expect.
        assert set(evt.keys()) == {
            "title", "starts_at", "ends_at", "all_day", "display_as_context",
            "occurrence_date", "color", "category", "icon", "participant_colors",
            "member_refs", "location",
        }, evt
        assert evt["icon"] == "soccer"
        # Defensive: forbidden fields must not appear in the event JSON.
        events_json = json_module.dumps(body["next_events"])
        for forbidden in (
            "id", "family_id", "created_by_user_id", "assigned_to",
            "source_url", "source_name", "source_type",
            "subscription_id", "imported_at", "last_synced_at",
            "sync_status", "is_recurring",
        ):
            assert forbidden not in events_json, forbidden
        # And the literal source_url must NEVER appear in the response.
        assert "leak.example.com" not in dash.text

    def test_display_dashboard_event_participant_colors_are_display_safe(self):
        """Expose only participant colors for assigned events, never user identifiers."""
        admin_token, admin_user_id, family_id = _seed_member_with_pat(
            "participantAdmin", role="admin", is_adult=True, color="#7c3aed"
        )
        _, kid_user_id, _ = _seed_member_with_pat(
            "participantKid",
            role="member",
            is_adult=False,
            family_id=family_id,
            color="#f43f5e",
        )
        _, invalid_color_user_id, _ = _seed_member_with_pat(
            "participantBadColor",
            role="member",
            is_adult=False,
            family_id=family_id,
            color="url(https://example.com/bad)",
        )
        _, outsider_user_id, _ = _seed_member_with_pat(
            "participantOutsider", role="member", is_adult=False, color="#10b981"
        )

        from datetime import datetime, timedelta, timezone
        from app.models import CalendarEvent

        db = TestSession()
        future = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1)
        db.add(CalendarEvent(
            family_id=family_id,
            title="Two kids practice",
            starts_at=future,
            ends_at=future + timedelta(hours=1),
            all_day=False,
            assigned_to=[admin_user_id, kid_user_id, invalid_color_user_id, outsider_user_id, 999999],
        ))
        db.add(CalendarEvent(
            family_id=family_id,
            title="Family dinner",
            starts_at=future + timedelta(hours=2),
            ends_at=future + timedelta(hours=3),
            all_day=False,
            assigned_to="all",
        ))
        db.add(CalendarEvent(
            family_id=family_id,
            title="General reminder",
            starts_at=future + timedelta(hours=4),
            ends_at=future + timedelta(hours=5),
            all_day=False,
            assigned_to=None,
        ))
        db.commit()
        db.close()

        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Kitchen"},
            headers=auth(admin_token),
        )
        token = resp.json()["token"]

        dash = client.get("/display/dashboard", headers=auth(token))
        assert dash.status_code == 200, dash.text
        events = {event["title"]: event for event in dash.json()["next_events"]}

        assert events["Two kids practice"]["participant_colors"] == ["#7c3aed", "#f43f5e"]
        assert events["Family dinner"]["participant_colors"] == ["#7c3aed", "#f43f5e"]
        assert events["General reminder"]["participant_colors"] == []

        events_json = json_module.dumps(dash.json()["next_events"])
        assert "assigned_to" not in events_json
        assert "user_id" not in events_json
        assert "#10b981" not in events_json
        assert "url(https://example.com/bad)" not in events_json


class TestDisplayTokenIsolation:
    """A display token must not unlock user-facing routes."""

    def test_display_token_rejected_on_auth_me(self):
        _, _, family_id = _seed_member_with_pat("isoAdm1", role="admin", is_adult=True)
        token = _mint_display_token(family_id, "Iso1")

        resp = client.get("/auth/me", headers=auth(token))
        # Either 401 (display tokens are explicitly refused) or 403 — but never 200.
        assert resp.status_code in (401, 403)

    def test_display_token_rejected_on_families_me(self):
        _, _, family_id = _seed_member_with_pat("isoAdm2", role="admin", is_adult=True)
        token = _mint_display_token(family_id, "Iso2")

        resp = client.get("/families/me", headers=auth(token))
        assert resp.status_code in (401, 403)

    def test_pat_rejected_on_display_endpoints(self):
        # A regular PAT must not impersonate a display device.
        admin_token, _, _ = _seed_member_with_pat(
            "patVsDisplay", role="admin", is_adult=True
        )
        resp = client.get("/display/me", headers=auth(admin_token))
        assert resp.status_code == 401

    def test_no_token_on_display_endpoints(self):
        resp = client.get("/display/me")
        assert resp.status_code == 401


# ---------------------------------------------------------------------------
# Revocation
# ---------------------------------------------------------------------------


class TestRevocation:
    def test_revoked_token_fails_display_endpoints(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "revAdm", role="admin", is_adult=True
        )
        create = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hallway"},
            headers=auth(admin_token),
        )
        assert create.status_code == 200
        display_token = create.json()["token"]
        device_id = create.json()["device"]["id"]

        # Sanity: works before revoke.
        ok = client.get("/display/me", headers=auth(display_token))
        assert ok.status_code == 200

        revoke = client.delete(
            f"/families/{family_id}/display-devices/{device_id}",
            headers=auth(admin_token),
        )
        assert revoke.status_code == 200
        assert revoke.json()["status"] == "revoked"

        denied = client.get("/display/me", headers=auth(display_token))
        assert denied.status_code == 401
        assert "DISPLAY_TOKEN_REVOKED" in denied.text

        # The DB row is still present (soft revoke) and surfaces a revoked_at.
        listed = client.get(
            f"/families/{family_id}/display-devices",
            headers=auth(admin_token),
        )
        assert listed.status_code == 200
        items = listed.json()
        assert len(items) == 1
        assert items[0]["revoked_at"] is not None

    def test_revoke_unknown_device_returns_404(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "rev404", role="admin", is_adult=True
        )
        resp = client.delete(
            f"/families/{family_id}/display-devices/9999",
            headers=auth(admin_token),
        )
        assert resp.status_code == 404
        assert "DISPLAY_DEVICE_NOT_FOUND" in resp.text

    def test_revoke_other_familys_device_returns_404(self):
        # Devices are family-scoped on revoke too; you can't reach across families.
        admin_a, _, family_a = _seed_member_with_pat("revFamA", role="admin", is_adult=True)
        admin_b, _, family_b = _seed_member_with_pat("revFamB", role="admin", is_adult=True)
        create = client.post(
            f"/families/{family_a}/display-devices",
            json={"name": "FamA Display"},
            headers=auth(admin_a),
        )
        device_id = create.json()["device"]["id"]
        # Admin B tries to revoke family A's device by addressing it under family B.
        cross = client.delete(
            f"/families/{family_b}/display-devices/{device_id}",
            headers=auth(admin_b),
        )
        assert cross.status_code == 404


class TestStageLayoutConfig:
    """Every display uses the rotating stage layout; configs are normalized server-side."""

    def test_new_device_gets_the_default_stage_layout(self):
        admin_token, _, family_id = _seed_member_with_pat("stageDefault", role="admin", is_adult=True)
        resp = client.post(f"/families/{family_id}/display-devices", json={"name": "Kitchen"}, headers=auth(admin_token))
        assert resp.status_code == 200, resp.text
        device = resp.json()["device"]
        assert device["layout_preset"] == "stage"
        assert device["refresh_interval_seconds"] == 60
        layout = device["layout_config"]
        assert layout["version"] == 2
        assert layout["zones"]["a"] == {"cards": ["dinner", "shopping", "weather"], "interval_seconds": 60}
        assert layout["zones"]["d"]["cards"] == ["people", "week"]
        assert layout["stagger"] is True and layout["skip_empty"] is True
        assert layout["day_parts"]["evening_start"] == "18:00"
        assert layout["language"] == "auto"
        assert layout["theme_mode"] == "auto"
        assert "night_dim" not in layout

    def test_admin_config_is_bounded_and_whitelisted(self):
        admin_token, _, family_id = _seed_member_with_pat("stageBounds", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={
                "name": "Hall",
                "display_mode": "eink",
                "refresh_interval_seconds": 60,
                "layout_preset": "hearth",
                "layout_config": {
                    "version": 2,
                    "zones": {
                        # Unknown, duplicate and wide-only cards are dropped from side zones.
                        "a": {"cards": ["weather", "weather", "iframe", "people", "stars"], "interval_seconds": 5},
                        # Side cards cannot move into the wide bottom zone.
                        "d": {"cards": ["dinner"], "interval_seconds": 9999},
                        "b": "not-a-zone",
                    },
                    "stagger": False,
                    "skip_empty": "yes",
                    "day_parts": {"morning_start": "06:15", "evening_start": "25:00"},
                    "eink_format": "large",
                    "language": "<script>",
                    "theme_mode": "dark",
                },
            },
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        device = resp.json()["device"]
        assert device["display_mode"] == "eink"
        assert device["refresh_interval_seconds"] == 300
        assert device["layout_preset"] == "stage"
        layout = device["layout_config"]
        assert layout["zones"]["a"] == {"cards": ["weather", "stars"], "interval_seconds": 15}
        assert layout["zones"]["b"]["cards"] == ["reminders", "school"]
        assert layout["zones"]["d"] == {"cards": ["people", "week"], "interval_seconds": 600}
        assert layout["stagger"] is False
        assert layout["skip_empty"] is True
        assert layout["day_parts"]["morning_start"] == "06:15"
        assert layout["day_parts"]["evening_start"] == "18:00"
        assert layout["eink_format"] == "large"
        assert layout["language"] == "auto"
        assert layout["theme_mode"] == "dark"

    def test_invalid_theme_mode_falls_back_to_auto(self):
        admin_token, _, family_id = _seed_member_with_pat("stageThemeInvalid", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={
                "name": "Hall",
                "layout_config": {"version": 2, "theme_mode": "purple"},
            },
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["device"]["layout_config"]["theme_mode"] == "auto"

    def test_legacy_night_dim_true_migrates_to_auto_theme(self):
        # Pre-theme_mode configs defaulted night_dim to True; that behaviour is "auto" now.
        admin_token, _, family_id = _seed_member_with_pat("stageLegacyDimOn", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hall", "layout_config": {"version": 2, "night_dim": True}},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["device"]["layout_config"]["theme_mode"] == "auto"

    def test_legacy_night_dim_false_migrates_to_light_theme(self):
        # Devices that had turned dimming off keep looking the same: always light.
        admin_token, _, family_id = _seed_member_with_pat("stageLegacyDimOff", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hall", "layout_config": {"version": 2, "night_dim": False}},
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["device"]["layout_config"]["theme_mode"] == "light"

    def test_night_dim_is_no_longer_a_stored_field(self):
        admin_token, _, family_id = _seed_member_with_pat("stageNoNightDim", role="admin", is_adult=True)
        resp = client.post(f"/families/{family_id}/display-devices", json={"name": "Kitchen", "layout_config": {"version": 2, "night_dim": True}}, headers=auth(admin_token))
        assert resp.status_code == 200, resp.text
        assert "night_dim" not in resp.json()["device"]["layout_config"]

    def test_retired_grid_layouts_reset_to_the_stage_default(self):
        admin_token, _, family_id = _seed_member_with_pat("stageLegacy", role="admin", is_adult=True)
        resp = client.post(
            f"/families/{family_id}/display-devices",
            json={
                "name": "Legacy",
                "layout_preset": "family_board",
                "layout_config": {"columns": 3, "rows": 3, "widgets": [{"type": "agenda", "x": 0, "y": 0, "w": 3, "h": 3}]},
            },
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        layout = resp.json()["device"]["layout_config"]
        assert "widgets" not in layout
        assert layout["zones"]["c"]["cards"] == ["soon", "stars"]

    def test_admin_can_update_display_config_without_reminting_token(self):
        admin_token, _, family_id = _seed_member_with_pat("cfgUpdate", role="admin", is_adult=True)
        create = client.post(f"/families/{family_id}/display-devices", json={"name": "Wall"}, headers=auth(admin_token))
        body = create.json()
        token = body["token"]
        device_id = body["device"]["id"]

        update = client.patch(
            f"/families/{family_id}/display-devices/{device_id}",
            json={"layout_config": {"version": 2, "zones": {"c": {"cards": ["birthdays"], "interval_seconds": 120}}}},
            headers=auth(admin_token),
        )
        assert update.status_code == 200, update.text
        assert "token" not in update.json()

        # Switching the mode keeps the stored rotation.
        mode = client.patch(
            f"/families/{family_id}/display-devices/{device_id}",
            json={"display_mode": "eink", "refresh_interval_seconds": 900},
            headers=auth(admin_token),
        )
        assert mode.status_code == 200, mode.text

        dash = client.get("/display/dashboard", headers=auth(token))
        assert dash.status_code == 200
        config = dash.json()["config"]
        assert config["display_mode"] == "eink"
        assert config["refresh_interval_seconds"] == 900
        assert config["layout_config"]["zones"]["c"] == {"cards": ["birthdays"], "interval_seconds": 120}
        assert "email" not in dash.text

    def test_non_admin_cannot_update_display_config(self):
        admin_token, _, family_id = _seed_member_with_pat("cfgAdmin", role="admin", is_adult=True)
        member_token, _, _ = _seed_member_with_pat("cfgMember", role="member", is_adult=True, family_id=family_id)
        create = client.post(f"/families/{family_id}/display-devices", json={"name": "Wall"}, headers=auth(admin_token))
        device_id = create.json()["device"]["id"]
        update = client.patch(
            f"/families/{family_id}/display-devices/{device_id}",
            json={"display_mode": "eink"},
            headers=auth(member_token),
        )
        assert update.status_code == 403


# ---------------------------------------------------------------------------
# School timetables
# ---------------------------------------------------------------------------


def _seed_child(family_id: int, suffix: str, *, color: str | None = None) -> int:
    return seed_member(
        f"school-child-{suffix}@example.com", scopes=None, family_id=family_id, is_adult=False, display_name=f"Child {suffix}", color=color,
    ).user_id


def _school_payload(family_id: int, child_ids: list[int], *, include_saturday: bool = False) -> dict:
    return {
        "family_id": family_id,
        "name": "Class 4b",
        "class_label": "4b",
        "include_saturday": include_saturday,
        "assigned_member_user_ids": child_ids,
        "periods": [
            {"position": 1, "label": "1", "start_time": "08:00", "end_time": "08:45", "kind": "lesson"},
            {"position": 2, "label": "Break", "start_time": "08:45", "end_time": "09:00", "kind": "break", "break_label": "Big break"},
            {"position": 3, "label": "2", "start_time": "09:00", "end_time": "09:45", "kind": "lesson"},
        ],
        "lessons": [
            {"weekday": weekday, "period_position": 1, "subject": "Math", "room": "A1", "teacher": "Ms Ada"}
            for weekday in range(1, 7 if include_saturday else 6)
        ],
    }


class TestSchoolTimetables:
    def test_adult_can_create_shared_class_timetable_for_twins(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "schoolAdmin", role="admin", is_adult=True, scopes="school_timetables:read,school_timetables:write"
        )
        child_a = _seed_child(family_id, "A", color="#7c3aed")
        child_b = _seed_child(family_id, "B", color="#f43f5e")

        resp = client.post(
            "/school-timetables",
            json=_school_payload(family_id, [child_a, child_b]),
            headers=auth(admin_token),
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["class_label"] == "4b"
        assert body["assigned_member_user_ids"] == [child_a, child_b]
        assert [m["display_name"] for m in body["assigned_members"]] == ["Child A", "Child B"]
        assert [p["kind"] for p in body["periods"]] == ["lesson", "break", "lesson"]

        listed = client.get(f"/school-timetables?family_id={family_id}", headers=auth(admin_token))
        assert listed.status_code == 200, listed.text
        assert listed.json()[0]["lessons"][0]["subject"] == "Math"

    def test_child_only_lists_own_assigned_plans_without_sibling_or_foreign_data(self):
        admin_token, _, family_a = _seed_member_with_pat("schoolScopeAdmA", role="admin", is_adult=True)
        leo_avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="
        mia_token, mia_id, _ = _seed_member_with_pat("schoolScopeMia", role="member", is_adult=False, family_id=family_a)
        _, leo_id, _ = _seed_member_with_pat(
            "schoolScopeLeo", role="member", is_adult=False, family_id=family_a, color="#f43f5e", profile_image=leo_avatar
        )
        unassigned_token, _, _ = _seed_member_with_pat("schoolScopeNone", role="member", is_adult=False, family_id=family_a)
        admin_b_token, _, family_b = _seed_member_with_pat("schoolScopeAdmB", role="admin", is_adult=True)
        _, _, family_c = _seed_member_with_pat("schoolScopeAdmC", role="admin", is_adult=True)
        with TestSession() as db:
            db.add(Membership(user_id=mia_id, family_id=family_b, role="member", is_adult=False))
            db.commit()

        for token, name, fam, members in [
            (admin_token, "Class 4b", family_a, [mia_id, leo_id]),
            (admin_token, "Music school", family_a, [mia_id]),
            (admin_token, "Leo only", family_a, [leo_id]),
            (admin_token, "Unassigned", family_a, []),
            (admin_b_token, "Family B", family_b, [mia_id]),
        ]:
            assert client.post("/school-timetables", json={**_school_payload(fam, members), "name": name}, headers=auth(token)).status_code == 200

        mia_plans = client.get(f"/school-timetables?family_id={family_a}", headers=auth(mia_token)).json()
        assert [p["name"] for p in mia_plans] == ["Class 4b", "Music school"]
        assert all(p["assigned_member_user_ids"] == [mia_id] for p in mia_plans)
        assert all([m["display_name"] for m in p["assigned_members"]] == ["User schoolScopeMia"] for p in mia_plans)
        rendered = json_module.dumps(mia_plans)
        for hidden in ("schoolScopeLeo", leo_avatar, "#f43f5e", "Family B"):
            assert hidden not in rendered

        assert client.get(f"/school-timetables?family_id={family_a}", headers=auth(unassigned_token)).json() == []
        assert client.get(f"/school-timetables?family_id={family_c}", headers=auth(mia_token)).status_code == 403
        assert client.post("/school-timetables", json=_school_payload(family_a, [mia_id]), headers=auth(mia_token)).status_code == 403

        adult_plans = client.get(f"/school-timetables?family_id={family_a}", headers=auth(admin_token)).json()
        assert [p["name"] for p in adult_plans] == ["Class 4b", "Leo only", "Music school", "Unassigned"]
        assert adult_plans[0]["assigned_member_user_ids"] == [mia_id, leo_id]
        assert adult_plans[0]["assigned_members"][1]["profile_image"] == leo_avatar

    def test_list_avoids_cartesian_join_for_assigned_member_avatars(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "schoolAvatarAdmin", role="admin", is_adult=True, scopes="school_timetables:read,school_timetables:write"
        )
        child_a = _seed_child(family_id, "AvatarA", color="#7c3aed")
        child_b = _seed_child(family_id, "AvatarB", color="#f43f5e")
        avatar = "data:image/png;base64,iVBORw0KGgo="
        db = TestSession()
        try:
            db.query(User).filter(User.id == child_a).update({User.profile_image: avatar, User.profile_image_small: avatar})
            db.commit()
        finally:
            db.close()

        created = client.post(
            "/school-timetables",
            json=_school_payload(family_id, [child_a, child_b], include_saturday=True),
            headers=auth(admin_token),
        )
        assert created.status_code == 200, created.text

        statements: list[str] = []

        def capture_statement(_conn, _cursor, statement, _parameters, _context, _executemany):
            statements.append(" ".join(statement.lower().split()))

        event.listen(engine, "before_cursor_execute", capture_statement)
        try:
            listed = client.get(f"/school-timetables?family_id={family_id}", headers=auth(admin_token))
        finally:
            event.remove(engine, "before_cursor_execute", capture_statement)

        assert listed.status_code == 200, listed.text
        body = listed.json()[0]
        profile_images = {member["display_name"]: member["profile_image"] for member in body["assigned_members"]}
        assert profile_images["Child AvatarA"] == avatar
        assert body["lessons"][0]["subject"] == "Math"
        assert not any(
            "join school_timetable_periods" in statement
            and "join school_timetable_lessons" in statement
            and "join users" in statement
            for statement in statements
        ), statements

    def test_list_skips_legacy_lessons_without_period_rows(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "schoolLegacyLesson", role="admin", is_adult=True, scopes="school_timetables:read,school_timetables:write"
        )
        child_id = _seed_child(family_id, "Legacy")

        created = client.post(
            "/school-timetables",
            json=_school_payload(family_id, [child_id]),
            headers=auth(admin_token),
        )
        assert created.status_code == 200, created.text
        original_lessons = created.json()["lessons"]
        lesson_id = original_lessons[0]["id"]

        db = TestSession()
        try:
            db.execute(text("PRAGMA foreign_keys=OFF"))
            db.execute(
                text("UPDATE school_timetable_lessons SET period_id = :period_id WHERE id = :lesson_id"),
                {"period_id": 999_999, "lesson_id": lesson_id},
            )
            db.commit()
        finally:
            db.rollback()
            db.execute(text("PRAGMA foreign_keys=ON"))
            db.close()

        listed = client.get(f"/school-timetables?family_id={family_id}", headers=auth(admin_token))
        assert listed.status_code == 200, listed.text
        assert {(lesson["id"], lesson["period_id"]) for lesson in listed.json()[0]["lessons"]} == {
            (lesson["id"], lesson["period_id"]) for lesson in original_lessons[1:]
        }

    def test_rejects_adult_members_as_child_assignments(self):
        admin_token, admin_user_id, family_id = _seed_member_with_pat(
            "schoolAdultAssignment", role="admin", is_adult=True, scopes="school_timetables:write"
        )
        payload = _school_payload(family_id, [admin_user_id])

        resp = client.post("/school-timetables", json=payload, headers=auth(admin_token))
        assert resp.status_code == 400
        assert "child family members" in resp.text

    def test_saturday_lessons_require_opt_in(self):
        admin_token, _, family_id = _seed_member_with_pat(
            "schoolSaturday", role="admin", is_adult=True, scopes="school_timetables:write"
        )
        child_id = _seed_child(family_id, "Saturday")
        payload = _school_payload(family_id, [child_id])
        payload["lessons"].append({"weekday": 6, "period_position": 1, "subject": "Club"})

        resp = client.post("/school-timetables", json=payload, headers=auth(admin_token))
        assert resp.status_code == 400
        assert "Saturday" in resp.text

    def test_display_dashboard_handles_leap_day_birthdays_in_common_years(self, monkeypatch):
        from datetime import date

        import app.modules.display_router as display_router

        admin_token, _, family_id = _seed_member_with_pat("leapAdmin", role="admin", is_adult=True)
        monkeypatch.setattr(display_router, "local_today", lambda: date(2026, 2, 10))
        db = TestSession()
        db.add(FamilyBirthday(family_id=family_id, person_name="Leap Kid", month=2, day=29))
        db.commit()
        db.close()
        resp = client.post(f"/families/{family_id}/display-devices", json={"name": "Hall"}, headers=auth(admin_token))
        display_token = resp.json()["token"]

        dash = client.get("/display/dashboard", headers=auth(display_token))

        assert dash.status_code == 200, dash.text
        assert dash.json()["upcoming_birthdays"] == [
            {"person_name": "Leap Kid", "occurs_on": "2026-02-28", "days_until": 18},
        ]

    def test_display_dashboard_includes_today_school_timetable_without_ids(self, monkeypatch):
        import app.modules.display_router as display_router
        from datetime import date

        monkeypatch.setattr(display_router, "local_today", lambda: date(2026, 4, 27))

        admin_token, _, family_id = _seed_member_with_pat("schoolDisplay", role="admin", is_adult=True)
        child_a = _seed_child(family_id, "TwinA", color="#7c3aed")
        child_b = _seed_child(family_id, "TwinB", color="#f43f5e")
        create = client.post(
            "/school-timetables",
            json=_school_payload(family_id, [child_a, child_b], include_saturday=True),
            headers=auth(admin_token),
        )
        assert create.status_code == 200, create.text
        token = _mint_display_token(family_id, "Kitchen School")
        statements: list[str] = []

        def record(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            resp = client.get("/display/dashboard", headers=auth(token))
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert resp.status_code == 200, resp.text
        # Periods, lessons and assignments load separately; joined together they
        # multiply into periods x lessons x assignments rows that each repeat
        # the child's profile image.
        assert not [
            statement for statement in statements
            if "school_timetable_lessons" in statement and "school_timetable_assignments" in statement
        ]
        body = resp.json()
        assert "today_school_timetables" in body
        rendered = json_module.dumps(body["today_school_timetables"])
        assert "Child TwinA" in rendered
        assert "Child TwinB" in rendered
        assert "Math" in rendered
        assert "Ms Ada" not in rendered
        assert "A1" not in rendered
        assert str(child_a) not in rendered
        assert "@example.com" not in rendered


    def test_a_display_can_show_one_timetable_in_full(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeek", role="admin", is_adult=True)
        child = _seed_child(family_id, "Week", color="#7c3aed")
        first = client.post("/school-timetables", json=_school_payload(family_id, [child]), headers=auth(admin_token))
        second = client.post(
            "/school-timetables",
            json={**_school_payload(family_id, []), "name": "Class 6a", "lessons": [
                {"weekday": 3, "period_position": 3, "subject": "Art", "room": "B2"},
            ]},
            headers=auth(admin_token),
        )
        assert first.status_code == 200 and second.status_code == 200
        created = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Kids room", "layout_config": {"version": 2, "arrangement": "timetable", "timetable_id": second.json()["id"]}},
            headers=auth(admin_token),
        )
        assert created.status_code == 200, created.text
        layout = created.json()["device"]["layout_config"]
        assert (layout["arrangement"], layout["timetable_id"]) == ("timetable", second.json()["id"])

        body = client.get("/display/dashboard", headers=auth(created.json()["token"])).json()
        assert len(body["school_weeks"]) == 1
        week = body["school_weeks"][0]
        assert week["name"] == "Class 6a"
        assert [period["position"] for period in week["periods"]] == [1, 2, 3]
        assert week["periods"][1]["kind"] == "break"
        assert week["lessons"] == [{"weekday": 3, "period_position": 3, "subject": "Art", "color": None}]
        rendered = json_module.dumps(week)
        assert "B2" not in rendered and "@example.com" not in rendered

    def test_timetable_content_falls_back_to_the_first_plan(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeekFallback", role="admin", is_adult=True)
        child = _seed_child(family_id, "Fallback", color="#7c3aed")
        client.post("/school-timetables", json=_school_payload(family_id, [child]), headers=auth(admin_token))
        created = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hall", "layout_config": {"version": 2, "content": "timetable", "timetable_id": 999999}},
            headers=auth(admin_token),
        )
        # The short-lived "content" setting still reads as the arrangement.
        assert created.json()["device"]["layout_config"]["arrangement"] == "timetable"
        body = client.get("/display/dashboard", headers=auth(created.json()["token"])).json()
        week = body["school_weeks"][0]
        assert week["name"] == "Class 4b"
        assert [child["display_name"] for child in week["children"]] == ["Child Fallback"]
        assert len(week["lessons"]) == 5

    def test_the_family_stage_does_not_carry_the_week(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeekStage", role="admin", is_adult=True)
        child = _seed_child(family_id, "StageWeek")
        created = client.post("/school-timetables", json=_school_payload(family_id, [child]), headers=auth(admin_token))
        assert created.status_code == 200
        token = _mint_display_token(family_id, "Stage only")
        assert client.get("/display/dashboard", headers=auth(token)).json()["school_weeks"] == []

    def test_a_large_bottom_zone_rotates_the_weeks_of_every_plan(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeekCard", role="admin", is_adult=True)
        child = _seed_child(family_id, "Card", color="#7c3aed")
        client.post("/school-timetables", json=_school_payload(family_id, [child]), headers=auth(admin_token))
        client.post("/school-timetables", json={**_school_payload(family_id, []), "name": "Class 6a"}, headers=auth(admin_token))
        created = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Kitchen", "layout_config": {
                "version": 2,
                "arrangement": "bottom_large",
                "zones": {"d": {"cards": ["week", "timetable"], "interval_seconds": 60}},
            }},
            headers=auth(admin_token),
        )
        layout = created.json()["device"]["layout_config"]
        assert layout["arrangement"] == "bottom_large"
        assert layout["zones"]["d"]["cards"] == ["week", "timetable"]
        body = client.get("/display/dashboard", headers=auth(created.json()["token"])).json()
        assert [week["name"] for week in body["school_weeks"]] == ["Class 4b", "Class 6a"]

    def test_a_pinned_timetable_brings_the_weeks_too(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeekPin", role="admin", is_adult=True)
        client.post("/school-timetables", json=_school_payload(family_id, []), headers=auth(admin_token))
        created = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Hall", "layout_config": {
                "version": 2,
                "arrangement": "bottom_large",
                "timetable_pin": {"enabled": True, "from": "06:45", "until": "25:00"},
            }},
            headers=auth(admin_token),
        )
        pin = created.json()["device"]["layout_config"]["timetable_pin"]
        assert pin == {"enabled": True, "from": "06:45", "until": "08:00"}
        body = client.get("/display/dashboard", headers=auth(created.json()["token"])).json()
        assert len(body["school_weeks"]) == 1

    def test_content_and_timetable_id_are_validated(self):
        admin_token, _, family_id = _seed_member_with_pat("schoolWeekValid", role="admin", is_adult=True)
        created = client.post(
            f"/families/{family_id}/display-devices",
            json={"name": "Odd", "layout_config": {"version": 2, "arrangement": "cinema", "timetable_id": "7", "timetable_pin": "yes"}},
            headers=auth(admin_token),
        )
        layout = created.json()["device"]["layout_config"]
        assert (layout["arrangement"], layout["timetable_id"]) == ("standard", None)
        assert layout["timetable_pin"]["enabled"] is False


# ---------------------------------------------------------------------------
# Stage dashboard data (Home Family Display 2.0)
# ---------------------------------------------------------------------------


def _seed_stage_family(suffix: str):
    """A family with events, meals, shopping, routines, tasks and rewards around today."""
    from datetime import datetime, time as dtime, timedelta, timezone
    from app.core.clock import local_today
    from app.models import (
        CalendarEvent, MealPlan, Reward, RewardCurrency, ShoppingItem, ShoppingList, Task, TokenTransaction,
    )

    admin_token, admin_id, family_id = _seed_member_with_pat(f"stage{suffix}", role="admin", is_adult=True)
    child_id = _seed_child(family_id, f"Stage{suffix}", color="#c26f80")
    today = local_today()
    at = lambda day, hour, minute=0: datetime.combine(day, dtime(hour, minute))
    tomorrow = today + timedelta(days=1)

    db = TestSession()
    db.add_all([
        CalendarEvent(family_id=family_id, title="Swimming", starts_at=at(today, 15), ends_at=at(today, 16),
                      assigned_to=[child_id], location="Pool", created_by_user_id=admin_id),
        CalendarEvent(family_id=family_id, title="Zoo trip", starts_at=at(tomorrow, 7, 15), ends_at=at(tomorrow, 14),
                      assigned_to="all", created_by_user_id=admin_id),
        CalendarEvent(family_id=family_id, title="Autumn break", starts_at=at(today + timedelta(days=10), 0),
                      ends_at=at(today + timedelta(days=15), 0), all_day=True, created_by_user_id=admin_id),
        CalendarEvent(family_id=family_id, title="Far away", starts_at=at(today + timedelta(days=90), 0),
                      all_day=True, created_by_user_id=admin_id),
        MealPlan(family_id=family_id, plan_date=today, slot="evening", meal_name="Pumpkin soup"),
        MealPlan(family_id=family_id, plan_date=today, slot="morning", meal_name="Porridge"),
        MealPlan(family_id=family_id, plan_date=tomorrow, slot="noon", meal_name="Pasta"),
        MealPlan(family_id=family_id, plan_date=today + timedelta(days=2), slot="noon", meal_name="Too late"),
    ])
    shopping = ShoppingList(family_id=family_id, name="Groceries")
    db.add(shopping)
    db.flush()
    db.add_all([
        ShoppingItem(list_id=shopping.id, name="Bread", position=2),
        ShoppingItem(list_id=shopping.id, name="Milk", spec="2 l", notes="Private note", position=1),
        ShoppingItem(list_id=shopping.id, name="Eggs", position=3, checked=True),
        ShoppingItem(list_id=shopping.id, name="Old", position=4, archived=True),
    ])
    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    db.add_all([
        Task(family_id=family_id, title="Brush teeth", recurrence="daily", due_date=at(today, 7),
             assigned_to_user_id=child_id, created_by_user_id=admin_id),
        Task(family_id=family_id, title="Pack bag", recurrence="daily", status="done", due_date=at(today, 7),
             completed_at=now_utc, assigned_to_user_id=child_id, created_by_user_id=admin_id),
        Task(family_id=family_id, title="Old routine", recurrence="daily", status="done", due_date=at(today, 7),
             completed_at=now_utc - timedelta(days=2), created_by_user_id=admin_id),
        Task(family_id=family_id, title="Bins out", due_date=at(today, 20), created_by_user_id=admin_id),
        Task(family_id=family_id, title="Sign letter", due_date=at(today - timedelta(days=1), 9), created_by_user_id=admin_id),
        Task(family_id=family_id, title="Call plumber", due_date=at(tomorrow, 9), created_by_user_id=admin_id),
        Task(family_id=family_id, title="Later", due_date=at(today + timedelta(days=3), 9), created_by_user_id=admin_id),
    ])
    currency = RewardCurrency(family_id=family_id, name="Stars", icon="star")
    db.add(currency)
    db.flush()
    db.add_all([
        Reward(family_id=family_id, currency_id=currency.id, name="Ice cream", cost=10),
        Reward(family_id=family_id, currency_id=currency.id, name="Cinema", cost=50),
        TokenTransaction(family_id=family_id, currency_id=currency.id, user_id=child_id, kind="earn", amount=12),
    ])
    db.commit()
    db.close()
    return admin_token, family_id, child_id


class TestStageDashboardData:
    def test_dashboard_contains_the_stage_cards_without_identifiers(self):
        from datetime import timedelta
        from app.core.clock import local_today

        admin_token, family_id, child_id = _seed_stage_family("Data")
        assert client.put("/nav/ui-preferences", json={"language": "de"}, headers=auth(admin_token)).status_code == 200
        token = _create_display(admin_token, family_id, "Stage Data").json()["token"]
        resp = client.get("/display/dashboard", headers=auth(token))
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["default_language"] == "de"
        names = [member["display_name"] for member in body["members"]]
        child_ref = names.index("Child StageData")

        assert body["generated_at"]
        assert body["time_format"] == "24h"
        swim = next(event for event in body["today_events"] if event["title"] == "Swimming")
        assert swim["member_refs"] == [child_ref]
        assert swim["location"] == "Pool"
        zoo = next(event for event in body["tomorrow_events"] if event["title"] == "Zoo trip")
        assert zoo["member_refs"] == list(range(len(names)))
        assert any(event["title"] == "Swimming" for event in body["week_events"])

        assert [(meal["slot"], meal["meal_name"]) for meal in body["meals"]] == [
            ("morning", "Porridge"), ("evening", "Pumpkin soup"), ("noon", "Pasta"),
        ]
        assert body["shopping"] == {"open_count": 2, "lists": [{"name": "Groceries", "open_count": 2, "items": ["Milk · 2 l", "Bread"]}]}

        routines = {routine["title"]: routine for routine in body["routines"]}
        assert set(routines) == {"Brush teeth", "Pack bag"}
        assert routines["Brush teeth"] == {"title": "Brush teeth", "done": False, "member_ref": child_ref}
        assert routines["Pack bag"]["done"] is True

        due = {task["title"]: task["due_state"] for task in body["due_tasks"]}
        assert due == {"Sign letter": "overdue", "Bins out": "today", "Call plumber": "tomorrow"}

        rewards = body["rewards"]
        assert rewards["currency_name"] == "Stars"
        assert rewards["members"] == [
            {"member_ref": child_ref, "balance": 12, "next_reward_name": "Cinema", "next_reward_cost": 50},
        ]
        assert body["countdowns"] == [
            {"title": "Autumn break", "starts_on": (local_today() + timedelta(days=10)).isoformat(), "days_until": 10},
        ]
        assert body["weather"] is None

        rendered = resp.text
        assert "@example.com" not in rendered
        assert f'"user_id"' not in rendered
        assert "created_by_user_id" not in rendered
        assert "Private note" not in rendered
        assert str(child_id) not in json_module.dumps(body["routines"])


def _forecast_payload():
    hours = [f"2026-09-29T{hour:02d}:00" for hour in range(24)] + [f"2026-09-30T{hour:02d}:00" for hour in range(24)]
    return {
        "current": {"time": "2026-09-29T07:15", "temperature_2m": 11.6, "weather_code": 2, "is_day": 0},
        "hourly": {
            "time": hours,
            "temperature_2m": [12.0] * 48,
            "weather_code": [2] * 48,
            "precipitation_probability": [10] * 16 + [70] * 32,
        },
        "daily": {
            "time": ["2026-09-29", "2026-09-30"],
            "weather_code": [61, 3],
            "temperature_2m_max": [19.4, 15.2],
            "temperature_2m_min": [8.6, 7.9],
            "precipitation_probability_max": [70, 20],
        },
    }


class TestDisplayWeather:
    @pytest.fixture(autouse=True)
    def _fresh_cache(self):
        from app.core import weather
        weather.clear_cache()
        yield
        weather.clear_cache()

    def test_admin_sets_place_and_display_shows_forecast(self, monkeypatch):
        from app.core import weather
        calls = []

        def fake_fetch(url, params):
            calls.append((url, params))
            return _forecast_payload()

        monkeypatch.setattr(weather, "_fetch_json", fake_fetch)
        admin_token, _, family_id = _seed_member_with_pat("wxSet", role="admin", is_adult=True)
        put = client.put(
            f"/families/{family_id}/weather-location",
            json={"name": "Hamburg", "latitude": 53.55, "longitude": 9.99},
            headers=auth(admin_token),
        )
        assert put.status_code == 200, put.text
        assert client.get(f"/families/{family_id}/weather-location", headers=auth(admin_token)).json()["name"] == "Hamburg"

        token = _mint_display_token(family_id, "Weather Wall")
        first = client.get("/display/dashboard", headers=auth(token)).json()["weather"]
        second = client.get("/display/dashboard", headers=auth(token)).json()["weather"]
        assert first == second
        assert len(calls) == 1, "forecast must be cached between display refreshes"
        assert calls[0][1]["latitude"] == "53.5500"
        assert first["location_name"] == "Hamburg"
        assert first["current_temperature"] == 12
        assert first["current_is_day"] is False
        assert first["today"] == {"date": "2026-09-29", "code": 61, "min": 9, "max": 19, "precipitation_probability": 70}
        assert first["rain_from"] == "16:00"
        assert first["hourly"][0]["time"] == "2026-09-29T07:00"
        assert len(first["hourly"]) == 16

        cleared = client.delete(f"/families/{family_id}/weather-location", headers=auth(admin_token))
        assert cleared.json() == {"name": None, "latitude": None, "longitude": None}
        assert client.get("/display/dashboard", headers=auth(token)).json()["weather"] is None

    def test_forecast_failure_keeps_the_display_working(self, monkeypatch):
        from app.core import weather

        def broken(url, params):
            raise OSError("offline")

        monkeypatch.setattr(weather, "_fetch_json", broken)
        admin_token, _, family_id = _seed_member_with_pat("wxFail", role="admin", is_adult=True)
        token = _mint_display_token(family_id, "Offline Wall")
        off = client.get("/display/dashboard", headers=auth(token))
        assert off.status_code == 200
        assert off.json()["weather"] is None
        assert off.json()["weather_configured"] is False

        client.put(
            f"/families/{family_id}/weather-location",
            json={"name": "Nowhere", "latitude": 1, "longitude": 2},
            headers=auth(admin_token),
        )
        resp = client.get("/display/dashboard", headers=auth(token))
        assert resp.status_code == 200
        assert resp.json()["weather"] is None
        assert resp.json()["weather_configured"] is True
        assert "latitude" not in resp.text and "longitude" not in resp.text

    def test_place_search_is_admin_only_and_reports_geocoder_errors(self, monkeypatch):
        from app.core import weather

        monkeypatch.setattr(weather, "_fetch_json", lambda url, params: {"results": [
            {"name": "Hamburg", "admin1": "Hamburg", "country": "Germany", "latitude": 53.55, "longitude": 9.99},
            {"name": "Broken", "latitude": None, "longitude": 1},
        ]})
        admin_token, _, family_id = _seed_member_with_pat("wxSearch", role="admin", is_adult=True)
        member_token, _, _ = _seed_member_with_pat("wxSearchMember", role="member", is_adult=True, family_id=family_id)
        found = client.get(f"/families/{family_id}/weather-location/search?q=Hamb&lang=de", headers=auth(admin_token))
        assert found.status_code == 200, found.text
        assert found.json() == [{"name": "Hamburg", "region": "Hamburg", "country": "Germany", "latitude": 53.55, "longitude": 9.99}]
        assert client.get(f"/families/{family_id}/weather-location/search?q=Hamb", headers=auth(member_token)).status_code == 403
        assert client.put(
            f"/families/{family_id}/weather-location",
            json={"name": "X", "latitude": 99, "longitude": 0},
            headers=auth(admin_token),
        ).status_code == 422

        def broken(url, params):
            raise OSError("down")

        monkeypatch.setattr(weather, "_fetch_json", broken)
        failed = client.get(f"/families/{family_id}/weather-location/search?q=Hamb", headers=auth(admin_token))
        assert failed.status_code == 502
        assert failed.json()["detail"]["code"] == "WEATHER_SEARCH_UNAVAILABLE"


# ---------------------------------------------------------------------------
# Member-scoped displays (discussion #706)
# ---------------------------------------------------------------------------


def _create_display(admin_token: str, family_id: int, name: str, **extra):
    return client.post(
        f"/families/{family_id}/display-devices",
        json={"name": name, **extra},
        headers=auth(admin_token),
    )


def _assert_display_unauthorized(token: str, *, expect_revoked_code: bool):
    for path in ("/display/me", "/display/dashboard"):
        resp = client.get(path, headers=auth(token))
        assert resp.status_code == 401, resp.text
        if expect_revoked_code:
            assert "DISPLAY_TOKEN_REVOKED" in resp.text


class TestMemberScopedDisplay:
    @pytest.mark.parametrize("foreign_family", [True, False])
    def test_create_rejects_non_family_member(self, foreign_family):
        admin_token, _, family_a = _seed_member_with_pat("msValA", role="admin", is_adult=True)
        _, foreign_user_id, _ = _seed_member_with_pat("msValB", role="admin", is_adult=True)
        target_id = foreign_user_id if foreign_family else 999999

        resp = _create_display(admin_token, family_a, "Bad Scope", member_user_id=target_id)
        assert resp.status_code in (400, 404), resp.text
        assert client.get(f"/families/{family_a}/display-devices", headers=auth(admin_token)).json() == []

    @pytest.mark.parametrize("initial_bound,patch_kind", [(True, "sibling"), (True, None), (False, "child")])
    def test_patch_cannot_change_member_binding(self, initial_bound, patch_kind):
        admin_token, _, family_id = _seed_member_with_pat("msPatch", role="admin", is_adult=True)
        child_a = _seed_child(family_id, "PatchA")
        child_b = _seed_child(family_id, "PatchB")
        expected = child_a if initial_bound else None

        created = _create_display(admin_token, family_id, "Bedroom", **({"member_user_id": child_a} if initial_bound else {}))
        assert created.status_code == 200, created.text
        device = created.json()["device"]
        assert device["member_user_id"] == expected

        target = child_b if patch_kind == "sibling" else child_a if patch_kind == "child" else None
        assert client.patch(
            f"/families/{family_id}/display-devices/{device['id']}",
            json={"member_user_id": target},
            headers=auth(admin_token),
        ).status_code == 422

        renamed = client.patch(
            f"/families/{family_id}/display-devices/{device['id']}",
            json={"name": "Bedroom 2"},
            headers=auth(admin_token),
        )
        assert renamed.status_code == 200 and renamed.json()["member_user_id"] == expected
        assert client.get(f"/families/{family_id}/display-devices", headers=auth(admin_token)).json()[0]["member_user_id"] == expected

    def test_bound_display_filters_dashboard_before_limits(self, monkeypatch):
        from datetime import datetime, time as dtime, timedelta
        from app.core import weather
        from app.core.clock import local_today
        from app.models import CalendarEvent, Reward, RewardCurrency, Task, TokenTransaction

        monkeypatch.setattr(weather, "_fetch_json", lambda url, params: _forecast_payload())
        weather.clear_cache()

        admin_token, family_id, child_a = _seed_stage_family("Scoped")
        sibling_id = _seed_child(family_id, "HiddenSibling", color="#10b981")
        today = local_today()
        at = lambda day, hour, minute=0: datetime.combine(day, dtime(hour, minute))
        tomorrow = today + timedelta(days=1)

        with TestSession() as db:
            admin_id = db.query(Membership.user_id).filter(Membership.family_id == family_id, Membership.role == "admin").scalar()
            currency_id = db.query(RewardCurrency.id).filter(RewardCurrency.family_id == family_id).scalar()
            ice_cream_id = db.query(Reward.id).filter(Reward.family_id == family_id, Reward.name == "Ice cream").scalar()
            bday = today + timedelta(days=5)
            events = [
                ("Hidden: sibling today", at(today, 17), at(today, 18), False, [sibling_id]),
                ("Hidden: empty assigned", at(today, 18), at(today, 19), False, []),
                ("Shared piano", at(today, 19), at(today, 20), False, [str(child_a), sibling_id]),
                ("Hidden: sibling tomorrow", at(tomorrow, 10), at(tomorrow, 11), False, [sibling_id]),
                ("Child camp", at(today + timedelta(days=5), 0), None, True, [child_a]),
                ("Family holiday", at(today + timedelta(days=6), 0), None, True, "all"),
                ("Hidden: sibling countdown", at(today + timedelta(days=7), 0), None, True, [sibling_id]),
            ]
            # 13 earlier foreign due tasks ensure member filtering runs BEFORE the 8/12 task limits.
            tasks = [
                (f"Hidden: blocker {i}", None, at(today - timedelta(days=2), i), sibling_id if i % 2 else None)
                for i in range(13)
            ] + [
                ("Child homework", None, at(today, 16), child_a),
                ("Hidden: sibling routine", "daily", at(today, 8), sibling_id),
            ]
            db.add_all(
                [CalendarEvent(family_id=family_id, title=t, starts_at=s, ends_at=e, all_day=ad, assigned_to=a, created_by_user_id=admin_id)
                 for t, s, e, ad, a in events]
                + [Task(family_id=family_id, title=t, recurrence=rec, due_date=due, assigned_to_user_id=uid, created_by_user_id=admin_id)
                   for t, rec, due, uid in tasks]
                + [
                    FamilyBirthday(family_id=family_id, person_name="Hidden: birthday", month=bday.month, day=bday.day),
                    TokenTransaction(family_id=family_id, currency_id=currency_id, user_id=sibling_id, kind="earn", amount=20),
                ]
            )
            db.commit()

        assert client.put(
            f"/families/{family_id}/weather-location",
            json={"name": "Hamburg", "latitude": 53.55, "longitude": 9.99},
            headers=auth(admin_token),
        ).status_code == 200

        bound_token = _create_display(admin_token, family_id, "Child Room", member_user_id=child_a).json()["token"]
        family_token = _create_display(admin_token, family_id, "Kitchen").json()["token"]

        me = client.get("/display/me", headers=auth(bound_token))
        assert me.status_code == 200 and "member_user_id" not in me.text and "user_id" not in me.text

        dash_resp = client.get("/display/dashboard", headers=auth(bound_token))
        assert dash_resp.status_code == 200, dash_resp.text
        dash = dash_resp.json()

        assert [m["display_name"] for m in dash["members"]] == ["Child StageScoped"]
        today_by_title = {e["title"]: e for e in dash["today_events"]}
        assert set(today_by_title) == {"Swimming", "Shared piano"}
        assert today_by_title["Shared piano"]["member_refs"] == [0]
        assert today_by_title["Shared piano"]["participant_colors"] == ["#c26f80"]
        assert [e["title"] for e in dash["tomorrow_events"]] == ["Zoo trip"]
        assert dash["tomorrow_events"][0]["member_refs"] == [0]
        assert {"Swimming", "Shared piano"} <= {e["title"] for e in dash["week_events"]}
        assert {"Zoo trip", "Child camp", "Family holiday"} <= {e["title"] for e in dash["next_events"]}
        assert [c["title"] for c in dash["countdowns"]] == ["Child camp", "Family holiday"]

        assert [t["title"] for t in dash["due_tasks"]] == ["Child homework"]
        assert {t["title"] for t in dash["open_tasks"]} == {"Brush teeth", "Child homework"}
        assert {r["title"] for r in dash["routines"]} == {"Brush teeth", "Pack bag"}
        assert dash["rewards"]["members"] == [
            {"member_ref": 0, "balance": 12, "next_reward_name": None, "next_reward_cost": None},
        ]
        assert len(dash["meals"]) == 3 and dash["weather"]["location_name"] == "Hamburg"
        assert dash["shopping"] == {"open_count": 0, "lists": []} and dash["upcoming_birthdays"] == []

        for hidden in (
            "Hidden:", "HiddenSibling", "#10b981", "Autumn break", "Bins out",
            "Groceries", "Milk", "member_user_id", "user_id", "@example.com",
        ):
            assert hidden not in dash_resp.text, hidden

        # Choosing a personal wish surfaces only that wish on the bound display.
        with TestSession() as db:
            db.query(Membership).filter(Membership.family_id == family_id, Membership.user_id == child_a).update({"reward_goal_id": ice_cream_id})
            db.commit()
        assert client.get("/display/dashboard", headers=auth(bound_token)).json()["rewards"]["members"] == [
            {"member_ref": 0, "balance": 12, "next_reward_name": "Ice cream", "next_reward_cost": 10},
        ]

        # Existing unbound display in the same family remains unaffected.
        fam_dash = client.get("/display/dashboard", headers=auth(family_token)).json()
        assert len(fam_dash["members"]) == 3 and fam_dash["shopping"]["open_count"] == 2
        assert any(b["person_name"] == "Hidden: birthday" for b in fam_dash["upcoming_birthdays"])
        assert any(m["next_reward_name"] == "Cinema" for m in fam_dash["rewards"]["members"])
        weather.clear_cache()

    def test_single_member_unbound_display_keeps_family_reward_fallback(self):
        from app.models import Reward, RewardCurrency, TokenTransaction

        admin_token, admin_id, family_id = _seed_member_with_pat("msSolo", role="admin", is_adult=True)
        with TestSession() as db:
            currency = RewardCurrency(family_id=family_id, name="Stars", icon="star")
            db.add(currency)
            db.flush()
            db.add_all([
                Reward(family_id=family_id, currency_id=currency.id, name="Cinema", cost=50),
                TokenTransaction(family_id=family_id, currency_id=currency.id, user_id=admin_id, kind="earn", amount=5),
            ])
            db.commit()

        token = _create_display(admin_token, family_id, "Solo Wall").json()["token"]
        assert client.get("/display/dashboard", headers=auth(token)).json()["rewards"]["members"] == [
            {"member_ref": 0, "balance": 5, "next_reward_name": "Cinema", "next_reward_cost": 50},
        ]

    @pytest.mark.parametrize("case", ["foreign_id_with_own", "foreign_id_without_own", "bottom_large_card"])
    def test_bound_display_filters_school_timetables_and_blocks_foreign_id(self, monkeypatch, case):
        from datetime import date
        import app.modules.display_router as display_router

        monkeypatch.setattr(display_router, "local_today", lambda: date(2026, 4, 27))
        admin_token, _, family_id = _seed_member_with_pat("msSchool", role="admin", is_adult=True)
        child_a = _seed_child(family_id, "SchA", color="#7c3aed")
        child_b = _seed_child(family_id, "SchB", color="#f43f5e")
        child_c = _seed_child(family_id, "SchC", color="#10b981")

        client.post("/school-timetables", json={**_school_payload(family_id, [child_a, child_b]), "name": "Twin 4b"}, headers=auth(admin_token))
        sibling_plan = client.post(
            "/school-timetables",
            json={**_school_payload(family_id, [child_b]), "name": "Hidden: 2a", "lessons": [{"weekday": 1, "period_position": 1, "subject": "Hidden: Art"}]},
            headers=auth(admin_token),
        ).json()
        client.post("/school-timetables", json={**_school_payload(family_id, []), "name": "Hidden: 1c"}, headers=auth(admin_token))

        target_child = child_c if case == "foreign_id_without_own" else child_a
        layout = (
            {"version": 2, "arrangement": "bottom_large", "zones": {"d": {"cards": ["week", "timetable"], "interval_seconds": 60}}}
            if case == "bottom_large_card"
            else {"version": 2, "arrangement": "timetable", "timetable_id": sibling_plan["id"]}
        )
        token = _create_display(admin_token, family_id, "School Room", member_user_id=target_child, layout_config=layout).json()["token"]
        dash = client.get("/display/dashboard", headers=auth(token)).json()

        rendered = json_module.dumps(dash)
        for hidden in ("Hidden:", "Child SchB"):
            assert hidden not in rendered, hidden

        for key in ("today_school_timetables", "tomorrow_school_timetables", "school_weeks"):
            if case == "foreign_id_without_own":
                assert dash[key] == []
            else:
                assert [item["name"] for item in dash[key]] == ["Twin 4b"]
                assert [child["display_name"] for child in dash[key][0]["children"]] == ["Child SchA"]

    @pytest.mark.parametrize("path_kind,keep_user", [
        ("missing_membership", True),
        ("remove_member", True),
        ("remove_member", False),
        ("leave_family", True),
        ("leave_family", False),
        ("delete_account", False),
    ])
    def test_member_removal_paths_fail_closed_and_rejoin_stays_revoked(self, path_kind, keep_user):
        admin_token, _, family_a = _seed_member_with_pat("msDelAdm", role="admin", is_adult=True)
        member_token, member_id, _ = _seed_member_with_pat("msDelMem", role="member", is_adult=True, family_id=family_a)
        if keep_user and path_kind != "missing_membership":
            _, _, family_b = _seed_member_with_pat("msDelOther", role="admin", is_adult=True)
            with TestSession() as db:
                db.add(Membership(user_id=member_id, family_id=family_b, role="member", is_adult=True))
                db.commit()

        bound = _create_display(admin_token, family_a, "Personal", member_user_id=member_id).json()
        bound_token, bound_id = bound["token"], bound["device"]["id"]
        family_token = _create_display(admin_token, family_a, "Shared").json()["token"]
        assert client.get("/display/me", headers=auth(bound_token)).status_code == 200

        if path_kind == "missing_membership":
            with TestSession() as db:
                db.query(Membership).filter(Membership.family_id == family_a, Membership.user_id == member_id).delete()
                db.commit()
        elif path_kind == "remove_member":
            assert client.delete(f"/families/{family_a}/members/{member_id}", headers=auth(admin_token)).status_code == 200
        elif path_kind == "leave_family":
            assert client.post("/auth/me/leave-family", json={"family_id": family_a}, headers=auth(member_token)).status_code == 200
        else:
            assert client.request("DELETE", "/auth/me", json={"confirmation": "DELETE"}, headers=auth(member_token)).status_code == 200

        if keep_user and path_kind != "missing_membership":
            # Revocation must already be persisted BEFORE any display request, so rejoining cannot reactivate it.
            devices = client.get(f"/families/{family_a}/display-devices", headers=auth(admin_token)).json()
            assert next(d for d in devices if d["id"] == bound_id)["revoked_at"] is not None
            with TestSession() as db:
                db.add(Membership(user_id=member_id, family_id=family_a, role="member", is_adult=True))
                db.commit()

        _assert_display_unauthorized(bound_token, expect_revoked_code=keep_user)
        assert client.get("/display/dashboard", headers=auth(family_token)).status_code == 200


def test_day_context_is_opt_in_persistent_and_visible_on_the_correct_days():
    from datetime import datetime, time as dtime, timedelta
    from app.core.clock import local_today

    admin_token, admin_id, family_id = _seed_member_with_pat("context", role="admin", is_adult=True, color="#4370a0")
    today = local_today()
    base = datetime.combine(today, dtime.min)
    headers = auth(admin_token)

    def create(title, start, end, **kwargs):
        response = client.post("/calendar/events", headers=headers, json={
            "family_id": family_id, "title": title,
            "starts_at": start.isoformat(), "ends_at": end.isoformat(),
            "all_day": True, "assigned_to": [admin_id], **kwargs,
        })
        assert response.status_code in (200, 201), response.text
        return response.json()

    holiday = create("School break", base - timedelta(days=2), base + timedelta(days=3), display_as_context=True)
    daily = create("Vacation", base - timedelta(days=1), base, display_as_context=True, recurrence="daily", assigned_to=[])
    birthday = create("Birthday", base, base + timedelta(days=1))
    timed = create("Appointment", base + timedelta(hours=9), base + timedelta(hours=10), all_day=False, display_as_context=True)
    assert holiday["display_as_context"] is True
    assert birthday["display_as_context"] is False
    assert timed["display_as_context"] is False
    create("Later appointment", base + timedelta(days=10, hours=16), base + timedelta(days=10, hours=17), all_day=False)

    child_id = _seed_child(family_id, "Context child")
    create("Private context", base, base + timedelta(days=1), display_as_context=True, assigned_to=[child_id])
    create("Unassigned appointment", base, base + timedelta(days=1), assigned_to=[])
    device = _create_display(admin_token, family_id, "Kitchen").json()["token"]
    def data(token=device):
        result = client.get("/display/dashboard", headers=auth(token))
        assert result.status_code == 200, result.text
        return result.json()

    dashboard = data()
    todays = {e["title"]: e for e in dashboard["today_events"]}
    tomorrows = {e["title"]: e for e in dashboard["tomorrow_events"]}
    assert todays["School break"]["display_as_context"] is True
    assert todays["School break"]["participant_colors"] == ["#4370a0"]
    assert todays["Vacation"]["display_as_context"] is True
    assert tomorrows["School break"]["display_as_context"] is True
    assert tomorrows["Vacation"]["display_as_context"] is True
    assert todays["Birthday"]["display_as_context"] is False
    assert "Birthday" not in tomorrows
    bound = _create_display(admin_token, family_id, "Personal", member_user_id=admin_id).json()["token"]
    filtered = data(bound)
    assert {e["title"] for e in filtered["today_events"]} == {"School break", "Vacation", "Birthday", "Appointment"}
    assert {e["title"] for e in filtered["tomorrow_events"]} == {"School break", "Vacation"}
    for display in (dashboard, filtered):
        assert "Later appointment" in {e["title"] for e in display["next_events"]}
    assert "Vacation" not in {e["title"] for e in filtered["countdowns"]}
    assert client.patch(f"/calendar/events/{holiday['id']}", headers=headers, json={"display_as_context": False}).status_code == 200
    assert next(e for e in data()["today_events"] if e["title"] == "School break")["display_as_context"] is False
