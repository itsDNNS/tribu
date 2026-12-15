import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import Family, Recipe, ShoppingItem, Task
from app.modules.search_router import MAX_PER_MODULE
from app.security import create_access_token
from tests.support import TestSession, add_member, auth, seed_member, seed_shopping_list


pytestmark = pytest.mark.usefixtures("app_db")

client = TestClient(app)


def _search(family_id: int, q: str, token: str) -> dict:
    response = client.get("/search", params={"family_id": family_id, "q": q}, headers=auth(token))
    assert response.status_code == 200, response.text
    return response.json()


def _seed_shopping_search() -> tuple[str, int]:
    """A "Drogerie" list with an open and an archived "Zahn..." item. Returns (token, family_id)."""
    member = seed_member("search-owner@example.com", scopes="families:read", display_name="Search Owner")
    list_id = seed_shopping_list(member.family_id, "Drogerie", user_id=member.user_id)
    with TestSession() as db:
        db.add(ShoppingItem(list_id=list_id, name="Zahnpasta", checked=False, added_by_user_id=member.user_id))
        db.add(ShoppingItem(list_id=list_id, name="Zahn history", checked=True, archived=True, added_by_user_id=member.user_id))
        db.commit()
    return member.token, member.family_id


def test_shopping_search_result_includes_list_name_for_mobile_context():
    token, family_id = _seed_shopping_search()

    body = _search(family_id, "Zahn", token)

    assert len(body["shopping"]) == 1
    assert body["shopping"][0]["name"] == "Zahnpasta"
    assert body["shopping"][0]["list_name"] == "Drogerie"


@pytest.mark.parametrize(
    ("scopes", "is_adult", "hidden", "expects_recipes"),
    [
        (None, True, False, True),
        (None, False, False, True),
        (None, True, True, False),
        ("*", True, False, True),
        ("families:read,recipes:read", True, False, True),
        ("families:read", True, False, False),
    ],
)
def test_recipe_search_filters_and_auth(scopes, is_adult, hidden, expects_recipes):
    with TestSession() as db:
        member = add_member(db, scopes=scopes, is_adult=is_adult)
        other = add_member(db, scopes=None)
        if hidden:
            db.get(Family, member.family_id).hidden_areas = ["recipes"]
        match = Recipe(family_id=member.family_id, title="Omas Pfannkuchen", description="Süß", instructions="Mischen")
        db.add_all([
            match,
            Recipe(family_id=member.family_id, title="Grießbrei", description="wie Pfannkuchen"),
            Recipe(family_id=other.family_id, title="Fremde Pfannkuchen"),
            Task(family_id=member.family_id, title="Pfannkuchen-Teig"),
        ])
        db.commit()
        match_id = match.id

    token = member.token or create_access_token(member.user_id, f"user-{member.user_id}@example.com")
    body = _search(member.family_id, "pfann", token)

    assert [task["title"] for task in body["tasks"]] == ["Pfannkuchen-Teig"]
    if expects_recipes:
        assert body["recipes"] == [{"id": match_id, "title": "Omas Pfannkuchen"}]
    else:
        assert "recipes" not in body


def test_recipe_search_limits_to_max_per_module():
    member = seed_member(scopes="families:read,recipes:read")
    with TestSession() as db:
        db.add_all(Recipe(family_id=member.family_id, title=f"Pfannkuchen {i}") for i in range(MAX_PER_MODULE + 2))
        db.commit()

    body = _search(member.family_id, "Pfannkuchen", member.token)

    assert [item["title"] for item in body["recipes"]] == [f"Pfannkuchen {i}" for i in range(MAX_PER_MODULE)]
