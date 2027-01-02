"""Each endpoint must enforce its own PAT scope."""

import inspect
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app import main
from app.modules import backup_router, invitations_router, nav_router, notifications_router


@pytest.mark.parametrize(("endpoint", "scope"), [
    (backup_router.get_status, "admin:read"),
    (backup_router.get_config, "admin:read"),
    (backup_router.update_config, "admin:write"),
    (backup_router.trigger_backup, "admin:write"),
    (backup_router.list_all_backups, "admin:read"),
    (backup_router.download_backup, "admin:read"),
    (backup_router.delete_single_backup, "admin:write"),
    (nav_router.get_nav_order, "profile:read"),
    (nav_router.update_nav_order, "profile:write"),
    (nav_router.get_ui_preferences, "profile:read"),
    (nav_router.update_ui_preferences, "profile:write"),
    (notifications_router.list_notifications, "profile:read"),
    (notifications_router.unread_count, "profile:read"),
    (notifications_router.mark_read, "profile:write"),
    (notifications_router.mark_all_read, "profile:write"),
    (notifications_router.delete_notification, "profile:write"),
    (notifications_router.notification_stream, "profile:read"),
    (notifications_router.push_subscribe, "profile:write"),
    (notifications_router.push_unsubscribe, "profile:write"),
    (notifications_router.get_preferences, "profile:read"),
    (notifications_router.update_preferences, "profile:write"),
    (invitations_router.get_base_url, "admin:read"),
    (invitations_router.set_base_url, "admin:write"),
    (invitations_router.get_time_format, "admin:read"),
    (invitations_router.set_time_format, "admin:write"),
    (main.change_password, "profile:write"),
])
def test_endpoint_scope(endpoint, scope):
    dependency = inspect.signature(endpoint).parameters["_scope"].default.dependency
    request = SimpleNamespace(state=SimpleNamespace(pat_scopes={scope}))
    dependency(request)

    category, access = scope.split(":")
    request.state.pat_scopes = {f"{category}:{'read' if access == 'write' else 'write'}"}
    with pytest.raises(HTTPException) as exc_info:
        dependency(request)
    assert exc_info.value.status_code == 403
    assert exc_info.value.detail["params"]["scope"] == scope


class TestScopeLogicUnit:
    """Unit test require_scope logic directly."""

    def test_insufficient_scope_raises_403(self):
        from unittest.mock import MagicMock
        from fastapi import HTTPException
        from app.core.scopes import require_scope

        check = require_scope("profile:write")
        # Extract the actual check function from Depends
        check_fn = check.dependency

        request = MagicMock()
        request.state.pat_scopes = {"profile:read"}  # has read, not write

        with pytest.raises(HTTPException) as exc_info:
            check_fn(request)
        assert exc_info.value.status_code == 403

    def test_matching_scope_passes(self):
        from unittest.mock import MagicMock
        from app.core.scopes import require_scope

        check = require_scope("profile:write")
        check_fn = check.dependency

        request = MagicMock()
        request.state.pat_scopes = {"profile:write", "profile:read"}

        # Should not raise
        check_fn(request)

    def test_wildcard_scope_passes(self):
        from unittest.mock import MagicMock
        from app.core.scopes import require_scope

        check = require_scope("families:write")
        check_fn = check.dependency

        request = MagicMock()
        request.state.pat_scopes = {"*"}

        # Wildcard should pass any scope
        check_fn(request)

    def test_jwt_auth_no_scope_restriction(self):
        from unittest.mock import MagicMock
        from app.core.scopes import require_scope

        check = require_scope("families:write")
        check_fn = check.dependency

        request = MagicMock()
        request.state.pat_scopes = None  # JWT auth

        # Should not raise - JWT has no scope restrictions
        check_fn(request)
