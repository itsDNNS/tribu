"""Contacts carry birthdays, and the same person is not kept twice."""
from datetime import date

import pytest
import vobject
from fastapi.testclient import TestClient

from app.core.contact_duplicates import normalize_name, normalize_phone
from app.main import app
from app.models import Contact, Family, FamilyBirthday
from tests.support import TestSession, post_contact, seed_member

pytestmark = pytest.mark.usefixtures("app_db")


@pytest.fixture
def api():
    member = seed_member(
        scopes="contacts:read,contacts:write,birthdays:read,birthdays:write,calendar:read",
        family_name="Contacts Family", display_name="C",
    )
    client = TestClient(app)
    client.headers.update(member.headers)
    return client, member.family_id


def test_normalization():
    assert normalize_phone("0170 1234567") == normalize_phone("+49 (170) 123-4567") == "701234567"
    assert normalize_name("Weber, Sophie") == normalize_name("sophie  WEBER") == "sophie weber"
    assert normalize_name("Jürgen Groß") == normalize_name("Jurgen Gross") == "gross jurgen"


def test_a_contact_keeps_its_year_of_birth(api):
    client, family_id = api
    contact = post_contact(client, family_id, full_name="Helga Müller", birthday_month=10, birthday_day=2, birthday_year=1948)
    assert contact["birthday_year"] == 1948
    [birthday] = client.get("/birthdays", params={"family_id": family_id}).json()
    assert (birthday["contact_id"], birthday["year"]) == (contact["id"], 1948)
    bad = client.patch(f"/contacts/{contact['id']}", json={"birthday_year": 1700})
    assert bad.status_code == 400
    cleared = client.patch(f"/contacts/{contact['id']}", json={"birthday_month": None, "birthday_day": None}).json()
    assert cleared["birthday_year"] is None
    assert client.get("/birthdays", params={"family_id": family_id}).json() == []


def test_the_birthdays_api_works_on_contacts(api):
    client, family_id = api
    birthday = client.post("/birthdays", json={"family_id": family_id, "person_name": "Opa Karl", "month": 10, "day": 6, "year": 1940}).json()
    [contact] = client.get("/contacts", params={"family_id": family_id}).json()
    assert contact["full_name"] == "Opa Karl" and contact["birthday_year"] == 1940
    assert birthday["contact_id"] == contact["id"]
    client.patch(f"/birthdays/{birthday['id']}", json={"day": 7})
    assert client.get("/contacts", params={"family_id": family_id}).json()[0]["birthday_day"] == 7
    assert client.delete(f"/birthdays/{birthday['id']}").status_code == 204
    [contact] = client.get("/contacts", params={"family_id": family_id}).json()
    assert contact["birthday_month"] is None


def test_duplicates_are_found_by_email_phone_and_name(api):
    client, family_id = api
    a = post_contact(client, family_id, full_name="Sophie Weber", phone="0170 1234567")
    b = post_contact(client, family_id, full_name="Dr. S. Weber", phone="+49 170 1234567")
    c = post_contact(client, family_id, full_name="Weber, Sophie", email="sophie@example.com")
    d = post_contact(client, family_id, full_name="Different Name", email="SOPHIE@example.com")
    post_contact(client, family_id, full_name="Tom Becker", email="tom@example.com")
    groups = client.get("/contacts/duplicates", params={"family_id": family_id}).json()
    assert groups == [{"contact_ids": [a["id"], b["id"], c["id"], d["id"]], "reasons": ["email", "name", "phone"], "member_user_id": None}]

    client.post("/contacts/duplicates/dismiss", json={"family_id": family_id, "contact_ids": [a["id"], b["id"], c["id"], d["id"]]})
    assert client.get("/contacts/duplicates", params={"family_id": family_id}).json() == []


def test_merging_keeps_everything_once(api):
    client, family_id = api
    keep = post_contact(client, family_id, full_name="Sophie Weber", phone="0170 1234567")
    other = post_contact(client, family_id, full_name="Sophie Weber", email="sophie@example.com", phone="+49 30 99887766", birthday_month=7, birthday_day=7, birthday_year=1990)
    merged = client.post("/contacts/merge", json={"family_id": family_id, "keep_id": keep["id"], "merge_ids": [other["id"]]})
    assert merged.status_code == 200, merged.text
    body = merged.json()
    assert body["email"] == "sophie@example.com"
    assert body["phone_values"] == ["0170 1234567", "+49 30 99887766"]
    assert (body["birthday_month"], body["birthday_day"], body["birthday_year"]) == (7, 7, 1990)
    contacts = client.get("/contacts", params={"family_id": family_id}).json()
    assert [c["id"] for c in contacts] == [keep["id"]]
    [birthday] = client.get("/birthdays", params={"family_id": family_id}).json()
    assert birthday["contact_id"] == keep["id"]

    db = TestSession()
    card = vobject.readOne(db.get(Contact, keep["id"]).raw_vcard)
    db.close()
    assert sorted(t.value for t in card.contents["tel"]) == ["+49 30 99887766", "0170 1234567"]


def test_merging_other_families_contacts_is_refused(api):
    client, family_id = api
    keep = post_contact(client, family_id, full_name="Anna")
    db = TestSession()
    stranger_family = Family(name="Other")
    db.add(stranger_family)
    db.flush()
    stranger = Contact(family_id=stranger_family.id, full_name="Anna")
    db.add(stranger)
    db.commit()
    stranger_id = stranger.id
    db.close()
    resp = client.post("/contacts/merge", json={"family_id": family_id, "keep_id": keep["id"], "merge_ids": [stranger_id]})
    assert resp.status_code == 404


def test_csv_import_completes_known_people(api):
    client, family_id = api
    post_contact(client, family_id, full_name="Sophie Weber", phone="0170 1234567")
    csv_text = (
        "full_name,email,phone,birthday_month,birthday_day,birthday_year\n"
        "Sophie Weber,sophie@example.com,+49 170 1234567,7,7,1990\n"
        "Tom Becker,tom@example.com,,3,14,\n"
    )
    result = client.post("/contacts/import-csv", json={"family_id": family_id, "csv_text": csv_text}).json()
    assert (result["created"], result["merged"]) == (1, 1)
    contacts = {c["full_name"]: c for c in client.get("/contacts", params={"family_id": family_id}).json()}
    assert contacts["Sophie Weber"]["email"] == "sophie@example.com"
    assert contacts["Sophie Weber"]["birthday_year"] == 1990
    assert len(contacts) == 2


def _csv_rows(count: int) -> str:
    return "full_name\n" + "Same Person\n" * count


@pytest.mark.parametrize(("month", "day", "year"), [(4, 31, None), (2, 30, None), (2, 29, 2025), (2, 29, 1900)])
def test_create_rejects_impossible_birthday(api, month, day, year):
    client, family_id = api
    for path, body in (
        ("/contacts", {"family_id": family_id, "full_name": "Lea", "birthday_month": month, "birthday_day": day, "birthday_year": year}),
        ("/birthdays", {"family_id": family_id, "person_name": "Lea", "month": month, "day": day, "year": year}),
    ):
        resp = client.post(path, json=body)
        assert resp.status_code == 400 and resp.json()["detail"]["code"] == "INVALID_BIRTHDAY"


@pytest.mark.parametrize(
    ("initial", "patch"),
    [
        ({"birthday_month": 3, "birthday_day": 31}, {"birthday_month": 4}),
        ({"birthday_month": 2, "birthday_day": 29}, {"birthday_year": 1900}),
        ({"birthday_month": 2, "birthday_day": 15, "birthday_year": 2025}, {"birthday_day": 29}),
    ],
)
def test_patch_rejects_resulting_impossible_birthday(api, initial, patch):
    client, family_id = api
    contact = post_contact(client, family_id, full_name="Lea", **initial)
    assert client.patch(f"/contacts/{contact['id']}", json=patch).status_code == 400
    [stored] = client.get("/contacts", params={"family_id": family_id}).json()
    for key, value in initial.items():
        assert stored[key] == value


def test_leap_day_allowed_and_legacy_impossible_birthdays_filtered(api, monkeypatch):
    client, family_id = api
    no_year = post_contact(client, family_id, full_name="Leap Unknown", birthday_month=2, birthday_day=29)
    assert client.patch(f"/contacts/{no_year['id']}", json={"birthday_year": 2020}).status_code == 200
    post_contact(client, family_id, full_name="Leap Year", birthday_month=2, birthday_day=29, birthday_year=2024)
    [bday] = [b for b in client.get("/birthdays", params={"family_id": family_id}).json() if b["contact_id"] == no_year["id"]]
    assert client.patch(f"/birthdays/{bday['id']}", json={"year": 1900}).status_code == 400

    with TestSession() as db:
        legacy = Contact(family_id=family_id, full_name="Legacy Bad", birthday_month=4, birthday_day=31)
        db.add(legacy)
        db.flush()
        db.add(FamilyBirthday(family_id=family_id, contact_id=legacy.id, person_name="Legacy Bad", month=4, day=31))
        db.commit()

    monkeypatch.setattr("app.modules.dashboard_router.local_today", lambda: date(2026, 4, 29))
    assert "Legacy Bad" not in {b["person_name"] for b in client.get("/birthdays", params={"family_id": family_id}).json()}
    summary = client.get("/dashboard/summary", params={"family_id": family_id}).json()
    assert "Legacy Bad" not in {b["person_name"] for b in summary["upcoming_birthdays"]}
    by_name = {c["full_name"]: c for c in client.get("/contacts", params={"family_id": family_id}).json()}
    assert (by_name["Legacy Bad"]["birthday_month"], by_name["Legacy Bad"]["birthday_day"]) == (4, 31)


def test_csv_import_birthday_errors(api):
    client, family_id = api
    post_contact(client, family_id, full_name="Merge Ok", birthday_month=5, birthday_day=10, birthday_year=1985)
    csv_text = (
        "full_name,email,phone,birthday_month,birthday_day,birthday_year\n"
        "\n"
        "April Fool,,,4,31,1990\n"
        "Merge Ok,,,2,29,1900\n"
        "Big Day,,,2,4398046511104,1996\n"
        "Leap Ok,,,2,29,2024\n"
    )
    res = client.post("/contacts/import-csv", json={"family_id": family_id, "csv_text": csv_text}).json()
    assert (res["created"], res["merged"]) == (3, 1)
    assert res["row_errors"] == [
        {"row": 3, "name": "April Fool", "errors": ["INVALID_BIRTHDAY"]},
        {"row": 4, "name": "Merge Ok", "errors": ["INVALID_BIRTHDAY"]},
        {"row": 5, "name": "Big Day", "errors": ["INVALID_BIRTHDAY"]},
    ]
    contacts = {c["full_name"]: c for c in client.get("/contacts", params={"family_id": family_id}).json()}
    for name, expected in (
        ("April Fool", (None, None, None)),
        ("Merge Ok", (5, 10, 1985)),
        ("Big Day", (None, None, None)),
        ("Leap Ok", (2, 29, 2024)),
    ):
        assert tuple(contacts[name][f"birthday_{k}"] for k in ("month", "day", "year")) == expected


def test_csv_import_500_row_limit(api):
    client, family_id = api
    too_many = client.post("/contacts/import-csv", json={"family_id": family_id, "csv_text": _csv_rows(501)})
    assert too_many.status_code == 400 and too_many.json()["detail"]["code"] == "CSV_TOO_MANY_ROWS"
    assert client.get("/contacts", params={"family_id": family_id}).json() == []

    ok_500 = client.post("/contacts/import-csv", json={"family_id": family_id, "csv_text": _csv_rows(500)})
    assert ok_500.status_code == 200 and (ok_500.json()["created"], ok_500.json()["merged"]) == (1, 499)
