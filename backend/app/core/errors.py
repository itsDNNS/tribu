# Error code constants for structured API error responses.
# Format returned by error_detail(): {"code": "...", "message": "...", "params": {...}}

# ── Auth / Token ──────────────────────────────────────────────
INVALID_TOKEN = "INVALID_TOKEN"
TOKEN_EXPIRED = "TOKEN_EXPIRED"
UNAUTHENTICATED = "UNAUTHENTICATED"
USER_NOT_FOUND = "USER_NOT_FOUND"
INVALID_CREDENTIALS = "INVALID_CREDENTIALS"
OLD_PASSWORD_INCORRECT = "OLD_PASSWORD_INCORRECT"
MFA_REQUIRED = "MFA_REQUIRED"
MFA_CODE_INVALID = "MFA_CODE_INVALID"
MFA_CHALLENGE_INVALID = "MFA_CHALLENGE_INVALID"
MFA_TOO_MANY_ATTEMPTS = "MFA_TOO_MANY_ATTEMPTS"
SIGN_IN_DELAYED = "SIGN_IN_DELAYED"
MFA_SETUP_REQUIRED = "MFA_SETUP_REQUIRED"
MFA_REQUIRED_BY_ADMIN = "MFA_REQUIRED_BY_ADMIN"
MFA_SET_UP_YOURSELF_FIRST = "MFA_SET_UP_YOURSELF_FIRST"
MFA_ALREADY_ENABLED = "MFA_ALREADY_ENABLED"
MFA_NOT_ENABLED = "MFA_NOT_ENABLED"
MFA_SETUP_EXPIRED = "MFA_SETUP_EXPIRED"
PASSWORD_INCORRECT = "PASSWORD_INCORRECT"

# ── Authorization ─────────────────────────────────────────────
NO_FAMILY_ACCESS = "NO_FAMILY_ACCESS"
ADULT_REQUIRED = "ADULT_REQUIRED"
ADMIN_REQUIRED = "ADMIN_REQUIRED"
INSUFFICIENT_SCOPE = "INSUFFICIENT_SCOPE"
CROSS_SITE_REQUEST = "CROSS_SITE_REQUEST"

# ── Registration / Email ──────────────────────────────────────
EMAIL_ALREADY_EXISTS = "EMAIL_ALREADY_EXISTS"
OPEN_REGISTRATION_DISABLED = "OPEN_REGISTRATION_DISABLED"

# ── Family / Members ─────────────────────────────────────────
MEMBER_NOT_FOUND = "MEMBER_NOT_FOUND"
NOT_A_MEMBER = "NOT_A_MEMBER"
INVALID_ROLE = "INVALID_ROLE"
ONLY_ADULTS_ADMIN = "ONLY_ADULTS_ADMIN"
CANNOT_DEMOTE_SELF = "CANNOT_DEMOTE_SELF"
CANNOT_CHANGE_OWN_ADULT = "CANNOT_CHANGE_OWN_ADULT"
CANNOT_REMOVE_SELF = "CANNOT_REMOVE_SELF"
CANNOT_MODIFY_INSTANCE_ADMIN = "CANNOT_MODIFY_INSTANCE_ADMIN"
CANNOT_RESET_OWN_PASSWORD = "CANNOT_RESET_OWN_PASSWORD"
CANNOT_RESET_OWN_MFA = "CANNOT_RESET_OWN_MFA"
LAST_ADMIN = "LAST_ADMIN"
INVALID_CONFIRMATION = "INVALID_CONFIRMATION"
COLOR_NOT_ALLOWED = "COLOR_NOT_ALLOWED"
COLOR_ALREADY_TAKEN = "COLOR_ALREADY_TAKEN"
PROFILE_IMAGE_UNREADABLE = "PROFILE_IMAGE_UNREADABLE"
IMAGE_UNREADABLE = "IMAGE_UNREADABLE"

# ── Tasks ─────────────────────────────────────────────────────
TASK_NOT_FOUND = "TASK_NOT_FOUND"
INVALID_STATUS = "INVALID_STATUS"
INVALID_PRIORITY = "INVALID_PRIORITY"
INVALID_RECURRENCE = "INVALID_RECURRENCE"
ASSIGNEE_NOT_FAMILY_MEMBER = "ASSIGNEE_NOT_FAMILY_MEMBER"
DUTY_NOT_FOUND = "DUTY_NOT_FOUND"
INVALID_DUTY_DATE = "INVALID_DUTY_DATE"
INVALID_DUTY_PAUSE = "INVALID_DUTY_PAUSE"
DUTY_PAUSE_NOT_FOUND = "DUTY_PAUSE_NOT_FOUND"

# ── Invitations ───────────────────────────────────────────────
INVITATION_NOT_FOUND = "INVITATION_NOT_FOUND"
INVITATION_INVALID = "INVITATION_INVALID"
INVITATION_REVOKED = "INVITATION_REVOKED"
INVITATION_EXPIRED = "INVITATION_EXPIRED"
INVITATION_FULLY_USED = "INVITATION_FULLY_USED"

# ── Shopping ──────────────────────────────────────────────────
SHOPPING_LIST_NOT_FOUND = "SHOPPING_LIST_NOT_FOUND"
SHOPPING_ITEM_NOT_FOUND = "SHOPPING_ITEM_NOT_FOUND"
SHOPPING_TEMPLATE_NOT_FOUND = "SHOPPING_TEMPLATE_NOT_FOUND"
SHOPPING_STORE_LINK_NOT_FOUND = "SHOPPING_STORE_LINK_NOT_FOUND"
SHOPPING_CATEGORY_NOT_FOUND = "SHOPPING_CATEGORY_NOT_FOUND"
SHOPPING_CATEGORY_BUILTIN = "SHOPPING_CATEGORY_BUILTIN"
SHOPPING_STORE_LINK_LIMIT_REACHED = "SHOPPING_STORE_LINK_LIMIT_REACHED"
SHOPPING_STORE_LINK_NAME_TAKEN = "SHOPPING_STORE_LINK_NAME_TAKEN"
SHOPPING_STORE_LINK_INVALID_TEMPLATE = "SHOPPING_STORE_LINK_INVALID_TEMPLATE"

# ── Calendar ──────────────────────────────────────────────────
EVENT_NOT_FOUND = "EVENT_NOT_FOUND"
END_BEFORE_START = "END_BEFORE_START"
EVENT_REMINDER_CREATOR_ONLY = "EVENT_REMINDER_CREATOR_ONLY"
EVENT_OCCURRENCE_NOT_FOUND = "EVENT_OCCURRENCE_NOT_FOUND"
EVENT_EXTERNAL_READONLY = "EVENT_EXTERNAL_READONLY"

# ── Birthdays ─────────────────────────────────────────────────
BIRTHDAY_NOT_FOUND = "BIRTHDAY_NOT_FOUND"
INVALID_MONTH = "INVALID_MONTH"
INVALID_DAY = "INVALID_DAY"
INVALID_YEAR = "INVALID_YEAR"
INVALID_BIRTHDAY = "INVALID_BIRTHDAY"

# ── API Tokens ────────────────────────────────────────────────
API_TOKEN_NOT_FOUND = "API_TOKEN_NOT_FOUND"
API_TOKEN_NO_ACCESS = "API_TOKEN_NO_ACCESS"
INVALID_SCOPES = "INVALID_SCOPES"
TOKEN_LIMIT_REACHED = "TOKEN_LIMIT_REACHED"

# ── Backup ────────────────────────────────────────────────────
BACKUP_NOT_FOUND = "BACKUP_NOT_FOUND"
BACKUP_FAILED = "BACKUP_FAILED"

# ── Setup ─────────────────────────────────────────────────────
SETUP_ALREADY_COMPLETED = "SETUP_ALREADY_COMPLETED"
INVALID_FILE_FORMAT = "INVALID_FILE_FORMAT"
RESTORE_IN_PROGRESS = "RESTORE_IN_PROGRESS"
RESTORE_FAILED = "RESTORE_FAILED"
SETUP_RESTORE_TOKEN_REQUIRED = "SETUP_RESTORE_TOKEN_REQUIRED"
SETUP_RESTORE_TOKEN_INVALID = "SETUP_RESTORE_TOKEN_INVALID"
SETUP_RESTORE_UPLOAD_TOO_LARGE = "SETUP_RESTORE_UPLOAD_TOO_LARGE"

# ── Contacts ─────────────────────────────────────────────────
CONTACT_NOT_FOUND = "CONTACT_NOT_FOUND"
CSV_MISSING_COLUMN = "CSV_MISSING_COLUMN"
CSV_TOO_MANY_ROWS = "CSV_TOO_MANY_ROWS"

# ── Notifications ─────────────────────────────────────────────
NOTIFICATION_NOT_FOUND = "NOTIFICATION_NOT_FOUND"

# ── Navigation ────────────────────────────────────────────────
UNKNOWN_NAV_KEYS = "UNKNOWN_NAV_KEYS"
UNKNOWN_AREAS = "UNKNOWN_AREAS"
ACTION_INVALID = "ACTION_INVALID"
ACTION_EXPIRED = "ACTION_EXPIRED"
ACTION_NOT_ALLOWED = "ACTION_NOT_ALLOWED"
ACTION_GONE = "ACTION_GONE"
INVALID_UI_PREFERENCE = "INVALID_UI_PREFERENCE"

# ── Gifts ────────────────────────────────────────────────────
GIFT_NOT_FOUND = "GIFT_NOT_FOUND"
GIFT_RECIPIENT_NOT_FAMILY_MEMBER = "GIFT_RECIPIENT_NOT_FAMILY_MEMBER"
GIFT_RECIPIENT_CONFLICT = "GIFT_RECIPIENT_CONFLICT"
INVALID_GIFT_STATUS = "INVALID_GIFT_STATUS"
INVALID_GIFT_URL = "INVALID_GIFT_URL"
INVALID_GIFT_SORT = "INVALID_GIFT_SORT"
INVALID_GIFT_KIND = "INVALID_GIFT_KIND"
GIFT_CONTACT_NOT_FOUND = "GIFT_CONTACT_NOT_FOUND"
GIFT_NOT_ALLOWED = "GIFT_NOT_ALLOWED"
GIFT_ALREADY_CLAIMED = "GIFT_ALREADY_CLAIMED"
GIFT_PREVIEW_UNREACHABLE = "GIFT_PREVIEW_UNREACHABLE"
GIFT_PREVIEW_NOT_ALLOWED = "GIFT_PREVIEW_NOT_ALLOWED"

# ── Meal Plans ───────────────────────────────────────────────
MEAL_PLAN_NOT_FOUND = "MEAL_PLAN_NOT_FOUND"
INVALID_MEAL_SLOT = "INVALID_MEAL_SLOT"
INVALID_MEAL_RANGE = "INVALID_MEAL_RANGE"
MEAL_SLOT_TAKEN = "MEAL_SLOT_TAKEN"
MEAL_INGREDIENT_NOT_IN_PLAN = "MEAL_INGREDIENT_NOT_IN_PLAN"

# ── Recipes ─────────────────────────────────────────────────
RECIPE_NOT_FOUND = "RECIPE_NOT_FOUND"
RECIPE_INGREDIENT_NOT_IN_RECIPE = "RECIPE_INGREDIENT_NOT_IN_RECIPE"
RECIPE_IMPORT_NO_RECIPE = "RECIPE_IMPORT_NO_RECIPE"
RECIPE_IMPORT_UNREACHABLE = "RECIPE_IMPORT_UNREACHABLE"
RECIPE_IMPORT_NOT_ALLOWED = "RECIPE_IMPORT_NOT_ALLOWED"

# ── Display Devices (issue #172) ─────────────────────────────
DISPLAY_DEVICE_NOT_FOUND = "DISPLAY_DEVICE_NOT_FOUND"
DISPLAY_TOKEN_REVOKED = "DISPLAY_TOKEN_REVOKED"
WEATHER_SEARCH_UNAVAILABLE = "WEATHER_SEARCH_UNAVAILABLE"

# ── OIDC / SSO ───────────────────────────────────────────────
OIDC_NOT_CONFIGURED = "OIDC_NOT_CONFIGURED"
OIDC_DISCOVERY_FAILED = "OIDC_DISCOVERY_FAILED"
OIDC_INVALID_CALLBACK = "OIDC_INVALID_CALLBACK"
OIDC_TOKEN_EXCHANGE_FAILED = "OIDC_TOKEN_EXCHANGE_FAILED"
OIDC_ID_TOKEN_INVALID = "OIDC_ID_TOKEN_INVALID"
OIDC_SIGNUP_DISABLED = "OIDC_SIGNUP_DISABLED"
OIDC_INVALID_PRESET = "OIDC_INVALID_PRESET"
PASSWORD_LOGIN_DISABLED = "PASSWORD_LOGIN_DISABLED"

# ── Rewards ──────────────────────────────────────────────────
REWARD_CURRENCY_NOT_FOUND = "REWARD_CURRENCY_NOT_FOUND"
REWARD_CURRENCY_ALREADY_EXISTS = "REWARD_CURRENCY_ALREADY_EXISTS"
EARNING_RULE_NOT_FOUND = "EARNING_RULE_NOT_FOUND"
REWARD_NOT_FOUND = "REWARD_NOT_FOUND"
REWARD_TRANSACTION_NOT_FOUND = "REWARD_TRANSACTION_NOT_FOUND"
REWARD_TRANSACTION_NOT_PENDING = "REWARD_TRANSACTION_NOT_PENDING"
REWARD_TARGET_NOT_MEMBER = "REWARD_TARGET_NOT_MEMBER"
INSUFFICIENT_BALANCE = "INSUFFICIENT_BALANCE"
REWARD_INACTIVE = "REWARD_INACTIVE"
REWARD_NOT_PERSONAL = "REWARD_NOT_PERSONAL"
REWARD_NOT_FAMILY_GOAL = "REWARD_NOT_FAMILY_GOAL"
REWARD_GOAL_FULL = "REWARD_GOAL_FULL"
REWARD_GOAL_NOT_REACHED = "REWARD_GOAL_NOT_REACHED"
REWARD_TRANSACTION_NOT_APPROVED = "REWARD_TRANSACTION_NOT_APPROVED"
PRAISE_NOT_FOUND = "PRAISE_NOT_FOUND"
PRAISE_SELF = "PRAISE_SELF"
BIRTHDAY_FROM_PROFILE = "BIRTHDAY_FROM_PROFILE"


_DEFAULT_MESSAGES: dict[str, str] = {
    INVALID_TOKEN: "Invalid token",
    TOKEN_EXPIRED: "Token expired",
    UNAUTHENTICATED: "Not authenticated",
    USER_NOT_FOUND: "User not found",
    INVALID_CREDENTIALS: "Invalid credentials",
    OLD_PASSWORD_INCORRECT: "Old password is incorrect",
    MFA_REQUIRED: "Enter the code from your authenticator app",
    MFA_CODE_INVALID: "The code is not valid",
    MFA_CHALLENGE_INVALID: "The sign-in took too long. Please sign in again.",
    MFA_TOO_MANY_ATTEMPTS: "Too many wrong codes. Please wait 15 minutes and try again.",
    SIGN_IN_DELAYED: "Too many wrong passwords. Please wait {seconds} s and try again.",
    MFA_SETUP_REQUIRED: "Two-step sign-in is required. Set it up in the Tribu web app first.",
    MFA_REQUIRED_BY_ADMIN: "Your admin requires two-step sign-in, so it can't be turned off.",
    MFA_SET_UP_YOURSELF_FIRST: "Turn on two-step sign-in for your own account first.",
    MFA_ALREADY_ENABLED: "Two-step sign-in is already turned on",
    MFA_NOT_ENABLED: "Two-step sign-in is not turned on",
    MFA_SETUP_EXPIRED: "The setup took too long. Please start again.",
    PASSWORD_INCORRECT: "Password is incorrect",
    NO_FAMILY_ACCESS: "No access to this family",
    ADULT_REQUIRED: "Adult permission required",
    ADMIN_REQUIRED: "Admin role required",
    INSUFFICIENT_SCOPE: "Token missing scope: {scope}",
    EMAIL_ALREADY_EXISTS: "Email already exists",
    OPEN_REGISTRATION_DISABLED: "Open registration is disabled after initial setup. Use an invitation link.",
    MEMBER_NOT_FOUND: "Member not found",
    NOT_A_MEMBER: "Not a member of this family",
    INVALID_ROLE: "Role must be admin or member",
    ONLY_ADULTS_ADMIN: "Only adults can be admin",
    CANNOT_DEMOTE_SELF: "Cannot demote yourself",
    CANNOT_CHANGE_OWN_ADULT: "Cannot change own adult status",
    CANNOT_REMOVE_SELF: "Cannot remove yourself",
    CANNOT_MODIFY_INSTANCE_ADMIN: "The instance owner account cannot be demoted, made non-adult, or removed.",
    LAST_ADMIN: "Cannot leave: you are the only admin. Transfer admin role first",
    INVALID_CONFIRMATION: "Type DELETE to confirm account deletion",
    CANNOT_RESET_OWN_PASSWORD: "Cannot reset your own password here",
    CANNOT_RESET_OWN_MFA: "Turn your own two-step sign-in off in your settings",
    COLOR_NOT_ALLOWED: "Color not in allowed palette",
    COLOR_ALREADY_TAKEN: "Color already taken by another member",
    TASK_NOT_FOUND: "Task not found",
    INVALID_STATUS: "Invalid status: {status}",
    INVALID_PRIORITY: "Invalid priority: {priority}",
    INVALID_RECURRENCE: "Invalid recurrence: {recurrence}",
    ASSIGNEE_NOT_FAMILY_MEMBER: "Assignee is not a family member",
    DUTY_NOT_FOUND: "Duty not found",
    INVALID_DUTY_DATE: "The duty does not happen on {date}",
    INVALID_DUTY_PAUSE: "A pause needs an end on or after its start, from today on",
    DUTY_PAUSE_NOT_FOUND: "Pause not found",
    INVITATION_NOT_FOUND: "Invitation not found",
    INVITATION_INVALID: "Invalid invitation link",
    INVITATION_REVOKED: "Invitation has been revoked",
    INVITATION_EXPIRED: "Invitation has expired",
    INVITATION_FULLY_USED: "Invitation has been fully used",
    SHOPPING_LIST_NOT_FOUND: "Shopping list not found",
    SHOPPING_ITEM_NOT_FOUND: "Shopping item not found",
    SHOPPING_TEMPLATE_NOT_FOUND: "Shopping template not found",
    SHOPPING_STORE_LINK_NOT_FOUND: "Store link not found",
    SHOPPING_CATEGORY_NOT_FOUND: "Category not found",
    SHOPPING_CATEGORY_BUILTIN: "Built-in categories cannot be renamed or deleted",
    SHOPPING_STORE_LINK_LIMIT_REACHED: "Maximum {limit} store links reached",
    SHOPPING_STORE_LINK_NAME_TAKEN: "A store with this name already exists",
    SHOPPING_STORE_LINK_INVALID_TEMPLATE: "Search address must be an http or https URL that contains the item placeholder exactly once",
    EVENT_NOT_FOUND: "Event not found",
    END_BEFORE_START: "End must be after start",
    EVENT_REMINDER_CREATOR_ONLY: "Only the person who created this event can change who is reminded",
    EVENT_OCCURRENCE_NOT_FOUND: "The event has no occurrence at that time",
    EVENT_EXTERNAL_READONLY: "External calendar events can only change local assignment or reminder settings",
    BIRTHDAY_NOT_FOUND: "Birthday not found",
    INVALID_MONTH: "Month must be between 1 and 12",
    INVALID_DAY: "Day must be between 1 and 31",
    INVALID_YEAR: "Year must be between 1900 and next year",
    INVALID_BIRTHDAY: "Birthday is not a valid calendar date",
    API_TOKEN_NOT_FOUND: "Token not found",
    API_TOKEN_NO_ACCESS: "No access to this token",
    INVALID_SCOPES: "Invalid scopes: {scopes}",
    TOKEN_LIMIT_REACHED: "Maximum {limit} tokens reached",
    BACKUP_NOT_FOUND: "Backup not found",
    BACKUP_FAILED: "Backup failed: {reason}",
    SETUP_ALREADY_COMPLETED: "Setup already completed",
    INVALID_FILE_FORMAT: "File must be a .tar.gz archive",
    RESTORE_IN_PROGRESS: "Restore already in progress",
    RESTORE_FAILED: "Restore failed: {reason}",
    SETUP_RESTORE_TOKEN_REQUIRED: "Setup restore requires SETUP_RESTORE_TOKEN to be configured.",
    CROSS_SITE_REQUEST: "This request came from another site and was blocked.",
    SETUP_RESTORE_TOKEN_INVALID: "Invalid setup restore token.",
    SETUP_RESTORE_UPLOAD_TOO_LARGE: "Setup restore archive is too large.",
    CONTACT_NOT_FOUND: "Contact not found",
    CSV_MISSING_COLUMN: "CSV requires at least the column full_name",
    CSV_TOO_MANY_ROWS: "No contacts were saved. Please import at most {limit} contacts at once.",
    NOTIFICATION_NOT_FOUND: "Notification not found",
    UNKNOWN_NAV_KEYS: "Unknown nav keys: {keys}",
    UNKNOWN_AREAS: "These areas cannot be hidden: {keys}",
    ACTION_INVALID: "This reminder action is not valid",
    ACTION_EXPIRED: "This reminder is too old for its buttons",
    ACTION_NOT_ALLOWED: "This reminder does not offer that action",
    ACTION_GONE: "The reminder's task no longer exists",
    INVALID_UI_PREFERENCE: "Invalid UI preference: {key}",
    REWARD_CURRENCY_NOT_FOUND: "Reward currency not found",
    REWARD_CURRENCY_ALREADY_EXISTS: "This family already has a reward currency",
    EARNING_RULE_NOT_FOUND: "Earning rule not found",
    REWARD_NOT_FOUND: "Reward not found",
    REWARD_TRANSACTION_NOT_FOUND: "Transaction not found",
    REWARD_TRANSACTION_NOT_PENDING: "Transaction is not in pending state",
    REWARD_TARGET_NOT_MEMBER: "Target user is not a family member",
    INSUFFICIENT_BALANCE: "Insufficient token balance",
    REWARD_INACTIVE: "This reward is no longer available",
    REWARD_NOT_PERSONAL: "Only personal wishes can be a goal",
    REWARD_NOT_FAMILY_GOAL: "This is not a family goal",
    REWARD_GOAL_FULL: "This family goal already has all its stars",
    REWARD_GOAL_NOT_REACHED: "This family goal does not have all its stars yet",
    REWARD_TRANSACTION_NOT_APPROVED: "Only an approved wish can be marked as given",
    PRAISE_NOT_FOUND: "Praise not found",
    PRAISE_SELF: "You cannot praise yourself",
    BIRTHDAY_FROM_PROFILE: "This birthday comes from a family member's profile; change it there",
    GIFT_NOT_FOUND: "Gift not found",
    GIFT_RECIPIENT_NOT_FAMILY_MEMBER: "Gift recipient is not a family member",
    GIFT_RECIPIENT_CONFLICT: "Choose one recipient: a family member, a contact or a name",
    INVALID_GIFT_STATUS: "Invalid gift status: {status}",
    INVALID_GIFT_URL: "Gift URL must start with http:// or https://",
    INVALID_GIFT_SORT: "Invalid gift sort: {sort}",
    INVALID_GIFT_KIND: "Invalid gift kind: {kind}",
    GIFT_CONTACT_NOT_FOUND: "This contact is not in the family",
    GIFT_NOT_ALLOWED: "You cannot change this gift",
    GIFT_ALREADY_CLAIMED: "Someone else already takes care of this gift",
    GIFT_PREVIEW_UNREACHABLE: "The product page could not be loaded",
    GIFT_PREVIEW_NOT_ALLOWED: "This address cannot be read",
    MEAL_PLAN_NOT_FOUND: "Meal plan entry not found",
    INVALID_MEAL_SLOT: "Invalid meal slot: {slot}",
    INVALID_MEAL_RANGE: "End date must be on or after start date",
    MEAL_SLOT_TAKEN: "This family already has a meal planned for that date and slot",
    MEAL_INGREDIENT_NOT_IN_PLAN: "Ingredient '{name}' is not part of this meal",
    RECIPE_NOT_FOUND: "Recipe not found",
    RECIPE_INGREDIENT_NOT_IN_RECIPE: "Ingredient '{name}' is not part of this recipe",
    RECIPE_IMPORT_NO_RECIPE: "No recipe found on this page",
    RECIPE_IMPORT_UNREACHABLE: "The page could not be loaded",
    RECIPE_IMPORT_NOT_ALLOWED: "This address cannot be imported",
    DISPLAY_DEVICE_NOT_FOUND: "Display device not found",
    PROFILE_IMAGE_UNREADABLE: "The profile image could not be read",
    IMAGE_UNREADABLE: "The image could not be read",
    WEATHER_SEARCH_UNAVAILABLE: "The weather place search is unavailable right now",
    DISPLAY_TOKEN_REVOKED: "Display token has been revoked",
    OIDC_NOT_CONFIGURED: "Single sign-on is not configured on this instance",
    OIDC_DISCOVERY_FAILED: "Could not reach the identity provider: {reason}",
    OIDC_INVALID_CALLBACK: "Invalid single sign-on callback",
    OIDC_TOKEN_EXCHANGE_FAILED: "Identity provider rejected the token exchange",
    OIDC_ID_TOKEN_INVALID: "Identity provider returned an invalid ID token: {reason}",
    OIDC_SIGNUP_DISABLED: "Single sign-on accounts cannot be created automatically on this instance",
    OIDC_INVALID_PRESET: "Unknown OIDC provider preset: {preset}",
    PASSWORD_LOGIN_DISABLED: "Password login is disabled on this instance. Use single sign-on.",
}


def error_detail(code: str, **params: object) -> dict:
    """Build a structured error detail dict for HTTPException."""
    msg = _DEFAULT_MESSAGES.get(code, code)
    if params:
        try:
            msg = msg.format(**params)
        except KeyError:
            pass
    result: dict = {"code": code, "message": msg}
    if params:
        result["params"] = {k: str(v) for k, v in params.items()}
    return result
