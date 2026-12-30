
from app.core.clock import utcnow, utcnow_aware

from sqlalchemy import BigInteger, CheckConstraint, Column, Date, Float, Index, Integer, String, ForeignKey, UniqueConstraint, DateTime, Boolean, func, Text, JSON, false, text, Time
from sqlalchemy.orm import query_expression, relationship

from .database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    # Nullable so SSO-only users (who never set a local password) can
    # still exist. verify_password refuses anything that is not a
    # bcrypt envelope, so an absent hash cannot be coerced into a
    # successful password login.
    password_hash = Column(String, nullable=True)
    display_name = Column(String, nullable=False)
    profile_image = Column(String, nullable=True)  # bounded, metadata-free source; never served
    # Derived square WebP sizes (app.core.avatars) that the API hands out.
    profile_image_small = Column(String, nullable=True)
    profile_image_large = Column(String, nullable=True)
    must_change_password = Column(Boolean, nullable=False, default=False, server_default="false")
    has_completed_onboarding = Column(Boolean, nullable=False, default=False, server_default="false")
    session_invalidated_at = Column(DateTime(timezone=True), nullable=True)
    # Second login step (app.core.mfa); the secret is only set once a code confirmed it.
    totp_secret = Column(String(64), nullable=True)
    mfa_enabled_at = Column(DateTime(timezone=True), nullable=True)
    totp_last_step = Column(BigInteger, nullable=True)
    mfa_failed_attempts = Column(Integer, nullable=False, default=0, server_default="0")
    mfa_last_failed_at = Column(DateTime(timezone=True), nullable=True)

    memberships = relationship("Membership", back_populates="user", cascade="all, delete-orphan")
    personal_access_tokens = relationship("PersonalAccessToken", back_populates="user", cascade="all, delete-orphan")
    oidc_identities = relationship("OIDCIdentity", back_populates="user", cascade="all, delete-orphan")
    sessions = relationship("UserSession", back_populates="user", cascade="all, delete-orphan")
    mfa_recovery_codes = relationship("MfaRecoveryCode", cascade="all, delete-orphan")


class MfaRecoveryCode(Base):
    """A single-use code that replaces the authenticator app once."""
    __tablename__ = "mfa_recovery_codes"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    code_lookup = Column(String(64), nullable=False)


class UserSession(Base):
    __tablename__ = "user_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_lookup = Column(String(64), unique=True, nullable=False, index=True)
    token_hash = Column(String(256), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow_aware)
    last_used_at = Column(DateTime(timezone=True), nullable=False, default=utcnow_aware)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True, index=True)

    user = relationship("User", back_populates="sessions")


class Family(Base):
    __tablename__ = "families"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    # Optional place for the shared-display weather card (Open-Meteo); unset hides weather.
    weather_location_name = Column(String(120), nullable=True)
    weather_latitude = Column(Float, nullable=True)
    weather_longitude = Column(Float, nullable=True)
    # Optional areas the family does not use (Tribu 2.0, R4), as navigation
    # keys such as "recipes"; they leave navigation, search and "+".
    hidden_areas = Column(JSON, nullable=True)
    # Families that do not sort their shopping by category turn it off
    # (discussion #512); items keep their categories for when it comes back.
    shopping_categories = Column(Boolean, nullable=False, default=True, server_default="true")

    memberships = relationship("Membership", back_populates="family", cascade="all, delete-orphan")
    calendar_events = relationship("CalendarEvent", back_populates="family", cascade="all, delete-orphan")
    calendar_subscriptions = relationship("CalendarSubscription", back_populates="family", cascade="all, delete-orphan")
    birthdays = relationship("FamilyBirthday", back_populates="family", cascade="all, delete-orphan")
    tasks = relationship("Task", back_populates="family", cascade="all, delete-orphan")
    shopping_lists = relationship("ShoppingList", back_populates="family", cascade="all, delete-orphan")
    product_preferences = relationship("FamilyProductPreference", back_populates="family", cascade="all, delete-orphan")
    shopping_templates = relationship("ShoppingTemplate", back_populates="family", cascade="all, delete-orphan")
    shopping_store_links = relationship("ShoppingStoreLink", back_populates="family", cascade="all, delete-orphan")
    household_templates = relationship("HouseholdTemplate", back_populates="family", cascade="all, delete-orphan")
    recipes = relationship("Recipe", back_populates="family", cascade="all, delete-orphan")
    invitations = relationship("FamilyInvitation", back_populates="family", cascade="all, delete-orphan")
    reward_currency = relationship("RewardCurrency", back_populates="family", uselist=False, cascade="all, delete-orphan")
    display_devices = relationship("DisplayDevice", back_populates="family", cascade="all, delete-orphan")
    household_activities = relationship("HouseholdActivity", back_populates="family", cascade="all, delete-orphan")
    quick_capture_items = relationship("QuickCaptureItem", back_populates="family", cascade="all, delete-orphan")
    setup_checklist = relationship("FamilySetupChecklist", back_populates="family", uselist=False, cascade="all, delete-orphan")
    webhook_endpoints = relationship("WebhookEndpoint", back_populates="family", cascade="all, delete-orphan")
    notification_destinations = relationship("NotificationDestination", back_populates="family", cascade="all, delete-orphan")
    school_timetables = relationship("SchoolTimetable", back_populates="family", cascade="all, delete-orphan")
    duties = relationship("Duty", back_populates="family", cascade="all, delete-orphan")


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("user_id", "family_id", name="uq_membership_user_family"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False)
    role = Column(String, nullable=False, default="member")
    is_adult = Column(Boolean, nullable=False, default=False)
    color = Column(String, nullable=True)
    date_of_birth = Column(Date, nullable=True)
    # The wish this member saves stars for.
    reward_goal_id = Column(Integer, ForeignKey("rewards.id", ondelete="SET NULL"), nullable=True)

    user = relationship("User", back_populates="memberships")
    family = relationship("Family", back_populates="memberships")


class CalendarEvent(Base):
    __tablename__ = "calendar_events"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    description = Column(String, nullable=True)
    location = Column(String, nullable=True)
    starts_at = Column(DateTime, nullable=False)
    ends_at = Column(DateTime, nullable=True)
    all_day = Column(Boolean, nullable=False, default=False)
    # Local presentation preference, independent of calendar/DAV event semantics.
    display_as_context = Column(Boolean, nullable=False, default=False, server_default=false())
    recurrence = Column(String, nullable=True)
    recurrence_end = Column(DateTime, nullable=True)
    # Weekdays (0 = Monday) a weekly or biweekly series repeats on. NULL
    # means only the weekday of starts_at.
    recurrence_weekdays = Column(JSON, nullable=True)
    excluded_dates = Column(JSON, nullable=True)
    assigned_to = Column(JSON, nullable=True)
    color = Column(String, nullable=True)
    category = Column(String, nullable=True)
    icon = Column(String(50), nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Only the creator gets the reminder before the event starts, for every
    # occurrence of a series. Only the creator can change it; DAV clients and
    # feeds cannot. Without a creator in the family everyone is reminded.
    remind_only_creator = Column(Boolean, nullable=False, default=False, server_default=false())
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(
        DateTime,
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )
    # CalDAV identity. ical_uid is the VEVENT UID the client picked, and
    # dav_href is the path segment under the collection (for example
    # "ABCD-1234.ics"). Both are unique per family; the storage plugin
    # writes them on PUT and resolves hrefs/UIDs back to rows on
    # subsequent GET/PROPFIND. ICS imports also write the source UID
    # into ical_uid so a re-import of the same feed updates the same
    # row instead of duplicating it.
    ical_uid = Column(String(200), nullable=True)
    dav_href = Column(String(250), nullable=True)
    # RFC 5545 RECURRENCE-ID: set on a row that replaces one occurrence
    # of the recurring series with the same ical_uid, holding that
    # occurrence's original start (local wall time, like starts_at).
    # A row that also has a recurrence changes this and all following
    # occurrences (RANGE=THISANDFUTURE): it continues the series from
    # there, and earlier series rows end before it.
    # The series row itself keeps it NULL, so (family_id, ical_uid,
    # recurrence_id) identifies a VEVENT. Such rows carry no dav_href;
    # CalDAV serves them inside the series resource.
    recurrence_id = Column(DateTime, nullable=True)
    # The VEVENT a DAV client last wrote, so what Tribu does not model
    # (alarms, URL, transparency, the client's own categories) comes back
    # on the next GET; Tribu's own fields always override it.
    raw_vevent = Column(Text, nullable=True)

    # Provenance for non-local events so the UI can show where an event
    # came from and edits can be steered safely. ``source_type`` is one
    # of "local" (created in Tribu), "import" (uploaded ICS), or
    # "subscription" (refreshed from a remote URL). Existing rows
    # default to "local" via the migration's server_default.
    source_type = Column(
        String(20),
        nullable=False,
        default="local",
        server_default="local",
    )
    source_name = Column(String(200), nullable=True)
    source_url = Column(String(500), nullable=True)
    imported_at = Column(DateTime, nullable=True)
    last_synced_at = Column(DateTime, nullable=True)
    sync_status = Column(String(20), nullable=True)
    subscription_id = Column(Integer, ForeignKey("calendar_subscriptions.id", ondelete="SET NULL"), nullable=True, index=True)

    __table_args__ = (
        Index(
            "uq_calendar_events_family_uid",
            "family_id",
            "ical_uid",
            unique=True,
            postgresql_where=text("recurrence_id IS NULL"),
            sqlite_where=text("recurrence_id IS NULL"),
        ),
        Index(
            "uq_calendar_events_family_uid_recurrence",
            "family_id",
            "ical_uid",
            "recurrence_id",
            unique=True,
        ),
        UniqueConstraint("family_id", "dav_href", name="uq_calendar_events_family_href"),
    )

    family = relationship("Family", back_populates="calendar_events")
    subscription = relationship("CalendarSubscription", back_populates="events")


class CalendarSubscription(Base):
    __tablename__ = "calendar_subscriptions"
    __table_args__ = (
        UniqueConstraint("family_id", "source_url", name="uq_calendar_subscriptions_family_url"),
        Index("ix_calendar_subscriptions_family_status", "family_id", "status"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(200), nullable=False)
    source_url = Column(String(500), nullable=False)
    color = Column(String(20), nullable=True)
    status = Column(String(20), nullable=False, default="active", server_default="active")
    last_synced_at = Column(DateTime, nullable=True)
    last_sync_status = Column(String(20), nullable=True)
    last_sync_error = Column(String(300), nullable=True)
    last_created = Column(Integer, nullable=False, default=0, server_default="0")
    last_updated = Column(Integer, nullable=False, default=0, server_default="0")
    last_skipped = Column(Integer, nullable=False, default=0, server_default="0")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="calendar_subscriptions")
    events = relationship("CalendarEvent", back_populates="subscription")
    syncs = relationship("CalendarSubscriptionSync", back_populates="subscription", cascade="all, delete-orphan", order_by="CalendarSubscriptionSync.started_at.desc()")


class CalendarSubscriptionSync(Base):
    __tablename__ = "calendar_subscription_syncs"
    __table_args__ = (Index("ix_calendar_subscription_syncs_subscription_started", "subscription_id", "started_at"),)

    id = Column(Integer, primary_key=True, index=True)
    subscription_id = Column(Integer, ForeignKey("calendar_subscriptions.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    started_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())
    finished_at = Column(DateTime, nullable=True)
    status = Column(String(20), nullable=False)
    created = Column(Integer, nullable=False, default=0, server_default="0")
    updated = Column(Integer, nullable=False, default=0, server_default="0")
    skipped = Column(Integer, nullable=False, default=0, server_default="0")
    error_count = Column(Integer, nullable=False, default=0, server_default="0")
    error_summary = Column(String(300), nullable=True)

    subscription = relationship("CalendarSubscription", back_populates="syncs")


class FamilyBirthday(Base):
    __tablename__ = "family_birthdays"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    person_name = Column(String, nullable=False)
    month = Column(Integer, nullable=False)
    day = Column(Integer, nullable=False)
    year = Column(Integer, nullable=True)
    # Nullable link to the originating Contact row. NULL means the
    # birthday was entered manually; a non-null value means the row is
    # synced from a contact and must be located and maintained by
    # contact identity, not by person_name.
    contact_id = Column(
        Integer,
        ForeignKey("contacts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # A family member's own birthday (their profile), kept here so the
    # calendar, Today, displays, reminders and phones read one list.
    member_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    __table_args__ = (
        # At most one synced birthday per (family, contact). Partial so
        # manual rows (contact_id IS NULL) can coexist freely.
        Index(
            "uq_family_birthdays_family_contact",
            "family_id",
            "contact_id",
            unique=True,
            sqlite_where=text("contact_id IS NOT NULL"),
            postgresql_where=text("contact_id IS NOT NULL"),
        ),
    )

    family = relationship("Family", back_populates="birthdays")
    contact = relationship("Contact", back_populates="birthday_entry")


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    description = Column(String, nullable=True)
    status = Column(String, nullable=False, default="open")
    priority = Column(String, nullable=False, default="normal")
    due_date = Column(DateTime, nullable=True)
    due_is_date = Column(Boolean, nullable=False, default=False, server_default="false")
    recurrence = Column(String, nullable=True)
    assigned_to_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(
        DateTime,
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )
    completed_at = Column(DateTime, nullable=True)
    token_reward_amount = Column(Integer, nullable=True)
    token_require_confirmation = Column(Boolean, nullable=False, default=True, server_default="true")
    vtodo_uid = Column(String(200), nullable=True)
    dav_href = Column(String(250), nullable=True)
    raw_vtodo = Column(Text, nullable=True)
    # The weekly duty and date this task was created for (see app.core.duties).
    duty_id = Column(Integer, ForeignKey("duties.id", ondelete="SET NULL"), nullable=True)
    duty_date = Column(Date, nullable=True)

    __table_args__ = (
        Index("uq_tasks_family_vtodo_uid", "family_id", "vtodo_uid", unique=True),
        Index("uq_tasks_family_dav_href", "family_id", "dav_href", unique=True),
        Index("uq_tasks_duty_date", "duty_id", "duty_date", unique=True),
    )

    family = relationship("Family", back_populates="tasks")


class Duty(Base):
    """A recurring household duty with a default person per weekday.

    Tasks for the coming days are created from it; DutyException rows
    change single dates without touching the weekly pattern.
    """

    __tablename__ = "duties"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(240), nullable=False)
    # Local wall time the duty is due; None means the whole day.
    due_time = Column(Time, nullable=True)
    # Monday of a week A when people alternate every other week; None means every week alike.
    alternate_from = Column(Date, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="duties")
    slots = relationship("DutySlot", back_populates="duty", cascade="all, delete-orphan", order_by="DutySlot.weekday")
    exceptions = relationship("DutyException", back_populates="duty", cascade="all, delete-orphan", order_by="DutyException.date")
    pauses = relationship("DutyPause", back_populates="duty", cascade="all, delete-orphan", order_by="DutyPause.start")


class DutySlot(Base):
    __tablename__ = "duty_slots"
    __table_args__ = (UniqueConstraint("duty_id", "weekday", name="uq_duty_slot_weekday"),)

    id = Column(Integer, primary_key=True, index=True)
    duty_id = Column(Integer, ForeignKey("duties.id", ondelete="CASCADE"), nullable=False, index=True)
    weekday = Column(Integer, nullable=False)  # 0 = Monday
    assigned_to_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Who does it in week B of a duty that alternates.
    alternate_assigned_to_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Local time on this weekday when it differs from the duty's time.
    due_time = Column(Time, nullable=True)

    duty = relationship("Duty", back_populates="slots")


class DutyException(Base):
    """Someone else takes one date of a duty, or the date is skipped."""

    __tablename__ = "duty_exceptions"
    __table_args__ = (UniqueConstraint("duty_id", "date", name="uq_duty_exception_date"),)

    id = Column(Integer, primary_key=True, index=True)
    duty_id = Column(Integer, ForeignKey("duties.id", ondelete="CASCADE"), nullable=False, index=True)
    date = Column(Date, nullable=False)
    assigned_to_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    skipped = Column(Boolean, nullable=False, default=False, server_default="false")

    duty = relationship("Duty", back_populates="exceptions")


class DutyPause(Base):
    """A time without the duty, for example school holidays (both days included)."""

    __tablename__ = "duty_pauses"

    id = Column(Integer, primary_key=True, index=True)
    duty_id = Column(Integer, ForeignKey("duties.id", ondelete="CASCADE"), nullable=False, index=True)
    start = Column(Date, nullable=False)
    end = Column(Date, nullable=False)

    duty = relationship("Duty", back_populates="pauses")


class DavSyncSnapshot(Base):
    """What a DAV collection held when a sync token was handed out.

    ``state`` maps each resource href to its ETag. Comparing it with the
    current state answers an incremental sync-collection REPORT: changed
    and new hrefs, and hrefs that are gone (RFC 6578).
    """

    __tablename__ = "dav_sync_snapshots"

    id = Column(Integer, primary_key=True)
    collection_key = Column(String(120), nullable=False)
    token = Column(String(64), nullable=False)
    state = Column(Text, nullable=False)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    __table_args__ = (
        UniqueConstraint("collection_key", "token", name="uq_dav_sync_snapshots_key_token"),
        Index("ix_dav_sync_snapshots_key_created", "collection_key", "created_at"),
    )


class Contact(Base):
    __tablename__ = "contacts"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    full_name = Column(String, nullable=False)
    email = Column(String, nullable=True)
    phone = Column(String, nullable=True)
    birthday_month = Column(Integer, nullable=True)
    birthday_day = Column(Integer, nullable=True)
    # The year of birth when known; shows the age. Birthdays are part of
    # the contact, and family_birthdays follows it for the calendar.
    birthday_year = Column(Integer, nullable=True)
    # The family member this contact is (the phone's "Hannelore Müller"
    # for member "Hannelore"); their birthday then stands for both.
    member_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(
        DateTime,
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )
    # CardDAV identity: the vCard UID the client picked plus the href
    # path segment inside the address-book collection. Both unique per
    # family, backfilled for legacy rows.
    vcard_uid = Column(String(200), nullable=True)
    dav_href = Column(String(250), nullable=True)
    # Passthrough of the most recently uploaded VCARD so client-only
    # fields (ORG, ADR, NOTE, secondary EMAIL/TEL) round-trip on the
    # next GET. Tribu's own UI still renders from the structured
    # columns above.
    raw_vcard = Column(Text, nullable=True)

    __table_args__ = (
        UniqueConstraint("family_id", "vcard_uid", name="uq_contacts_family_uid"),
        UniqueConstraint("family_id", "dav_href", name="uq_contacts_family_href"),
    )

    birthday_entry = relationship(
        "FamilyBirthday",
        back_populates="contact",
        uselist=False,
        passive_deletes=True,
    )


class ContactMemberDismissal(Base):
    """A contact someone said is not this family member."""

    __tablename__ = "contact_member_dismissals"
    __table_args__ = (UniqueConstraint("contact_id", "member_user_id", name="uq_contact_member_dismissal"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False)
    member_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.now())


class ContactDuplicateDismissal(Base):
    """Two contacts someone marked as different people, so they are not
    suggested as duplicates again."""

    __tablename__ = "contact_duplicate_dismissals"

    id = Column(Integer, primary_key=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    first_contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False)
    second_contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    __table_args__ = (
        UniqueConstraint("first_contact_id", "second_contact_id", name="uq_contact_duplicate_dismissals_pair"),
    )


class OIDCIdentity(Base):
    """External identity at an OIDC provider linked to a local user.

    The (issuer, subject) pair is the stable identifier per the OIDC
    spec: ``sub`` is guaranteed not to be reassigned while the account
    exists at the issuer, and the issuer URL scopes the namespace so
    two different IdPs cannot collide on the same ``sub``. Email can
    change, so it is kept only as ``email_at_login`` for audit.
    """
    __tablename__ = "oidc_identities"
    __table_args__ = (
        UniqueConstraint("issuer", "subject", name="uq_oidc_identities_issuer_subject"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    issuer = Column(String(500), nullable=False)
    subject = Column(String(255), nullable=False)
    email_at_login = Column(String, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    last_login_at = Column(DateTime, nullable=True)

    user = relationship("User", back_populates="oidc_identities")


class PersonalAccessToken(Base):
    __tablename__ = "personal_access_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    token_hash = Column(String(256), unique=True, nullable=False, index=True)
    token_lookup = Column(String(64), unique=True, nullable=True, index=True)
    scopes = Column(String, nullable=False, default="*")
    expires_at = Column(DateTime, nullable=True)
    last_used_at = Column(DateTime, nullable=True)
    last_dav_success_at = Column(DateTime, nullable=True)
    last_dav_failure_at = Column(DateTime, nullable=True)
    last_dav_failure_reason = Column(String(40), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    user = relationship("User", back_populates="personal_access_tokens")


class SchoolTimetable(Base):
    __tablename__ = "school_timetables"
    __table_args__ = (Index("ix_school_timetables_family_name", "family_id", "name"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(160), nullable=False)
    class_label = Column(String(80), nullable=True)
    include_saturday = Column(Boolean, nullable=False, default=False, server_default="false")
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="school_timetables")
    periods = relationship(
        "SchoolTimetablePeriod",
        back_populates="timetable",
        cascade="all, delete-orphan",
        order_by="SchoolTimetablePeriod.position",
    )
    lessons = relationship(
        "SchoolTimetableLesson",
        back_populates="timetable",
        cascade="all, delete-orphan",
    )
    assignments = relationship(
        "SchoolTimetableAssignment",
        back_populates="timetable",
        cascade="all, delete-orphan",
        order_by="SchoolTimetableAssignment.id",
    )


class SchoolTimetableAssignment(Base):
    __tablename__ = "school_timetable_assignments"
    __table_args__ = (UniqueConstraint("timetable_id", "member_user_id", name="uq_school_timetable_member"),)

    id = Column(Integer, primary_key=True, index=True)
    timetable_id = Column(Integer, ForeignKey("school_timetables.id", ondelete="CASCADE"), nullable=False, index=True)
    member_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    timetable = relationship("SchoolTimetable", back_populates="assignments")
    member = relationship("User")


class SchoolTimetablePeriod(Base):
    __tablename__ = "school_timetable_periods"
    __table_args__ = (UniqueConstraint("timetable_id", "position", name="uq_school_timetable_period_position"),)

    id = Column(Integer, primary_key=True, index=True)
    timetable_id = Column(Integer, ForeignKey("school_timetables.id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, nullable=False)
    label = Column(String(80), nullable=False)
    start_time = Column(Time, nullable=False)
    end_time = Column(Time, nullable=False)
    kind = Column(String(20), nullable=False, default="lesson", server_default="lesson")
    break_label = Column(String(120), nullable=True)

    timetable = relationship("SchoolTimetable", back_populates="periods")
    lessons = relationship("SchoolTimetableLesson", back_populates="period")


class SchoolTimetableLesson(Base):
    __tablename__ = "school_timetable_lessons"
    __table_args__ = (UniqueConstraint("timetable_id", "weekday", "period_id", name="uq_school_timetable_lesson_slot"),)

    id = Column(Integer, primary_key=True, index=True)
    timetable_id = Column(Integer, ForeignKey("school_timetables.id", ondelete="CASCADE"), nullable=False, index=True)
    weekday = Column(Integer, nullable=False, index=True)
    period_id = Column(Integer, ForeignKey("school_timetable_periods.id", ondelete="CASCADE"), nullable=False, index=True)
    subject = Column(String(160), nullable=False)
    room = Column(String(80), nullable=True)
    teacher = Column(String(120), nullable=True)
    color = Column(String(20), nullable=True)

    timetable = relationship("SchoolTimetable", back_populates="lessons")
    period = relationship("SchoolTimetablePeriod", back_populates="lessons")


class DisplayDevice(Base):
    """Shared home display identity (e.g. wall tablet showing the family dashboard).

    A DisplayDevice is intentionally NOT a User and NOT a Membership.
    The device holds its own bearer token (prefix ``tribu_display_``)
    that is stored hashed at rest, with a separate sha256 lookup
    fingerprint for indexed equality lookup. The token is bound to a
    single ``family_id`` at creation time and grants read-only access
    to a curated, family-bound set of display endpoints. Revocation is
    soft (``revoked_at``) so tokens stay auditable after they stop
    working.
    """
    __tablename__ = "display_devices"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    member_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String(120), nullable=False)
    token_lookup = Column(String(64), unique=True, nullable=False, index=True)
    token_hash = Column(String(256), nullable=False)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    last_used_at = Column(DateTime, nullable=True)
    revoked_at = Column(DateTime, nullable=True)
    display_mode = Column(String(16), nullable=False, server_default="tablet", default="tablet")
    refresh_interval_seconds = Column(Integer, nullable=False, server_default="60", default=60)
    layout_preset = Column(String(64), nullable=False, server_default="stage", default="stage")
    layout_config = Column(JSON, nullable=True)

    family = relationship("Family", back_populates="display_devices")


class ShoppingList(Base):
    __tablename__ = "shopping_lists"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    category_order = Column(JSON, nullable=True)
    icon = Column(String(20), nullable=False, default="cart", server_default="cart")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    # Who is out shopping with this list right now (Tribu 2.0, L4).
    shopper_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    shopping_since = Column(DateTime, nullable=True)

    family = relationship("Family", back_populates="shopping_lists")
    items = relationship("ShoppingItem", back_populates="shopping_list", cascade="all, delete-orphan")
    shopper = relationship("User", foreign_keys=[shopper_user_id])


class ShoppingItem(Base):
    __tablename__ = "shopping_items"

    id = Column(Integer, primary_key=True, index=True)
    list_id = Column(Integer, ForeignKey("shopping_lists.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    notes = Column(String(500), nullable=True)
    photo = Column(Text, nullable=True)
    # Square 128 px WebP of the photo; lists show it instead of the full photo.
    photo_thumbnail = Column(Text, nullable=True)
    priority = Column(String(10), nullable=False, default="normal", server_default="normal")
    archived = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    spec = Column(String, nullable=True)
    category = Column(String, nullable=True)
    checked = Column(Boolean, nullable=False, default=False)
    checked_at = Column(DateTime, nullable=True)
    added_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    position = Column(Integer, nullable=False, default=0)
    # The recipes or meals it was added for, e.g. "Lasagne, Pancakes" (L5).
    source = Column(String(200), nullable=True)

    shopping_list = relationship("ShoppingList", back_populates="items")


class FamilyProductPreference(Base):
    __tablename__ = "family_product_preferences"
    __table_args__ = (
        UniqueConstraint("family_id", "normalized_name", name="uq_family_product_preference_family_name"),
        CheckConstraint("length(trim(category)) > 0", name="ck_family_product_preference_category_nonempty"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    normalized_name = Column(String(400), nullable=False)
    category = Column(String, nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="product_preferences")


class ShoppingTemplate(Base):
    __tablename__ = "shopping_templates"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="shopping_templates")
    items = relationship(
        "ShoppingTemplateItem",
        back_populates="template",
        cascade="all, delete-orphan",
        order_by="ShoppingTemplateItem.position",
    )


class ShoppingTemplateItem(Base):
    __tablename__ = "shopping_template_items"

    id = Column(Integer, primary_key=True, index=True)
    template_id = Column(Integer, ForeignKey("shopping_templates.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    spec = Column(String, nullable=True)
    category = Column(String, nullable=True)
    position = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    template = relationship("ShoppingTemplate", back_populates="items")


class ShoppingStoreLink(Base):
    __tablename__ = "shopping_store_links"
    __table_args__ = (
        UniqueConstraint(
            "family_id",
            "normalized_name",
            name="uq_shopping_store_links_family_normalized_name",
        ),
        CheckConstraint(
            "length(trim(name)) > 0",
            name="ck_shopping_store_links_name_nonempty",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    normalized_name = Column(String(240), nullable=False)
    url_template = Column(String(500), nullable=False)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="shopping_store_links")


class HouseholdTemplate(Base):
    __tablename__ = "household_templates"
    __table_args__ = (Index("ix_household_templates_family_created", "family_id", "created_at"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    description = Column(String(300), nullable=True)
    task_items = Column(JSON, nullable=False, default=list, server_default="[]")
    shopping_items = Column(JSON, nullable=False, default=list, server_default="[]")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="household_templates")


class FamilySetupChecklist(Base):
    __tablename__ = "family_setup_checklists"
    __table_args__ = (UniqueConstraint("family_id", name="uq_family_setup_checklists_family"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    completed_steps = Column(JSON, nullable=False, default=list, server_default="[]")
    dismissed = Column(Boolean, nullable=False, default=False, server_default="false")
    dismissed_at = Column(DateTime, nullable=True)
    reset_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="setup_checklist")


class Notification(Base):
    __tablename__ = "notifications"
    # Ids only ever grow, also on SQLite: the live stream and "delete all up
    # to this id" rely on a new notification never reusing a deleted id.
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False)
    type = Column(String, nullable=False)
    title = Column(String, nullable=False)
    body = Column(Text, nullable=True)
    link = Column(String, nullable=True)
    read = Column(Boolean, nullable=False, default=False)
    # Naive UTC like the other timestamps here; the Python default keeps it
    # UTC even when a PostgreSQL session runs in another time zone.
    created_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())
    # Read notifications are cleaned up a while after read_at; time-bound
    # reminders (an event start, a birthday) stop showing at expires_at,
    # read or not.
    read_at = Column(DateTime, nullable=True, index=True)
    expires_at = Column(DateTime, nullable=True, index=True)


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    reminders_enabled = Column(Boolean, nullable=False, default=True)
    reminder_minutes = Column(Integer, nullable=False, default=30)
    reminder_evening_before = Column(Boolean, nullable=False, default=False, server_default=false())
    reminder_evening_all_day = Column(Boolean, nullable=False, default=False, server_default=false())
    quiet_start = Column(String, nullable=True)
    quiet_end = Column(String, nullable=True)
    push_enabled = Column(Boolean, nullable=False, default=False, server_default="false")
    push_categories = Column(JSON, nullable=False, default=dict, server_default="{}")


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    endpoint = Column(Text, nullable=False, unique=True)
    p256dh = Column(Text, nullable=False)
    auth = Column(Text, nullable=False)
    platform = Column(String(20), nullable=False, default="web", server_default="web")
    device_name = Column(String(120), nullable=True)
    # Whether the client shows action buttons itself (Tribu 2.0, N-2); FCM
    # devices without it keep the plain notification payload.
    supports_actions = Column(Boolean, nullable=False, default=False, server_default="false")
    created_at = Column(DateTime, nullable=False, server_default=func.now())


class ReminderSnooze(Base):
    """A reminder someone asked to hear about again later ("Remind me in 1 hour")."""

    __tablename__ = "reminder_snoozes"
    __table_args__ = (
        Index("ix_reminder_snoozes_due", "delivered_at", "remind_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False)
    source_type = Column(String(20), nullable=False)
    source_id = Column(Integer, nullable=False)
    notification_type = Column(String(40), nullable=False)
    title = Column(String(200), nullable=False)
    body = Column(Text, nullable=True)
    link = Column(String, nullable=True)
    remind_at = Column(DateTime, nullable=False)
    delivered_at = Column(DateTime, nullable=True)
    # When the reminder stops being true (the start of the event occurrence
    # it announced), naive UTC. A snooze running out later is dropped.
    expires_at = Column(DateTime, nullable=True)
    # For an occurrence of a series: its original start in local wall time,
    # the key ``EventReminderMute`` uses, kept from the reminder so a mute
    # still matches after the occurrence moved. NULL for a single event and
    # for snoozes older than this column.
    occurrence_start = Column(DateTime, nullable=True)
    # The snoozed event's creation time: event ids can come back for a new
    # event, so a snooze whose event no longer matches is dropped.
    event_created_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())


class EventReminderMute(Base):
    """Someone who no longer wants the reminder before an event starts.

    ``event_id`` is always the series row (or the event itself when it is
    not part of a series). ``occurrence_start`` names one occurrence by its
    original start in local wall time, like ``CalendarEvent.recurrence_id``;
    NULL mutes the whole event or series. Only reminders are affected, not
    who takes part.
    """

    __tablename__ = "event_reminder_mutes"
    __table_args__ = (
        # NULLs never collide in a unique index, so the whole-series mute
        # gets a partial index of its own.
        Index(
            "uq_event_reminder_mutes_series",
            "user_id",
            "event_id",
            unique=True,
            postgresql_where=text("occurrence_start IS NULL"),
            sqlite_where=text("occurrence_start IS NULL"),
        ),
        UniqueConstraint("user_id", "event_id", "occurrence_start", name="uq_event_reminder_mutes_occurrence"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    event_id = Column(Integer, ForeignKey("calendar_events.id", ondelete="CASCADE"), nullable=False, index=True)
    occurrence_start = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow, server_default=func.now())


class NotificationSentLog(Base):
    __tablename__ = "notification_sent_log"

    id = Column(Integer, primary_key=True, index=True)
    source_type = Column(String, nullable=False)
    source_id = Column(Integer, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    sent_at = Column(DateTime, nullable=False, server_default=func.now())
    # Reliability metadata: nullable for legacy rows, populated for rows
    # written by the scheduler since 0032.
    trigger_key = Column(String, nullable=True, index=True)
    status = Column(String, nullable=False, default="pending", server_default="pending")
    delivery_attempts = Column(Integer, nullable=False, default=0, server_default="0")
    last_attempt_at = Column(DateTime, nullable=True)
    last_error = Column(Text, nullable=True)
    delivered_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index(
            "uq_notification_sent_log_user_trigger_key",
            "user_id",
            "trigger_key",
            unique=True,
            sqlite_where=text("trigger_key IS NOT NULL"),
            postgresql_where=text("trigger_key IS NOT NULL"),
        ),
    )


class UserNavOrder(Base):
    __tablename__ = "user_nav_order"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    nav_order = Column(JSON, nullable=False, default=["dashboard", "calendar", "shopping", "tasks", "templates", "contacts", "notifications", "settings"])
    ui_theme = Column(String, nullable=True)
    ui_language = Column(String, nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False)
    admin_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action = Column(String, nullable=False)
    target_user_id = Column(Integer, nullable=True)
    details = Column(JSON, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())


class HouseholdActivity(Base):
    __tablename__ = "household_activity"
    __table_args__ = (
        Index("ix_household_activity_family_created", "family_id", "created_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    actor_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    actor_display_name = Column(String(80), nullable=True)
    action = Column(String(40), nullable=False)
    object_type = Column(String(60), nullable=False)
    object_id = Column(Integer, nullable=True)
    object_label = Column(String(80), nullable=True)
    summary = Column(String(240), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family", back_populates="household_activities")
    actor = relationship("User")


class QuickCaptureItem(Base):
    __tablename__ = "quick_capture_items"
    __table_args__ = (
        Index("ix_quick_capture_family_status_created", "family_id", "status", "created_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    text = Column(String(240), nullable=False)
    status = Column(String(20), nullable=False, default="open", server_default="open")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # A child's entry: it waits for an adult to confirm it (Tribu 2.0, E5).
    is_suggestion = Column(Boolean, nullable=False, default=False, server_default="false")
    converted_to = Column(String(40), nullable=True)
    converted_object_id = Column(Integer, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())

    family = relationship("Family", back_populates="quick_capture_items")
    created_by = relationship("User")

    @property
    def suggested_by_user_id(self) -> int | None:
        """The child who suggested this entry; adults' notes stay anonymous."""
        return self.created_by_user_id if self.is_suggestion else None


class FamilyInvitation(Base):
    __tablename__ = "family_invitations"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    token = Column(String(64), unique=True, nullable=False, index=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    role_preset = Column(String, nullable=False, default="member")
    is_adult_preset = Column(Boolean, nullable=False, default=False)
    max_uses = Column(Integer, nullable=True)
    use_count = Column(Integer, nullable=False, default=0)
    expires_at = Column(DateTime, nullable=False)
    revoked = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family", back_populates="invitations")


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key = Column(String, primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())


class WebhookEndpoint(Base):
    __tablename__ = "webhook_endpoints"
    __table_args__ = (Index("ix_webhook_endpoints_family_active", "family_id", "active"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    url = Column(Text, nullable=False)
    events = Column(JSON, nullable=False, default=list, server_default="[]")
    active = Column(Boolean, nullable=False, default=True, server_default="true")
    secret_header_name = Column(String(80), nullable=True)
    secret_header_value = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())

    family = relationship("Family", back_populates="webhook_endpoints")
    created_by = relationship("User")
    deliveries = relationship("WebhookDelivery", back_populates="endpoint", cascade="all, delete-orphan")


class WebhookDelivery(Base):
    __tablename__ = "webhook_deliveries"
    __table_args__ = (Index("ix_webhook_deliveries_endpoint_created", "endpoint_id", "created_at"),)

    id = Column(Integer, primary_key=True, index=True)
    endpoint_id = Column(Integer, ForeignKey("webhook_endpoints.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(80), nullable=False)
    status = Column(String(20), nullable=False, default="pending", server_default="pending")
    status_code = Column(Integer, nullable=True)
    error = Column(String(240), nullable=True)
    attempted_at = Column(DateTime, nullable=False, server_default=func.now())
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    endpoint = relationship("WebhookEndpoint", back_populates="deliveries")


class NotificationDestination(Base):
    __tablename__ = "notification_destinations"
    __table_args__ = (Index("ix_notification_destinations_family_active", "family_id", "active"),)

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False)
    provider = Column(String(30), nullable=False, default="apprise", server_default="apprise")
    target_url_secret = Column(Text, nullable=False)
    events = Column(JSON, nullable=False, default=list, server_default="[]")
    active = Column(Boolean, nullable=False, default=True, server_default="true")
    respect_quiet_hours = Column(Boolean, nullable=False, default=True, server_default="true")
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow, server_default=func.now())
    last_attempted_at = Column(DateTime, nullable=True)
    last_success_at = Column(DateTime, nullable=True)
    last_status = Column(String(20), nullable=False, default="never", server_default="never")
    last_error = Column(String(80), nullable=True)

    family = relationship("Family", back_populates="notification_destinations")
    created_by = relationship("User")
    deliveries = relationship("NotificationDestinationDelivery", back_populates="destination", cascade="all, delete-orphan")


class NotificationDestinationDelivery(Base):
    __tablename__ = "notification_destination_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "destination_id",
            "event_type",
            "source_type",
            "source_id",
            "trigger_key",
            name="uq_notification_destination_delivery_trigger",
        ),
        Index("ix_notification_destination_deliveries_destination_created", "destination_id", "created_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    destination_id = Column(Integer, ForeignKey("notification_destinations.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(80), nullable=False)
    source_type = Column(String(40), nullable=False)
    source_id = Column(Integer, nullable=False)
    trigger_key = Column(String(200), nullable=False)
    status = Column(String(20), nullable=False, default="pending", server_default="pending")
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    last_attempted_at = Column(DateTime, nullable=True)
    last_success_at = Column(DateTime, nullable=True)
    last_error = Column(String(80), nullable=True)

    destination = relationship("NotificationDestination", back_populates="deliveries")


# ── Reward System ─────────────────────────────────────────


class RewardCurrency(Base):
    __tablename__ = "reward_currencies"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(50), nullable=False)
    icon = Column(String(10), nullable=False, server_default="star")
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family", back_populates="reward_currency")
    earning_rules = relationship("EarningRule", back_populates="currency", cascade="all, delete-orphan")
    rewards = relationship("Reward", back_populates="currency", cascade="all, delete-orphan")
    transactions = relationship("TokenTransaction", back_populates="currency", cascade="all, delete-orphan")


class EarningRule(Base):
    __tablename__ = "earning_rules"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    currency_id = Column(Integer, ForeignKey("reward_currencies.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    amount = Column(Integer, nullable=False)
    require_confirmation = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family")
    currency = relationship("RewardCurrency", back_populates="earning_rules")


class Reward(Base):
    __tablename__ = "rewards"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    currency_id = Column(Integer, ForeignKey("reward_currencies.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    cost = Column(Integer, nullable=False)
    icon = Column(String(10), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    # "personal": bought from one's own stars; "family": everyone puts in.
    kind = Column(String(10), nullable=False, default="personal", server_default="personal")
    # When the family reached and celebrated a family goal.
    achieved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family")
    currency = relationship("RewardCurrency", back_populates="rewards")


class TokenTransaction(Base):
    __tablename__ = "token_transactions"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    currency_id = Column(Integer, ForeignKey("reward_currencies.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(10), nullable=False)
    amount = Column(Integer, nullable=False)
    status = Column(String(10), nullable=False, default="confirmed", server_default="confirmed")
    note = Column(String(200), nullable=True)
    source_task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    source_reward_id = Column(Integer, ForeignKey("rewards.id", ondelete="SET NULL"), nullable=True)
    source_rule_id = Column(Integer, ForeignKey("earning_rules.id", ondelete="SET NULL"), nullable=True)
    confirmed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    confirmed_at = Column(DateTime, nullable=True)
    # An approved wish that was actually given.
    fulfilled_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    family = relationship("Family")
    currency = relationship("RewardCurrency", back_populates="transactions")
    user = relationship("User", foreign_keys=[user_id])
    confirmed_by = relationship("User", foreign_keys=[confirmed_by_user_id])
    source_task = relationship("Task", foreign_keys=[source_task_id])
    source_reward = relationship("Reward", foreign_keys=[source_reward_id])
    source_task_title = query_expression()


class Praise(Base):
    """A thank-you from one member to another, with or without stars."""

    __tablename__ = "praises"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    to_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    message = Column(String(200), nullable=False)
    amount = Column(Integer, nullable=False, default=0, server_default="0")
    transaction_id = Column(Integer, ForeignKey("token_transactions.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())


# ── Gift List ─────────────────────────────────────────────


class GiftIdea(Base):
    __tablename__ = "gift_ideas"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    for_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    for_person_name = Column(String(120), nullable=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    url = Column(Text, nullable=True)
    occasion = Column(String(40), nullable=True)
    occasion_date = Column(Date, nullable=True)
    status = Column(String(20), nullable=False, default="idea", server_default="idea")
    notes = Column(Text, nullable=True)
    current_price_cents = Column(Integer, nullable=True)
    currency = Column(String(3), nullable=False, default="EUR", server_default="EUR")
    gifted_at = Column(DateTime, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # "idea": someone's plan for a person, never shown to that person.
    # "wish": what the person wishes for; who takes care of it stays hidden.
    kind = Column(String(10), nullable=False, default="idea", server_default="idea")
    for_contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True)
    # A small picture of the product, kept by Tribu (a data URL).
    image = Column(Text, nullable=True)
    # Who takes care of it, so nobody buys the same thing twice.
    claimed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    claimed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())

    price_history = relationship(
        "GiftPriceHistory",
        back_populates="gift",
        cascade="all, delete-orphan",
        order_by="GiftPriceHistory.recorded_at.desc()",
    )


class GiftPriceHistory(Base):
    __tablename__ = "gift_price_history"

    id = Column(Integer, primary_key=True, index=True)
    gift_id = Column(Integer, ForeignKey("gift_ideas.id", ondelete="CASCADE"), nullable=False, index=True)
    price_cents = Column(Integer, nullable=False)
    recorded_at = Column(DateTime, nullable=False, server_default=func.now())

    gift = relationship("GiftIdea", back_populates="price_history")


class GiftBudget(Base):
    """An optional budget for one occasion and person (or the whole family)."""

    __tablename__ = "gift_budgets"
    __table_args__ = (
        UniqueConstraint("family_id", "occasion", "occasion_date", "recipient_key", name="uq_gift_budget"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    occasion = Column(String(40), nullable=False)
    occasion_date = Column(Date, nullable=False)
    # "u:<user id>", "c:<contact id>", "n:<folded name>" or "family".
    recipient_key = Column(String(160), nullable=False)
    amount_cents = Column(Integer, nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=func.now())


# ── Meal Plans ────────────────────────────────────────────


class MealPlan(Base):
    """One meal slot on one date. Slots are fixed at morning/noon/evening.

    Ingredients are stored as a JSON list of objects with ``name`` plus
    optional ``amount`` (float) and ``unit`` (short free-text label like
    "g", "ml", "Stück", "EL"). The (family_id, plan_date, slot) triple is
    unique: one meal per cell.
    """
    __tablename__ = "meal_plans"
    __table_args__ = (
        UniqueConstraint("family_id", "plan_date", "slot", name="uq_meal_plans_family_date_slot"),
    )

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_date = Column(Date, nullable=False, index=True)
    slot = Column(String(16), nullable=False)
    meal_name = Column(String(200), nullable=False)
    ingredients = Column(JSON, nullable=False, default=list, server_default="[]")
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())


class Recipe(Base):
    """Reusable family recipe for meal planning and shopping.

    Ingredients intentionally share the meal-plan ingredient JSON shape
    so planned meals can copy recipe data without conversion.
    """
    __tablename__ = "recipes"

    id = Column(Integer, primary_key=True, index=True)
    family_id = Column(Integer, ForeignKey("families.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    source_url = Column(String(500), nullable=True)
    servings = Column(Integer, nullable=True)
    is_favorite = Column(Boolean, nullable=False, default=False, server_default="false")
    last_used_at = Column(DateTime, nullable=True)
    tags = Column(JSON, nullable=False, default=list, server_default="[]")
    ingredients = Column(JSON, nullable=False, default=list, server_default="[]")
    instructions = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())

    family = relationship("Family", back_populates="recipes")


class ProcessRun(Base):
    """One backend process lifetime, used to spot unexpected restarts."""

    __tablename__ = "process_runs"
    __table_args__ = (Index("ix_process_runs_open", "stopped_at", "last_seen_at"),)

    id = Column(Integer, primary_key=True)
    host = Column(String(120), nullable=False)
    pid = Column(Integer, nullable=False)
    version = Column(String(60), nullable=True)
    started_at = Column(DateTime, nullable=False, default=utcnow)
    last_seen_at = Column(DateTime, nullable=False, default=utcnow)
    # Set on a clean shutdown, or to last_seen_at once a run is found dead.
    stopped_at = Column(DateTime, nullable=True)
    crashed = Column(Boolean, nullable=False, default=False, server_default=text("false"))
