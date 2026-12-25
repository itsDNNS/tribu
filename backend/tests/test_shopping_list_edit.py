"""Regression tests for shopping list rename and item moves."""

from datetime import datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import ShoppingItem
from app.modules import shopping_router
from app.schemas import WEBHOOK_EVENT_TYPES
from tests.support import TestSession, auth, seed_member, seed_shopping_list


pytestmark = pytest.mark.usefixtures("app_db")

client = TestClient(app)


def _seed_member(*, suffix: str, scopes: str = "shopping:read,shopping:write", family_id: int | None = None, is_adult: bool = True) -> tuple[str, int, int]:
    member = seed_member(
        f"shopping-list-edit-{suffix}@example.com",
        scopes=scopes,
        family_id=family_id,
        is_adult=is_adult,
        display_name=f"List Edit {suffix}",
    )
    return member.token, member.family_id, member.user_id


def _seed_item(list_id: int, name: str = "Bread", *, checked: bool = False) -> int:
    with TestSession() as db:
        item = ShoppingItem(list_id=list_id, name=name, spec="1 loaf", category="Bakery", checked=checked)
        db.add(item)
        db.commit()
        return item.id


def test_rename_shopping_list_updates_counts_and_dispatches_webhook(monkeypatch):
    token, family_id, user_id = _seed_member(suffix="rename")
    list_id = seed_shopping_list(family_id, "StoreA", user_id=user_id)
    _seed_item(list_id)
    captured = []

    def fake_dispatch(db, *, family_id, event_type, data):
        captured.append({"family_id": family_id, "event_type": event_type, "data": data})
        return []

    monkeypatch.setattr(shopping_router, "dispatch_webhook_event", fake_dispatch)

    response = client.patch(
        f"/shopping/lists/{list_id}",
        json={"name": "  Store B  "},
        headers=auth(token),
    )

    assert response.status_code == 200, response.json()
    assert response.json()["name"] == "Store B"
    assert response.json()["item_count"] == 1
    assert captured == [{
        "family_id": family_id,
        "event_type": "shopping.list.updated",
        "data": {"list_id": list_id, "name": "Store B", "old_name": "StoreA"},
    }]
    assert "shopping.list.updated" in WEBHOOK_EVENT_TYPES


def test_rename_shopping_list_rejects_children_and_blank_names():
    owner_token, family_id, user_id = _seed_member(suffix="owner")
    child_token, _, _ = _seed_member(suffix="child", family_id=family_id, is_adult=False)
    list_id = seed_shopping_list(family_id, "Groceries", user_id=user_id)

    child_response = client.patch(
        f"/shopping/lists/{list_id}",
        json={"name": "Child rename"},
        headers=auth(child_token),
    )
    assert child_response.status_code == 403

    blank_response = client.patch(
        f"/shopping/lists/{list_id}",
        json={"name": "   "},
        headers=auth(owner_token),
    )
    assert blank_response.status_code == 422


def test_move_item_between_lists_preserves_details_and_updates_counts():
    token, family_id, user_id = _seed_member(suffix="move")
    source_id = seed_shopping_list(family_id, "StoreA", user_id=user_id)
    target_id = seed_shopping_list(family_id, "StoreB", user_id=user_id)
    item_id = _seed_item(source_id, checked=True)

    response = client.patch(
        f"/shopping/items/{item_id}",
        json={"list_id": target_id, "name": "baguette", "category": "Bakery aisle"},
        headers=auth(token),
    )

    assert response.status_code == 200, response.json()
    assert response.json()["list_id"] == target_id
    assert response.json()["name"] == "Baguette"
    assert response.json()["spec"] == "1 loaf"
    assert response.json()["category"] == "Bakery aisle"
    assert response.json()["checked"] is True

    lists = client.get(f"/shopping/lists?family_id={family_id}", headers=auth(token))
    assert lists.status_code == 200
    counts = {shopping_list["name"]: (shopping_list["item_count"], shopping_list["checked_count"]) for shopping_list in lists.json()}
    assert counts == {"StoreA": (0, 0), "StoreB": (1, 1)}

    source_items = client.get(f"/shopping/lists/{source_id}/items", headers=auth(token))
    target_items = client.get(f"/shopping/lists/{target_id}/items", headers=auth(token))
    assert source_items.json() == []
    assert [item["id"] for item in target_items.json()] == [item_id]


def test_edit_item_allows_clearing_optional_details():
    token, family_id, user_id = _seed_member(suffix="clear")
    list_id = seed_shopping_list(family_id, "StoreA", user_id=user_id)
    item_id = _seed_item(list_id)

    response = client.patch(
        f"/shopping/items/{item_id}",
        json={"name": "bread", "spec": None, "category": None},
        headers=auth(token),
    )

    assert response.status_code == 200, response.json()
    assert response.json()["name"] == "Bread"
    assert response.json()["spec"] is None
    assert response.json()["category"] is None

    items = client.get(f"/shopping/lists/{list_id}/items", headers=auth(token))
    assert items.status_code == 200
    assert items.json()[0]["spec"] is None
    assert items.json()[0]["category"] is None


def test_move_item_rejects_cross_family_targets_and_child_moves_but_allows_child_toggle():
    owner_token, family_id, user_id = _seed_member(suffix="owner-move")
    child_token, _, _ = _seed_member(suffix="child-move", family_id=family_id, is_adult=False)
    other_token, other_family_id, other_user_id = _seed_member(suffix="other")
    source_id = seed_shopping_list(family_id, "Home", user_id=user_id)
    target_id = seed_shopping_list(family_id, "Market", user_id=user_id)
    other_list_id = seed_shopping_list(other_family_id, "Other", user_id=other_user_id)
    item_id = _seed_item(source_id)

    child_move = client.patch(
        f"/shopping/items/{item_id}",
        json={"list_id": target_id},
        headers=auth(child_token),
    )
    assert child_move.status_code == 403

    child_toggle = client.patch(
        f"/shopping/items/{item_id}",
        json={"checked": True},
        headers=auth(child_token),
    )
    assert child_toggle.status_code == 200, child_toggle.json()
    assert child_toggle.json()["checked"] is True

    cross_family = client.patch(
        f"/shopping/items/{item_id}",
        json={"list_id": other_list_id},
        headers=auth(owner_token),
    )
    assert cross_family.status_code == 404

    outsider_move = client.patch(
        f"/shopping/items/{item_id}",
        json={"list_id": other_list_id},
        headers=auth(other_token),
    )
    assert outsider_move.status_code in {403, 404}


def test_category_spelling_is_family_scoped_and_canonical_at_write_boundaries():
    token, family_id, user_id = _seed_member(suffix="category-vocabulary")
    list_id = seed_shopping_list(family_id, "Groceries", user_id=user_id)
    headers = auth(token)
    def add(name, category):
        response = client.post(f"/shopping/lists/{list_id}/items", json={"name": name, "category": category}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()
    first = add("Milk", " Dairy ")
    assert add("Eggs", "dAIRY")["category"] == "Dairy"
    response = client.patch(f"/shopping/items/{first['id']}", json={"category": " DAIRY "}, headers=headers)
    assert response.json()["category"] == "Dairy"
    template = client.post("/shopping/templates", json={"family_id": family_id, "name": "Basics", "items": [{"name": "Cheese", "category": "dairy"}]}, headers=headers)
    assert template.status_code == 200, template.text
    assert template.json()["items"][0]["category"] == "Dairy"
    assert client.get(f"/shopping/categories?family_id={family_id}", headers=headers).json() == ["Dairy"]


def test_conditional_check_rejects_stale_state_and_moved_item():
    token, family_id, user_id = _seed_member(suffix="conditional-check")
    list_id = seed_shopping_list(family_id, "Groceries", user_id=user_id)
    item_id = _seed_item(list_id)
    headers = auth(token)
    payload = {"checked": True, "expected_state": {"list_id": list_id, "checked": False, "checked_at": None}}
    response = client.patch(f"/shopping/items/{item_id}", json=payload, headers=headers)
    assert response.status_code == 200, response.text
    assert client.patch(f"/shopping/items/{item_id}", json=payload, headers=headers).status_code == 409
    checked = response.json()
    destination = seed_shopping_list(family_id, "Other", user_id=user_id)
    assert client.patch(f"/shopping/items/{item_id}", json={"list_id": destination}, headers=headers).status_code == 200
    undo = {"checked": False, "expected_state": {"list_id": list_id, "checked": True, "checked_at": checked['checked_at']}}
    assert client.patch(f"/shopping/items/{item_id}", json=undo, headers=headers).status_code == 409


def test_category_vocabulary_unicode_isolation_templates_and_learned_categories():
    token, family_id, user_id = _seed_member(suffix="unicode-categories")
    other, other_family, other_user = _seed_member(suffix="other-categories")
    list_id = seed_shopping_list(family_id, "Groceries", user_id=user_id)
    other_list = seed_shopping_list(other_family, "Other", user_id=other_user)
    headers = auth(token)
    def add(name, category=None):
        response = client.post(f"/shopping/lists/{list_id}/items", json={"name": name, "category": category}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()
    for index, (first, variant) in enumerate([("Straße", "STRASSE"), ("İçecek", "i̇çecek"), ("Σ", "ς")]):
        assert add(f"First {index}", first)["category"] == first
        assert add(f"Second {index}", f" {variant} ")["category"] == first
    assert add("Dotless", "ıce")["category"] == "ıce"
    assert add("Ascii", "ICE")["category"] == "ICE"
    isolated = client.post(f"/shopping/lists/{other_list}/items", json={"name": "Other", "category": "STRASSE"}, headers=auth(other))
    assert isolated.json()["category"] == "STRASSE"
    assert client.get(f"/shopping/categories?family_id={family_id}", headers=auth(other)).status_code == 403
    milk = add("Milk", "Dairy")
    assert client.delete(f"/shopping/items/{milk['id']}", headers=headers).status_code == 200
    assert add("Milk")["category"] == "Dairy"
    template = client.post("/shopping/templates", json={"family_id": family_id, "name": "Basics", "items": [
        {"name": "Peach", "category": "Fruit"}, {"name": "Plum", "category": " fruit "},
    ]}, headers=headers).json()
    assert [item["category"] for item in template["items"]] == ["Fruit", "Fruit"]
    edited = client.patch(f"/shopping/templates/{template['id']}", json={"items": [{"name": "Cheese", "category": " DAIRY "}]}, headers=headers)
    assert edited.json()["items"][0]["category"] == "Dairy"
    assert client.post(f"/shopping/templates/{template['id']}/apply", json={"list_id": list_id}, headers=headers).status_code == 200
    items = client.get(f"/shopping/lists/{list_id}/items", headers=headers).json()
    assert next(item for item in items if item["name"] == "Cheese")["category"] == "Dairy"


def test_conditional_child_toggle_undo_conflict_deletion_and_checked_order():
    owner, family_id, user_id = _seed_member(suffix="status-owner")
    child, _, _ = _seed_member(suffix="status-child", family_id=family_id, is_adult=False)
    list_id = seed_shopping_list(family_id, "Groceries", user_id=user_id)
    first = _seed_item(list_id, "First")
    second = _seed_item(list_id, "Second")
    legacy = _seed_item(list_id, "Legacy", checked=True)
    headers = auth(child)
    def toggle(item_id, checked, expected):
        return client.patch(f"/shopping/items/{item_id}", json={"checked": checked, "expected_state": expected}, headers=headers)
    expected = {"list_id": list_id, "checked": False, "checked_at": None}
    checked_first = toggle(first, True, expected).json()
    checked_second = toggle(second, True, expected).json()
    items = client.get(f"/shopping/lists/{list_id}/items", headers=headers).json()
    assert [item["id"] for item in items] == [second, first, legacy]
    undo_expected = {key: checked_second[key] for key in ("list_id", "checked", "checked_at")}
    unchecked = toggle(second, False, undo_expected)
    assert unchecked.status_code == 200
    assert toggle(second, False, undo_expected).status_code == 409
    assert toggle(second, True, expected).status_code == 200
    assert toggle(second, False, undo_expected).status_code == 409
    assert client.patch(f"/shopping/items/{first}", json={"category": None, "checked": False, "expected_state": undo_expected}, headers=headers).status_code == 403
    assert client.delete(f"/shopping/items/{second}", headers=auth(owner)).status_code == 200
    assert toggle(second, False, undo_expected).status_code == 404

def _photo(width=40, height=30, fmt="PNG", **save):
    import base64
    import io
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "#10b981").save(buffer, format=fmt, **save)
    mime = "jpeg" if fmt == "JPEG" else fmt.lower()
    return f"data:image/{mime};base64," + base64.b64encode(buffer.getvalue()).decode()


def _decoded(data_url):
    import base64
    import io
    from PIL import Image

    return Image.open(io.BytesIO(base64.b64decode(data_url.split(",", 1)[1])))


def test_product_photos_are_stored_bounded_and_without_metadata():
    from PIL import Image

    token, family_id, user_id = _seed_member(suffix="photo-size")
    list_id = seed_shopping_list(family_id, "Photos", user_id=user_id)
    exif = Image.Exif()
    exif[0x010F] = "Phone"
    exif[0x8825] = {2: (52.0, 31.0, 0.0)}  # GPS latitude
    upload = _photo(1800, 1200, "JPEG", exif=exif.tobytes())
    created = client.post(f"/shopping/lists/{list_id}/items", headers=auth(token), json={"name": "Cheese", "photo": upload})
    assert created.status_code == 200, created.text
    stored = _decoded(created.json()["photo"])
    assert stored.format == "WEBP" and stored.size == (1024, 683)
    assert "exif" not in stored.info

    unreadable = "data:image/png;base64," + __import__("base64").b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 40).decode()
    rejected = client.patch(f"/shopping/items/{created.json()['id']}", headers=auth(token), json={"photo": unreadable})
    assert rejected.status_code == 422
    assert rejected.json()["detail"]["code"] == "IMAGE_UNREADABLE"


def test_lists_can_ask_for_photo_thumbnails_only(monkeypatch):
    token, family_id, user_id = _seed_member(suffix="photo-thumbs")
    list_id = seed_shopping_list(family_id, "Thumbs", user_id=user_id)
    plain = _seed_item(list_id, "Bread")
    events = []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: events.append(args))
    created = client.post(f"/shopping/lists/{list_id}/items", headers=auth(token), json={"name": "Cheese", "photo": _photo(1800, 1200, "JPEG")})
    assert created.status_code == 200, created.text
    item_id = created.json()["id"]
    thumbnail = _decoded(created.json()["photo_thumbnail"])
    assert thumbnail.format == "WEBP" and thumbnail.size == (128, 128)
    # Live updates keep the full shape, so every client can use them.
    assert events[0][3]["item"]["photo"] == created.json()["photo"]
    assert events[0][3]["item"]["photo_thumbnail"] == created.json()["photo_thumbnail"]

    # Without the opt-in the response stays as before, plus the thumbnail.
    full = client.get(f"/shopping/lists/{list_id}/items", headers=auth(token)).json()
    cheese = next(item for item in full if item["id"] == item_id)
    assert cheese["photo"] == created.json()["photo"]
    assert cheese["photo_thumbnail"] == created.json()["photo_thumbnail"]

    small = client.get(f"/shopping/lists/{list_id}/items?photos=thumbnail&include_archived=true", headers=auth(token))
    assert small.status_code == 200, small.text
    by_id = {item["id"]: item for item in small.json()}
    assert by_id[item_id]["photo"] is None
    assert by_id[item_id]["photo_thumbnail"] == created.json()["photo_thumbnail"]
    assert by_id[plain]["photo"] is None and by_id[plain]["photo_thumbnail"] is None

    toggled = client.patch(f"/shopping/items/{item_id}?photos=thumbnail", headers=auth(token), json={"checked": True})
    assert toggled.status_code == 200, toggled.text
    assert toggled.json()["photo"] is None and toggled.json()["photo_thumbnail"] == created.json()["photo_thumbnail"]
    assert client.patch(f"/shopping/items/{item_id}?photos=huge", headers=auth(token), json={"checked": False}).status_code == 422

    # A photo without a thumbnail (unreadable during the migration) is still sent.
    db = TestSession()
    db.query(ShoppingItem).filter(ShoppingItem.id == item_id).update({ShoppingItem.photo_thumbnail: None})
    db.commit()
    db.close()
    fallback = client.get(f"/shopping/lists/{list_id}/items?photos=thumbnail&include_archived=true", headers=auth(token)).json()
    assert next(item for item in fallback if item["id"] == item_id)["photo"] == created.json()["photo"]

    cleared = client.patch(f"/shopping/items/{item_id}", headers=auth(token), json={"photo": None})
    assert cleared.json()["photo"] is None and cleared.json()["photo_thumbnail"] is None


# Visual-shopping persistence and authorization contracts.
def test_product_details_archive_and_restore_preserve_metadata(monkeypatch):
    token, family_id, user_id = _seed_member(suffix="visual")
    list_id = seed_shopping_list(family_id, "Weekly", user_id=user_id)
    other = _seed_item(list_id, "Bread")
    response = client.post(f"/shopping/lists/{list_id}/items", headers=auth(token), json={
        "name":"Milk", "spec":"2 l", "category":"Dairy", "notes":"1.5% fat", "priority":"urgent", "photo":_photo()})
    assert response.status_code == 200, response.text
    item_id = response.json()["id"]
    photo = response.json()["photo"]
    assert photo.startswith("data:image/webp;base64,")
    client.patch(f"/shopping/items/{item_id}", headers=auth(token), json={"checked":True})
    events = []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: events.append(args))
    completed = client.post(f"/shopping/lists/{list_id}/complete", headers=auth(token))
    assert completed.status_code == 200
    assert completed.json()[0]["archived"] is True
    assert events[0][2] == "item_updated"
    current = client.get(f"/shopping/lists/{list_id}/items", headers=auth(token)).json()
    assert [item["id"] for item in current] == [other]
    history = client.get(f"/shopping/lists/{list_id}/items?include_archived=true", headers=auth(token)).json()
    archived = next(item for item in history if item["id"] == item_id)
    assert archived["notes"] == "1.5% fat" and archived["photo"] == photo and archived["priority"] == "urgent"
    counts = client.get(f"/shopping/lists?family_id={family_id}", headers=auth(token)).json()[0]
    assert counts["item_count"] == 1 and counts["checked_count"] == 0
    restored = client.patch(f"/shopping/items/{item_id}", headers=auth(token), json={"checked":False})
    assert restored.status_code == 200
    assert restored.json()["id"] == item_id and restored.json()["archived"] is False
    assert restored.json()["notes"] == "1.5% fat" and restored.json()["priority"] == "urgent"
    removed_photo = client.patch(f"/shopping/items/{item_id}", headers=auth(token), json={"photo":None})
    assert removed_photo.json()["photo"] is None


def test_category_order_and_icon_are_per_list_and_broadcast(monkeypatch):
    token, family_id, user_id = _seed_member(suffix="departments")
    first = seed_shopping_list(family_id, "Store A", user_id=user_id)
    second = seed_shopping_list(family_id, "Store B", user_id=user_id)
    events = []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: events.append(args))
    response = client.patch(f"/shopping/lists/{first}", headers=auth(token), json={"category_order":["Bakery","Dairy"],"icon":"coffee"})
    assert response.status_code == 200, response.text
    assert response.json()["name"] == "Store A" and response.json()["icon"] == "coffee"
    assert events[0][2] == "list_updated"
    lists = client.get(f"/shopping/lists?family_id={family_id}", headers=auth(token)).json()
    assert next(item for item in lists if item["id"] == first)["category_order"] == ["Bakery","Dairy"]
    assert next(item for item in lists if item["id"] == second)["category_order"] == []


def test_visual_fields_and_archive_keep_family_and_adult_boundaries():
    owner, family_id, user_id = _seed_member(suffix="visual-owner")
    child, _, _ = _seed_member(suffix="visual-child", family_id=family_id, is_adult=False)
    outsider, _, _ = _seed_member(suffix="visual-outsider")
    list_id = seed_shopping_list(family_id, "Private", user_id=user_id)
    item_id = _seed_item(list_id)
    for token in [child, outsider]:
        assert client.post(f"/shopping/lists/{list_id}/complete", headers=auth(token)).status_code == 403
        assert client.patch(f"/shopping/items/{item_id}", headers=auth(token), json={"notes":"change"}).status_code == 403
        assert client.patch(f"/shopping/lists/{list_id}", headers=auth(token), json={"category_order":["Bakery"]}).status_code == 403
    assert client.get(f"/shopping/lists/{list_id}/items?include_archived=true", headers=auth(outsider)).status_code == 403
    assert client.patch(f"/shopping/items/{item_id}", headers=auth(child), json={"checked":True}).status_code == 200
    for payload in [{"photo":"https://example.com/photo.png"},{"photo":"data:image/svg+xml;base64,PHN2Zz4="},{"photo":"data:image/png;base64,invalid"},{"notes":"x"*501},{"priority":"invalid"}]:
        assert client.patch(f"/shopping/items/{item_id}", headers=auth(owner), json=payload).status_code == 422


def test_children_cannot_restore_archived_items_and_stale_undo_cannot_unarchive():
    owner, family_id, user_id = _seed_member(suffix="archive-owner")
    child, _, _ = _seed_member(suffix="archive-child", family_id=family_id, is_adult=False)
    list_id = seed_shopping_list(family_id, "History", user_id=user_id)
    item_id = _seed_item(list_id)
    checked = client.patch(f"/shopping/items/{item_id}", json={"checked": True}, headers=auth(child)).json()
    assert client.post(f"/shopping/lists/{list_id}/complete", headers=auth(owner)).status_code == 200
    assert client.patch(f"/shopping/items/{item_id}", json={"checked": False}, headers=auth(child)).status_code == 403
    expected = {key: checked[key] for key in ("list_id", "checked", "checked_at")}
    response = client.patch(f"/shopping/items/{item_id}", json={"checked": False, "expected_state": expected}, headers=auth(owner))
    assert response.status_code == 409
    history = client.get(f"/shopping/lists/{list_id}/items?include_archived=true", headers=auth(owner)).json()
    assert history[0]["archived"] is True and history[0]["checked"] is True


def test_trip_completion_emits_committed_events_once_and_clear_preserves_history(monkeypatch):
    token, family_id, user_id = _seed_member(suffix="trip-events")
    list_id = seed_shopping_list(family_id, "Market", user_id=user_id)
    item_id = _seed_item(list_id, checked=True)
    open_id = _seed_item(list_id, "Still needed")
    ws, hooks, destinations = [], [], []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: ws.append(args))
    monkeypatch.setattr(shopping_router, "dispatch_webhook_event", lambda db, **kw: hooks.append(kw))
    monkeypatch.setattr(shopping_router, "dispatch_shopping_destination_event", lambda **kw: destinations.append(kw))
    response = client.post(f"/shopping/lists/{list_id}/complete", headers=auth(token))
    assert response.status_code == 200
    assert [row["id"] for row in response.json()] == [item_id]
    assert ws[0][1:3] == (list_id, "item_updated")
    assert ws[0][3]["item"]["archived"] is True
    assert len(hooks) == 1
    assert hooks[0]["family_id"] == family_id
    assert hooks[0]["event_type"] == "shopping.item.updated"
    assert hooks[0]["data"]["archived"] is True
    assert hooks[0]["data"]["item_id"] == item_id
    assert destinations[0]["action"] == "archived"
    assert destinations[0]["family_id"] == family_id
    assert client.post(f"/shopping/lists/{list_id}/complete", headers=auth(token)).json() == []
    assert len(ws) == len(hooks) == len(destinations) == 1
    cleared = client.delete(f"/shopping/lists/{list_id}/checked", headers=auth(token))
    assert cleared.json()["deleted_count"] == 0
    history = client.get(f"/shopping/lists/{list_id}/items?include_archived=true", headers=auth(token)).json()
    assert {row["id"] for row in history} == {item_id, open_id}


def test_archived_items_are_excluded_from_ordinary_reuse_and_template_application():
    token, family_id, user_id = _seed_member(suffix="archive-reuse")
    list_id = seed_shopping_list(family_id, "Weekly", user_id=user_id)
    archived_id = _seed_item(list_id, checked=True)
    headers = auth(token)
    client.post(f"/shopping/lists/{list_id}/complete", headers=headers)
    added = client.post(f"/shopping/lists/{list_id}/items", json={"name": "Bread"}, headers=headers)
    assert added.status_code == 200
    assert added.json()["id"] != archived_id
    template = client.post("/shopping/templates", json={"family_id": family_id, "name": "Bread", "items": [{"name": "Bread"}]}, headers=headers).json()
    applied = client.post(f"/shopping/templates/{template['id']}/apply", json={"list_id": list_id}, headers=headers)
    assert applied.status_code == 200
    assert applied.json()["items"][0]["id"] == added.json()["id"]
    history = client.get(f"/shopping/lists/{list_id}/items?include_archived=true", headers=headers).json()
    assert next(row for row in history if row["id"] == archived_id)["archived"] is True


def test_atomic_edit_move_clears_nulls_and_failed_target_leaves_all_fields_and_events_unchanged(monkeypatch):
    owner, family_id, user_id = _seed_member(suffix="atomic")
    outsider, other_family, other_user = _seed_member(suffix="atomic-other")
    source = seed_shopping_list(family_id, "Source", user_id=user_id)
    target = seed_shopping_list(family_id, "Target", user_id=user_id)
    foreign = seed_shopping_list(other_family, "Foreign", user_id=other_user)
    headers = auth(owner)
    photo = _photo()
    item = client.post(f"/shopping/lists/{source}/items", json={"name":"Milk","notes":"Brand", "photo":photo, "priority":"urgent","category":"Dairy","spec":"2 l"}, headers=headers).json()
    ws, hooks, destinations = [], [], []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: ws.append(args))
    monkeypatch.setattr(shopping_router, "dispatch_webhook_event", lambda db, **kw: hooks.append(kw))
    monkeypatch.setattr(shopping_router, "dispatch_shopping_destination_event", lambda **kw: destinations.append(kw))
    patch = {"name":"Changed", "spec":None, "category":None, "notes":None, "photo":None,"priority":"normal", "list_id":foreign}
    assert client.patch(f"/shopping/items/{item['id']}", json=patch, headers=headers).status_code == 404
    assert client.get(f"/shopping/lists/{source}/items", headers=headers).json() == [item]
    assert ws == hooks == destinations == []
    patch["list_id"] = target
    response = client.patch(f"/shopping/items/{item['id']}", json=patch, headers=headers)
    assert response.status_code == 200
    changed = response.json()
    assert all(changed[key] is None for key in ("spec", "category", "notes", "photo"))
    assert changed["name"] == "Changed" and changed["priority"] == "normal"
    assert [(event[1],event[2]) for event in ws] == [(source,"item_deleted"),(target,"item_added")]
    assert ws[1][3]["item"] == changed
    assert len(hooks) == len(destinations) == 1
    assert hooks[0]["data"]["from_list_id"] == source
    assert destinations[0]["action"] == "moved"
    assert client.get(f"/shopping/lists/{target}/items", headers=auth(outsider)).status_code == 403


@pytest.mark.parametrize("field,value", [
    ("notes", "x" * 501), ("photo", "data:image/png;base64," + "A" * 700000),
    ("photo", "data:image/png;base64,a"), ("photo", "data:image/gif;base64,AAAA"),
    ("priority", None), ("priority", "high"),
])
def test_metadata_limits_reject_invalid_create_and_update_without_partial_write(field, value):
    token, family, user = _seed_member(suffix="limits")
    list_id = seed_shopping_list(family, "Limits", user_id=user)
    item_id = _seed_item(list_id)
    headers = auth(token)
    assert client.post(f"/shopping/lists/{list_id}/items", headers=headers, json={"name":"New",field:value}).status_code == 422
    assert client.patch(f"/shopping/items/{item_id}", headers=headers, json={"name":"Wrong",field:value}).status_code == 422
    items = client.get(f"/shopping/lists/{list_id}/items", headers=headers).json()
    assert len(items) == 1 and items[0]["name"] == "Bread"


def test_conditional_status_rejects_original_list_after_move_without_events(monkeypatch):
    token, family, user = _seed_member(suffix="status-move")
    source, target = seed_shopping_list(family, "Source", user_id=user), seed_shopping_list(family, "Target", user_id=user)
    item_id = _seed_item(source)
    headers = auth(token)
    checked = client.patch(f"/shopping/items/{item_id}", headers=headers, json={"checked":True}).json()
    client.patch(f"/shopping/items/{item_id}", headers=headers, json={"list_id":target})
    events=[]
    monkeypatch.setattr(shopping_router,"broadcast_shopping_event",lambda *args:events.append(args))
    response=client.patch(f"/shopping/items/{item_id}", headers=headers, json={"checked":False,"expected_state":{key:checked[key] for key in ("list_id","checked","checked_at")}})
    assert response.status_code == 409
    assert events == []
    assert client.get(f"/shopping/lists/{target}/items",headers=headers).json()[0]["checked"] is True


def test_history_restore_emits_restored_state_to_all_integrations(monkeypatch):
    token, family, user = _seed_member(suffix="restore-events")
    list_id = seed_shopping_list(family, "History", user_id=user)
    item_id = _seed_item(list_id,checked=True)
    headers = auth(token)
    client.post(f"/shopping/lists/{list_id}/complete",headers=headers)
    ws,hooks,destinations=[],[],[]
    monkeypatch.setattr(shopping_router,"broadcast_shopping_event",lambda *args:ws.append(args))
    monkeypatch.setattr(shopping_router,"dispatch_webhook_event",lambda db,**kw:hooks.append(kw))
    monkeypatch.setattr(shopping_router,"dispatch_shopping_destination_event",lambda **kw:destinations.append(kw))
    response=client.patch(f"/shopping/items/{item_id}",headers=headers,json={"checked":False})
    assert response.status_code == 200
    assert response.json()["archived"] is False
    assert ws[0][3]["item"] == response.json()
    assert hooks[0]["data"]["archived"] is False
    assert destinations[0]["action"] == "restored"


def test_finish_uses_current_checked_state_when_another_member_unchecks_after_authorization(monkeypatch, file_db):
    # file_db: the request and the other member write over separate connections.
    token,family,user=_seed_member(suffix="concurrent-finish")
    list_id=seed_shopping_list(family, "Trip", user_id=user)
    keep=_seed_item(list_id,"Changed by another member",checked=True)
    archive=_seed_item(list_id,"Purchased",checked=True)
    authorize=shopping_router.ensure_adult
    def uncheck_during_request(db,user_id,family_id):
        member=authorize(db,user_id,family_id)
        with TestSession() as other:
            other.query(ShoppingItem).filter(ShoppingItem.id==keep).update({"checked":False,"checked_at":None})
            other.commit()
        return member
    monkeypatch.setattr(shopping_router,"ensure_adult",uncheck_during_request)
    response=client.post(f"/shopping/lists/{list_id}/complete",headers=auth(token))
    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [archive]
    live=client.get(f"/shopping/lists/{list_id}/items",headers=auth(token)).json()
    assert [item["id"] for item in live] == [keep]
    assert live[0]["checked"] is False and live[0]["archived"] is False


# What the PWA saw of an item when it was removed there.
OBSERVED = ("list_id", "name", "spec", "category", "notes", "priority", "checked", "checked_at", "archived", "source", "photo_thumbnail")


@pytest.fixture
def removal(file_db, monkeypatch):
    """A purchased item with every detail, how it was last seen, and the events of a request to delete it."""
    token, family, user = _seed_member(suffix="removal")
    list_id = seed_shopping_list(family, "Weekly", user_id=user)
    item_id = _seed_item(list_id)
    details = {"notes": "Whole wheat", "priority": "urgent", "photo": _photo(), "checked": True}
    assert client.patch(f"/shopping/items/{item_id}", json=details, headers=auth(token)).status_code == 200
    seen = client.get(f"/shopping/lists/{list_id}/items?photos=thumbnail", headers=auth(token)).json()[0]
    events = []
    monkeypatch.setattr(shopping_router, "broadcast_shopping_event", lambda *args: events.append(args[2]))
    monkeypatch.setattr(shopping_router, "dispatch_shopping_destination_event", lambda **kw: events.append(kw["action"]))

    def delete(token=token, **request):
        return client.request("DELETE", f"/shopping/items/{item_id}", headers=auth(token), **request)

    def meanwhile(act):
        """Another member acts on the item, over a connection of their own, after the request has read it."""
        authorize = shopping_router.ensure_adult

        def act_during_request(*args):
            with TestSession() as other:
                act(other.query(ShoppingItem).filter(ShoppingItem.id == item_id))
                other.commit()
            return authorize(*args)

        monkeypatch.setattr(shopping_router, "ensure_adult", act_during_request)

    return SimpleNamespace(item_id=item_id, family=family, user=user, events=events, delete=delete, meanwhile=meanwhile, observed={key: seen[key] for key in OBSERVED})


@pytest.mark.parametrize("change", [
    {"notes": "Rye"}, {"spec": "2 loaf"}, {"spec": None}, {"name": "Rolls"}, {"category": None}, {"priority": "normal"},
    {"checked": False, "checked_at": None}, {"checked_at": datetime(2030, 1, 1)}, {"archived": True}, {"source": "Lasagne"},
    {"photo_thumbnail": None}, {"list_id": "another"},
], ids=lambda change: "-".join(change))
def test_conditional_delete_keeps_what_another_member_changes_even_during_the_request(removal, change):
    if "list_id" in change:
        change = {"list_id": seed_shopping_list(removal.family, "Another", user_id=removal.user)}
    removal.meanwhile(lambda item: item.update(change))
    assert removal.delete(json={"expected_state": removal.observed}).status_code == 409
    assert removal.events == []
    with TestSession() as db:
        kept = db.get(ShoppingItem, removal.item_id)
        assert {key: getattr(kept, key) for key in change} == change


@pytest.mark.parametrize("conditional", [True, False])
def test_delete_reports_an_item_another_member_deletes_during_the_request_as_gone(removal, conditional):
    removal.meanwhile(lambda item: item.delete())
    assert removal.delete(**({"json": {"expected_state": removal.observed}} if conditional else {})).status_code == 404
    assert removal.events == []


@pytest.mark.parametrize("body", [
    lambda observed: {"json": {"expected_state": observed}},
    lambda observed: {"json": {"expected_state": {key: observed[key] for key in ("list_id", "name")}}},
    lambda observed: {"json": {"expected_state": None}},
    lambda observed: {},
], ids=["unchanged", "partly-known", "null", "no-body"])
def test_delete_removes_an_unchanged_item_and_still_works_without_a_condition(removal, body):
    response = removal.delete(**body(removal.observed))
    assert (response.status_code, response.json()) == (200, {"status": "deleted", "item_id": removal.item_id})
    assert removal.events == ["item_deleted", "deleted"]
    assert removal.delete(**body(removal.observed)).status_code == 404


def test_conditional_delete_keeps_the_access_rules_and_refuses_unknown_conditions(removal):
    child, _, _ = _seed_member(suffix="removal-child", family_id=removal.family, is_adult=False)
    reader, _, _ = _seed_member(suffix="removal-reader", family_id=removal.family, scopes="shopping:read")
    outsider, _, _ = _seed_member(suffix="removal-outsider")
    for token in (child, reader, outsider):
        assert removal.delete(token, json={"expected_state": removal.observed}).status_code == 403
    for wrong in ({"expected_state": {**removal.observed, "quantity": 1}}, {"expected_state": {"name": "Bread"}}, removal.observed):
        assert removal.delete(json=wrong).status_code == 422
    assert removal.events == []
    with TestSession() as db:
        assert db.get(ShoppingItem, removal.item_id) is not None
