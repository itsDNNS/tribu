"""Sync helpers between Contact rows and their FamilyBirthday row.

Contact-synced birthdays are identified by ``FamilyBirthday.contact_id``
(stable FK to ``contacts.id``), not by ``person_name``. A rename on the
contact updates the existing row in place; two contacts with the same
name each own their own row; deleting one contact only affects its own
linked row. Manual birthdays keep ``contact_id = NULL`` and are
unaffected by contact flows.

Family members have their row too (``member_user_id``), from their
profile's date of birth. A contact that is a family member
(``Contact.member_user_id``) gives up its own row while the member has a
birthday, so the person shows once.
"""
from __future__ import annotations

from datetime import date

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app.core.clock import utcnow
from app.core.errors import INVALID_BIRTHDAY, INVALID_DAY, INVALID_MONTH, INVALID_YEAR, error_detail
from app.models import Contact, FamilyBirthday, Membership, User

MIN_BIRTH_YEAR = 1900
LEAP_REFERENCE_YEAR = 2000


def valid_birth_year(year: int | None) -> bool:
    """A year of birth Tribu accepts: from 1900 up to next year."""
    return year is None or MIN_BIRTH_YEAR <= year <= utcnow().year + 1


def is_valid_birthday(month: int | None, day: int | None, year: int | None = None) -> bool:
    """Whether month/day(/year) is a real calendar date (leap year when year is unknown)."""
    if month is None or day is None or not valid_birth_year(year):
        return False
    try:
        date(year if year is not None else LEAP_REFERENCE_YEAR, month, day)
        return True
    except (ValueError, OverflowError):
        return False


def validate_birthday_fields(month: int | None, day: int | None, year: int | None) -> None:
    """Validate optional or complete birthday fields; raise 400 on invalid combinations."""
    if is_valid_birthday(month, day, year):
        return
    if not valid_birth_year(year):
        raise HTTPException(status_code=400, detail=error_detail(INVALID_YEAR))
    if month is None and day is None:
        return
    if month is not None and not (1 <= month <= 12):
        raise HTTPException(status_code=400, detail=error_detail(INVALID_MONTH))
    if day is not None and not (1 <= day <= 31):
        raise HTTPException(status_code=400, detail=error_detail(INVALID_DAY))
    raise HTTPException(status_code=400, detail=error_detail(INVALID_BIRTHDAY))


def family_birthdays(db: Session, family_id: int) -> list[FamilyBirthday]:
    """All valid birthdays for a family, filtering out impossible legacy dates."""
    rows = (
        db.query(FamilyBirthday)
        .filter(FamilyBirthday.family_id == family_id)
        .order_by(FamilyBirthday.month, FamilyBirthday.day)
        .all()
    )
    return [b for b in rows if is_valid_birthday(b.month, b.day, b.year)]


def sync_contact_birthday(
    db: Session,
    family_id: int,
    contact_id: int,
    person_name: str,
    month: int | None,
    day: int | None,
    year: int | None = None,
) -> None:
    """Reconcile the synced birthday row for one contact.

    Creates, updates, or deletes the single ``FamilyBirthday`` row that
    belongs to ``contact_id`` within ``family_id``. ``person_name`` is
    stored on the row as the human-readable label; it is *not* used to
    locate the row.

    The contact is the source of truth, including the year of birth.
    """
    if contact_id is None:
        return

    existing = (
        db.query(FamilyBirthday)
        .filter(
            FamilyBirthday.family_id == family_id,
            FamilyBirthday.contact_id == contact_id,
        )
        .first()
    )

    if _member_has_birthday(db, family_id, contact_id):
        # The member's own birthday stands for the contact.
        if existing:
            db.delete(existing)
        return

    if month and day and person_name:
        if existing:
            existing.person_name = person_name
            existing.month = month
            existing.day = day
            existing.year = year
            return
        db.add(FamilyBirthday(
            family_id=family_id,
            contact_id=contact_id,
            person_name=person_name,
            month=month,
            day=day,
            year=year,
        ))
        return

    if existing:
        db.delete(existing)


def _member_has_birthday(db: Session, family_id: int, contact_id: int) -> bool:
    member_id = db.query(Contact.member_user_id).filter(Contact.id == contact_id).scalar()
    if not member_id:
        return False
    return (
        db.query(Membership.id)
        .filter(
            Membership.family_id == family_id,
            Membership.user_id == member_id,
            Membership.date_of_birth.isnot(None),
        )
        .first()
        is not None
    )


def member_display_name(user: User) -> str:
    return (user.display_name or "").strip() or (user.email or "").split("@")[0]


def sync_member_birthday(db: Session, family_id: int, user_id: int) -> None:
    """Keep a member's row in the list in step with their profile, and the
    rows of contacts that are this member."""
    membership = (
        db.query(Membership)
        .filter(Membership.family_id == family_id, Membership.user_id == user_id)
        .first()
    )
    existing = (
        db.query(FamilyBirthday)
        .filter(FamilyBirthday.family_id == family_id, FamilyBirthday.member_user_id == user_id)
        .first()
    )
    born = membership.date_of_birth if membership else None
    if born is None:
        if existing:
            db.delete(existing)
    else:
        user = db.query(User).filter(User.id == user_id).first()
        name = member_display_name(user) if user else ""
        if existing:
            existing.person_name = name
            existing.month, existing.day, existing.year = born.month, born.day, born.year
        else:
            db.add(FamilyBirthday(
                family_id=family_id,
                member_user_id=user_id,
                person_name=name,
                month=born.month,
                day=born.day,
                year=born.year,
            ))
    db.flush()
    # Contacts that are this member give up or take back their own row.
    for contact in db.query(Contact).filter(Contact.family_id == family_id, Contact.member_user_id == user_id):
        sync_contact_birthday(
            db, family_id, contact.id, contact.full_name,
            contact.birthday_month, contact.birthday_day, contact.birthday_year,
        )


def delete_synced_birthday_for_contact(
    db: Session,
    family_id: int,
    contact_id: int,
) -> None:
    """Remove the synced birthday row for a contact being deleted.

    Only targets the row with matching ``contact_id``, so a manual
    birthday that happens to share the contact's name/date is left
    alone, and a second same-name contact's row is unaffected.
    """
    if contact_id is None:
        return
    (
        db.query(FamilyBirthday)
        .filter(
            FamilyBirthday.family_id == family_id,
            FamilyBirthday.contact_id == contact_id,
        )
        .delete(synchronize_session=False)
    )


def backfill_contact_id_from_name_match(conn: Connection) -> int:
    """Conservatively link legacy unlinked birthday rows to contacts.

    A legacy row (``contact_id IS NULL``) is linked to a contact only
    when, within the same family, the tuple ``(person_name, month, day)``
    matches *exactly one* contact's ``(full_name, birthday_month,
    birthday_day)`` AND *exactly one* unlinked birthday row. Any
    ambiguity (multiple same-name+date contacts, multiple same-name+date
    birthday rows, a birthday that already links to a different
    contact) is left untouched so no user data is silently collapsed or
    reassigned.

    Returns the number of rows updated. Exposed as a plain helper so the
    alembic migration and unit tests can call it against a live
    connection.
    """
    contact_rows = conn.execute(text(
        """
        SELECT family_id, full_name, birthday_month, birthday_day, MIN(id) AS contact_id
        FROM contacts
        WHERE birthday_month IS NOT NULL
          AND birthday_day IS NOT NULL
          AND full_name IS NOT NULL
        GROUP BY family_id, full_name, birthday_month, birthday_day
        HAVING COUNT(*) = 1
        """
    )).fetchall()

    updated = 0
    for row in contact_rows:
        params = {
            "family_id": row[0],
            "full_name": row[1],
            "month": row[2],
            "day": row[3],
            "contact_id": row[4],
        }
        birthday_rows = conn.execute(text(
            """
            SELECT id FROM family_birthdays
            WHERE family_id = :family_id
              AND person_name = :full_name
              AND month = :month
              AND day = :day
              AND contact_id IS NULL
            """
        ), params).fetchall()
        if len(birthday_rows) != 1:
            continue
        # Guard against double-linking the same contact_id (would fail
        # the partial unique index anyway, but fail early and skip).
        already_linked = conn.execute(text(
            "SELECT 1 FROM family_birthdays WHERE family_id = :family_id AND contact_id = :contact_id"
        ), params).fetchone()
        if already_linked is not None:
            continue
        conn.execute(text(
            "UPDATE family_birthdays SET contact_id = :contact_id WHERE id = :birthday_id"
        ), {"contact_id": params["contact_id"], "birthday_id": birthday_rows[0][0]})
        updated += 1
    return updated
