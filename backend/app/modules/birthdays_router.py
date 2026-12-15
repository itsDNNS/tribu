from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core import cache
from app.core.deps import current_user, ensure_family_membership
from app.core.scopes import require_scope
from app.core.webhooks import dispatch_webhook_event
from app.database import get_db
from app.core.contact_birthdays import family_birthdays, sync_contact_birthday, validate_birthday_fields
from app.models import Contact, FamilyBirthday, User
from app.schemas import AUTH_RESPONSES, CRUD_RESPONSES, BirthdayCreate, BirthdayUpdate, BirthdayResponse
from app.core.errors import error_detail, BIRTHDAY_FROM_PROFILE, BIRTHDAY_NOT_FOUND

router = APIRouter(prefix="/birthdays", tags=["birthdays"], responses={**AUTH_RESPONSES})

# Birthdays belong to contacts: adding one here adds a contact with that
# name and date, and changes go to the contact, so the list below keeps
# following the contacts (see migration 0072).


def _contact_for(db: Session, birthday: FamilyBirthday):
    if birthday.contact_id is None:
        return None
    return db.query(Contact).filter(Contact.id == birthday.contact_id).first()


def _refuse_member_birthday(birthday: FamilyBirthday) -> None:
    # A member's birthday follows their profile.
    if birthday.member_user_id is not None:
        raise HTTPException(status_code=400, detail=error_detail(BIRTHDAY_FROM_PROFILE))


@router.get(
    "",
    response_model=list[BirthdayResponse],
    summary="List birthdays",
    description="Return all birthday entries for a family sorted by month and day. Scope: `birthdays:read`.",
    response_description="List of birthday entries",
)
def list_birthdays(
    family_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("birthdays:read"),
):
    ensure_family_membership(db, user.id, family_id)
    return family_birthdays(db, family_id)


@router.post(
    "",
    response_model=BirthdayResponse,
    summary="Create a birthday",
    description="Add a birthday for a person: creates a contact with that name and date, which the birthday list follows. Scope: `birthdays:write`.",
    response_description="The created birthday entry",
)
def create_birthday(
    payload: BirthdayCreate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("birthdays:write"),
):
    ensure_family_membership(db, user.id, payload.family_id)
    validate_birthday_fields(payload.month, payload.day, payload.year)

    contact = Contact(
        family_id=payload.family_id,
        full_name=payload.person_name,
        birthday_month=payload.month,
        birthday_day=payload.day,
        birthday_year=payload.year,
    )
    db.add(contact)
    db.flush()
    sync_contact_birthday(db, contact.family_id, contact.id, contact.full_name, payload.month, payload.day, payload.year)
    db.flush()
    birthday = db.query(FamilyBirthday).filter(FamilyBirthday.contact_id == contact.id).one()
    db.commit()
    db.refresh(birthday)
    cache.invalidate_pattern(f"tribu:dashboard:{payload.family_id}:*")
    dispatch_webhook_event(
        db,
        family_id=birthday.family_id,
        event_type="birthday.created",
        data={"birthday_id": birthday.id, "person_name": birthday.person_name, "month": birthday.month, "day": birthday.day},
    )
    return birthday


@router.patch(
    "/{birthday_id}",
    response_model=BirthdayResponse,
    responses={**CRUD_RESPONSES},
    summary="Update a birthday",
    description="Partially update a birthday entry. Scope: `birthdays:write`.",
    response_description="The updated birthday entry",
)
def update_birthday(
    birthday_id: int,
    payload: BirthdayUpdate,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("birthdays:write"),
):
    birthday = db.query(FamilyBirthday).filter(FamilyBirthday.id == birthday_id).first()
    if not birthday:
        raise HTTPException(status_code=404, detail=error_detail(BIRTHDAY_NOT_FOUND))
    ensure_family_membership(db, user.id, birthday.family_id)
    _refuse_member_birthday(birthday)

    month = payload.month if payload.month is not None else birthday.month
    day = payload.day if payload.day is not None else birthday.day
    year = payload.year if "year" in payload.model_fields_set else birthday.year
    if payload.month is not None or payload.day is not None or "year" in payload.model_fields_set:
        validate_birthday_fields(month, day, year)

    if payload.person_name is not None:
        birthday.person_name = payload.person_name
    birthday.month = month
    birthday.day = day
    birthday.year = year

    contact = _contact_for(db, birthday)
    if contact is not None:
        contact.full_name = birthday.person_name
        contact.birthday_month = birthday.month
        contact.birthday_day = birthday.day
        contact.birthday_year = birthday.year

    db.commit()
    db.refresh(birthday)
    cache.invalidate_pattern(f"tribu:dashboard:{birthday.family_id}:*")
    return birthday


@router.delete(
    "/{birthday_id}",
    status_code=204,
    responses={**CRUD_RESPONSES},
    summary="Delete a birthday",
    description="Remove a birthday entry. Scope: `birthdays:write`.",
)
def delete_birthday(
    birthday_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    _scope=require_scope("birthdays:write"),
):
    birthday = db.query(FamilyBirthday).filter(FamilyBirthday.id == birthday_id).first()
    if not birthday:
        raise HTTPException(status_code=404, detail=error_detail(BIRTHDAY_NOT_FOUND))
    ensure_family_membership(db, user.id, birthday.family_id)
    _refuse_member_birthday(birthday)

    family_id = birthday.family_id
    contact = _contact_for(db, birthday)
    if contact is not None:
        # The person stays a contact; only the birthday goes.
        contact.birthday_month = None
        contact.birthday_day = None
        contact.birthday_year = None
    db.delete(birthday)
    db.commit()
    cache.invalidate_pattern(f"tribu:dashboard:{family_id}:*")
