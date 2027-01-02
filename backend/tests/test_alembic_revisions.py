"""Alembic migration metadata contracts."""

from __future__ import annotations

import ast
import logging
import sqlite3
from datetime import datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

BACKEND_DIR = Path(__file__).resolve().parents[1]
VERSIONS_DIR = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MAX_ALEMBIC_VERSION_LENGTH = 32


@pytest.fixture(autouse=True)
def _restore_logger_disabled_state():
    """Keep Alembic's fileConfig from leaking disabled loggers to later tests."""
    disabled_before = {
        name: logger.disabled
        for name, logger in logging.root.manager.loggerDict.items()
        if isinstance(logger, logging.Logger)
    }
    yield
    for name, logger in logging.root.manager.loggerDict.items():
        if isinstance(logger, logging.Logger):
            logger.disabled = disabled_before.get(name, False)


def _literal_assignment(module: ast.Module, name: str) -> str:
    for node in module.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id == name:
            value = ast.literal_eval(node.value)
            assert isinstance(value, str)
            return value
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == name:
                    value = ast.literal_eval(node.value)
                    assert isinstance(value, str)
                    return value
    raise AssertionError(f"Missing {name!r} assignment")


def test_alembic_revision_ids_fit_version_table_column() -> None:
    revisions: dict[str, Path] = {}
    for path in sorted(VERSIONS_DIR.glob("*.py")):
        module = ast.parse(path.read_text(), filename=str(path))
        revision = _literal_assignment(module, "revision")
        assert len(revision) <= MAX_ALEMBIC_VERSION_LENGTH, (
            f"{path.name} revision {revision!r} exceeds alembic_version.version_num "
            f"limit of {MAX_ALEMBIC_VERSION_LENGTH} characters"
        )
        assert revision not in revisions, f"Duplicate Alembic revision {revision!r} in {path} and {revisions[revision]}"
        revisions[revision] = path


def test_alembic_upgrades_fresh_sqlite_database(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "native-smoke.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))

    command.upgrade(config, "head")

    head = ScriptDirectory.from_config(config).get_current_head()
    with sqlite3.connect(db_path) as conn:
        version = conn.execute("SELECT version_num FROM alembic_version").fetchone()[0]
    assert version == head


def test_product_preferences_migration_backfills_latest_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "product-preferences.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0053_ui_preferences")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One'), (2, 'Two')")
        conn.execute("INSERT INTO shopping_lists (id, family_id, name) VALUES (1, 1, 'A'), (2, 2, 'B')")
        conn.execute(
            """
            INSERT INTO shopping_items (id, list_id, name, category, checked, position, created_at)
            VALUES
                (1, 1, 'Straße', 'Old', 0, 0, '2026-01-01 10:00:00'),
                (2, 1, 'STRASSE', 'Newest by id', 0, 1, '2026-01-02 10:00:00'),
                (3, 1, ' strasse ', 'Latest', 0, 2, '2026-01-02 10:00:00'),
                (4, 2, 'Straße', 'Other family', 0, 0, '2026-01-03 10:00:00'),
                (5, 1, 'Ignored', '   ', 0, 3, '2026-01-04 10:00:00')
            """
        )
        conn.commit()

    command.upgrade(config, "0054_product_preferences")
    with sqlite3.connect(db_path) as conn:
        preferences = conn.execute(
            "SELECT family_id, normalized_name, category FROM family_product_preferences ORDER BY family_id"
        ).fetchall()
    assert preferences == [(1, "strasse", "Latest"), (2, "strasse", "Other family")]

    command.downgrade(config, "0053_ui_preferences")
    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert "family_product_preferences" not in tables


def test_store_links_migration_creates_table_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "store-links.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0055_task_vtodo")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One'), (2, 'Two')")
        conn.commit()

    command.upgrade(config, "0056_store_links")
    expanded_key = "\u03b9\u0308\u0301" * 80
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO shopping_store_links (family_id, name, normalized_name, url_template) VALUES (?, ?, ?, ?)",
            (1, "Amazon", "amazon", "https://example.com/?q={query}"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO shopping_store_links (family_id, name, normalized_name, url_template) VALUES (?, ?, ?, ?)",
                (1, "AMAZON", "amazon", "https://example.com/?q={query}"),
            )
        conn.execute(
            "INSERT INTO shopping_store_links (family_id, name, normalized_name, url_template) VALUES (?, ?, ?, ?)",
            (2, "Amazon", "amazon", "https://example.com/?q={query}"),
        )
        conn.execute(
            "INSERT INTO shopping_store_links (family_id, name, normalized_name, url_template) VALUES (?, ?, ?, ?)",
            (1, "Long key", expanded_key, "https://example.com/?q={query}"),
        )
        assert conn.execute(
            "SELECT normalized_name FROM shopping_store_links WHERE name = 'Long key'"
        ).fetchone()[0] == expanded_key
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO shopping_store_links (family_id, name, normalized_name, url_template) VALUES (?, ?, ?, ?)",
                (1, "Long key two", expanded_key, "https://example.com/?q={query}"),
            )

    command.downgrade(config, "0055_task_vtodo")
    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert "shopping_store_links" not in tables


def test_task_vtodo_migration_backfills_constraints_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "task-vtodo.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0054_product_preferences")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One'), (2, 'Two')")
        conn.execute(
            """
            INSERT INTO tasks
                (id, family_id, title, status, priority, created_at, completed_at, token_require_confirmation)
            VALUES
                (1, 1, 'Created', 'open', 'normal', '2026-01-01 10:00:00', NULL, 1),
                (2, 1, 'Completed', 'done', 'normal', '2026-01-01 10:00:00', '2026-01-02 11:00:00', 1)
            """
        )
        conn.commit()

    command.upgrade(config, "0055_task_vtodo")
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute(
            "SELECT id, updated_at, due_is_date, vtodo_uid, dav_href, raw_vtodo FROM tasks ORDER BY id"
        ).fetchall()
        assert rows[0][1].startswith("2026-01-01 10:00:00")
        assert rows[1][1].startswith("2026-01-02 11:00:00")
        assert [row[2] for row in rows] == [0, 0]
        assert all(row[3:] == (None, None, None) for row in rows)

        conn.execute("UPDATE tasks SET vtodo_uid = 'same', dav_href = 'same.ics' WHERE id = 1")
        conn.execute(
            """
            INSERT INTO tasks
                (id, family_id, title, status, priority, created_at, vtodo_uid, dav_href, token_require_confirmation)
            VALUES (3, 2, 'Other family', 'open', 'normal', CURRENT_TIMESTAMP, 'same', 'same.ics', 1)
            """
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO tasks
                    (id, family_id, title, status, priority, created_at, vtodo_uid, dav_href, token_require_confirmation)
                VALUES (4, 1, 'Duplicate', 'open', 'normal', CURRENT_TIMESTAMP, 'same', 'other.ics', 1)
                """
            )
        conn.rollback()

    command.downgrade(config, "0054_product_preferences")
    with sqlite3.connect(db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(tasks)")}
    assert {"updated_at", "vtodo_uid", "dav_href", "raw_vtodo", "due_is_date"}.isdisjoint(columns)


def test_shopping_visual_migration_upgrades_populated_rows_and_persists_details(tmp_path, monkeypatch):
    import json
    db_path = tmp_path / "shopping-0057.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0056_store_links")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'Family')")
        conn.execute("INSERT INTO shopping_lists (id, family_id, name) VALUES (1, 1, 'Weekly')")
        conn.execute("INSERT INTO shopping_items (id, list_id, name, spec, category, checked, checked_at) VALUES (1, 1, 'Milk', '2 l', 'Dairy', 1, '2026-09-20 12:00:00')")
    command.upgrade(config, "0057_shopping_visual_details")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT icon, category_order FROM shopping_lists").fetchone() == ("cart", None)
        assert conn.execute("SELECT priority, archived, notes, photo, checked, spec, category FROM shopping_items").fetchone() == ("normal", 0, None, None, 1, "2 l", "Dairy")
        # Old clients can still insert without knowing the new fields.
        conn.execute("INSERT INTO shopping_lists (id, family_id, name) VALUES (2, 1, 'New')")
        conn.execute("INSERT INTO shopping_items (id, list_id, name, checked) VALUES (2, 2, 'Bread', 0)")
        conn.execute("UPDATE shopping_lists SET icon='heart', category_order=? WHERE id=1", (json.dumps(["Dairy", "Bakery"]),))
        conn.execute("UPDATE shopping_items SET priority='urgent', archived=1, notes='Brand', photo='data:image/png;base64,iVBORw0KGgo=' WHERE id=1")
    # Reopen the connection to verify persisted data, not session defaults.
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT icon, category_order FROM shopping_lists WHERE id=2").fetchone() == ("cart", None)
        assert conn.execute("SELECT priority, archived FROM shopping_items WHERE id=2").fetchone() == ("normal", 0)
        assert conn.execute("SELECT icon, category_order FROM shopping_lists WHERE id=1").fetchone() == ("heart", '["Dairy", "Bakery"]')
        assert conn.execute("SELECT priority, archived, notes, photo, checked_at FROM shopping_items WHERE id=1").fetchone() == ("urgent", 1, "Brand", "data:image/png;base64,iVBORw0KGgo=", "2026-09-20 12:00:00")
        assert conn.execute("SELECT version_num FROM alembic_version").fetchone()[0] == "0057_shopping_visual_details"
    command.downgrade(config, "0056_store_links")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT name, spec, checked FROM shopping_items WHERE id=1").fetchone() == ("Milk", "2 l", 1)
        columns = {row[1] for row in conn.execute("PRAGMA table_info(shopping_items)")}
        assert {"notes", "photo", "archived", "priority"}.isdisjoint(columns)


def test_display_stage_migration_moves_devices_to_stage_layout(tmp_path, monkeypatch):
    import json
    db_path = tmp_path / "display-0058.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0057_shopping_visual_details")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'Family')")
        conn.execute(
            "INSERT INTO display_devices (id, family_id, name, token_lookup, token_hash, display_mode, refresh_interval_seconds, layout_preset, layout_config) "
            "VALUES (1, 1, 'Kitchen', 'l1', 'h1', 'tablet', 60, 'family_board', ?), (2, 1, 'Ink', 'l2', 'h2', 'eink', 900, 'eink_compact', NULL)",
            (json.dumps({"columns": 3, "rows": 3, "widgets": []}),),
        )
    command.upgrade(config, "0058_display_stage_weather")
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT name, display_mode, refresh_interval_seconds, layout_preset, layout_config FROM display_devices ORDER BY id").fetchall()
        for name, mode, refresh, preset, layout in rows:
            assert preset == "stage"
            assert json.loads(layout)["zones"]["d"]["cards"] == ["people", "week"]
        assert [(row[0], row[1], row[2]) for row in rows] == [("Kitchen", "tablet", 60), ("Ink", "eink", 900)]
        family_columns = {row[1] for row in conn.execute("PRAGMA table_info(families)")}
        assert {"weather_location_name", "weather_latitude", "weather_longitude"} <= family_columns
        conn.execute("INSERT INTO display_devices (id, family_id, name, token_lookup, token_hash) VALUES (3, 1, 'New', 'l3', 'h3')")
        assert conn.execute("SELECT layout_preset FROM display_devices WHERE id=3").fetchone() == ("stage",)
    command.downgrade(config, "0057_shopping_visual_details")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT name, layout_preset, layout_config FROM display_devices ORDER BY id").fetchall() == [
            ("Kitchen", "hearth", None), ("Ink", "eink_compact", None), ("New", "hearth", None),
        ]
        assert not any(row[1].startswith("weather_") for row in conn.execute("PRAGMA table_info(families)"))


def test_profile_image_sizes_migration_derives_sizes_from_uploads(tmp_path, monkeypatch):
    import base64
    import io
    from PIL import Image
    db_path = tmp_path / "avatars-0059.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0058_display_stage_weather")
    buffer = io.BytesIO()
    Image.new("RGB", (640, 480), "#3b82f6").save(buffer, format="PNG")
    upload = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
    broken = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 50).decode()
    with sqlite3.connect(db_path) as conn:
        conn.executemany(
            "INSERT INTO users (id, email, display_name, profile_image) VALUES (?, ?, ?, ?)",
            [(1, "a@example.com", "A", upload), (2, "b@example.com", "B", broken), (3, "c@example.com", "C", None)],
        )
    command.upgrade(config, "0059_profile_image_sizes")
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT id, profile_image, profile_image_small, profile_image_large FROM users ORDER BY id").fetchall()
    assert rows[0][1] == upload
    assert rows[0][2].startswith("data:image/webp;base64,") and rows[0][3].startswith("data:image/webp;base64,")
    small = Image.open(io.BytesIO(base64.b64decode(rows[0][2].split(",", 1)[1])))
    assert small.size == (192, 192)
    large = Image.open(io.BytesIO(base64.b64decode(rows[0][3].split(",", 1)[1])))
    assert large.size == (512, 512)
    assert rows[1][1:] == (broken, None, None)
    assert rows[2][1:] == (None, None, None)
    command.downgrade(config, "0058_display_stage_weather")
    with sqlite3.connect(db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
        assert {"profile_image_small", "profile_image_large"}.isdisjoint(columns)
        assert conn.execute("SELECT profile_image FROM users WHERE id=1").fetchone() == (upload,)


def test_process_runs_migration_creates_and_drops_the_table(tmp_path, monkeypatch):
    db_path = tmp_path / "process-runs-0060.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0060_process_runs")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO process_runs (host, pid, started_at, last_seen_at) VALUES ('h', 1, '2026-09-27 10:00:00', '2026-09-27 10:01:00')")
        assert conn.execute("SELECT crashed, stopped_at FROM process_runs").fetchone() == (0, None)
    command.downgrade(config, "0059_profile_image_sizes")
    with sqlite3.connect(db_path) as conn:
        assert not conn.execute("SELECT name FROM sqlite_master WHERE name = 'process_runs'").fetchall()


def test_normalize_stored_photos_migration_bounds_and_strips_images(tmp_path, monkeypatch):
    import base64
    import io
    from PIL import Image
    db_path = tmp_path / "photos-0061.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0060_process_runs")

    def jpeg(width, height):
        exif = Image.Exif()
        exif[0x8825] = {2: (52.0, 31.0, 0.0)}
        buffer = io.BytesIO()
        Image.new("RGB", (width, height), "#3b82f6").save(buffer, format="JPEG", exif=exif.tobytes())
        return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()

    broken = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 50).decode()
    with sqlite3.connect(db_path) as conn:
        conn.executemany("INSERT INTO users (id, email, display_name, profile_image) VALUES (?, ?, ?, ?)",
                         [(1, "a@example.com", "A", jpeg(2000, 1500)), (2, "b@example.com", "B", broken)])
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute("INSERT INTO shopping_lists (id, family_id, name) VALUES (1, 1, 'L')")
        conn.execute("INSERT INTO shopping_items (id, list_id, name, photo) VALUES (1, 1, 'Cheese', ?)", (jpeg(1600, 1600),))
    command.upgrade(config, "0061_normalize_stored_photos")
    with sqlite3.connect(db_path) as conn:
        profile, still_broken = [row[0] for row in conn.execute("SELECT profile_image FROM users ORDER BY id")]
        photo = conn.execute("SELECT photo FROM shopping_items").fetchone()[0]
    for value, size in ((profile, (1024, 768)), (photo, (1024, 1024))):
        image = Image.open(io.BytesIO(base64.b64decode(value.split(",", 1)[1])))
        assert image.format == "WEBP" and image.size == size and "exif" not in image.info
    assert still_broken == broken


def test_shopping_photo_thumbnails_migration_backfills_and_downgrades(tmp_path, monkeypatch):
    import base64
    import io
    from PIL import Image
    db_path = tmp_path / "photo-thumbnails.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    command.upgrade(config, "0080_user_mfa")

    buffer = io.BytesIO()
    Image.new("RGB", (1024, 683), "#3b82f6").save(buffer, format="WEBP")
    photo = "data:image/webp;base64," + base64.b64encode(buffer.getvalue()).decode()
    broken = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 50).decode()
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute("INSERT INTO shopping_lists (id, family_id, name) VALUES (1, 1, 'L')")
        conn.executemany("INSERT INTO shopping_items (id, list_id, name, photo) VALUES (?, 1, ?, ?)",
                         [(1, "Cheese", photo), (2, "Broken", broken), (3, "Bread", None)])
    command.upgrade(config, "0081_shopping_photo_thumbnails")
    with sqlite3.connect(db_path) as conn:
        rows = dict(conn.execute("SELECT id, photo_thumbnail FROM shopping_items").fetchall())
        assert conn.execute("SELECT photo FROM shopping_items WHERE id = 1").fetchone()[0] == photo
    thumbnail = Image.open(io.BytesIO(base64.b64decode(rows[1].split(",", 1)[1])))
    assert thumbnail.format == "WEBP" and thumbnail.size == (128, 128)
    assert rows[2] is None and rows[3] is None

    command.downgrade(config, "0080_user_mfa")
    with sqlite3.connect(db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(shopping_items)")}
        assert conn.execute("SELECT photo FROM shopping_items WHERE id = 1").fetchone()[0] == photo
    assert "photo_thumbnail" not in columns


def test_shopping_model_defaults_match_migration_for_legacy_inserts():
    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import Session
    from app.database import Base
    from app.models import ShoppingItem
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO shopping_items (list_id, name, checked, position) VALUES (1, 'Legacy', 0, 0)"))
    with Session(engine) as db:
        item = db.query(ShoppingItem).one()
        assert item.archived is False
        assert item.priority == "normal"
        assert item.notes is None and item.photo is None
    engine.dispose()


def test_calendar_recurrence_rules_migration_scopes_uid_uniqueness_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "calendar-recurrence-id.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0062_calendar_recurrence_rules")

    insert = (
        "INSERT INTO calendar_events (family_id, title, starts_at, all_day, created_at, ical_uid, recurrence_id) "
        "VALUES (1, ?, '2026-10-08 18:45:00', 0, '2026-01-01 00:00:00', 'pack@google.com', ?)"
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute(insert, ("Pack Meeting", None))
        conn.execute(insert, ("Bowling Outing", "2026-10-15 18:45:00"))
        conn.execute(insert, ("Dinner", "2026-10-22 18:45:00"))
        conn.execute("UPDATE calendar_events SET recurrence_weekdays = '[0, 3]' WHERE recurrence_id IS NULL")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert, ("Second series", None))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert, ("Second bowling", "2026-10-15 18:45:00"))
        conn.commit()

    command.downgrade(config, "0061_normalize_stored_photos")
    with sqlite3.connect(db_path) as conn:
        titles = [row[0] for row in conn.execute("SELECT title FROM calendar_events")]
        columns = {row[1] for row in conn.execute("PRAGMA table_info(calendar_events)")}
    assert titles == ["Pack Meeting"]
    assert "recurrence_id" not in columns
    assert "recurrence_weekdays" not in columns


def test_shopping_categories_migration_folds_translations_and_adds_switch(tmp_path, monkeypatch):
    import json
    db_path = tmp_path / "shopping-0070.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0069_drop_dashboard_layout")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'Family')")
        conn.execute(
            "INSERT INTO shopping_lists (id, family_id, name, category_order) VALUES (1, 1, 'Weekly', ?)",
            (json.dumps(["Chilled", "Kühlregal", "Party"]),),
        )
        conn.execute(
            """
            INSERT INTO shopping_items (id, list_id, name, category, checked) VALUES
                (1, 1, 'Pears', 'Fruit & vegetables', 0),
                (2, 1, 'Plums', 'Obst & Gemüse', 0),
                (3, 1, 'Candles', 'Party', 0),
                (4, 1, 'Bread', NULL, 0)
            """
        )
    command.upgrade(config, "0070_shopping_categories")
    with sqlite3.connect(db_path) as conn:
        categories = conn.execute("SELECT category FROM shopping_items ORDER BY id").fetchall()
        assert categories == [("Obst & Gemüse",), ("Obst & Gemüse",), ("Party",), (None,)]
        assert json.loads(conn.execute("SELECT category_order FROM shopping_lists").fetchone()[0]) == ["Kühlregal", "Party"]
        assert conn.execute("SELECT shopping_categories FROM families").fetchone() == (1,)
    command.downgrade(config, "0069_drop_dashboard_layout")
    with sqlite3.connect(db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(families)")}
        assert "shopping_categories" not in columns


def test_rewards_goals_migration_localizes_preset_names_and_downgrades(tmp_path, monkeypatch):
    db_path = tmp_path / "rewards-goals.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0072_contacts_carry_birthdays")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One'), (2, 'Two')")
        conn.execute(
            "INSERT INTO reward_currencies (id, family_id, name, icon, created_at) VALUES "
            "(1, 1, 'Stars', 'star', '2026-01-01 10:00:00'), (2, 2, 'Taler', 'gem', '2026-01-01 10:00:00')"
        )
        conn.execute(
            "INSERT INTO rewards (id, family_id, currency_id, name, cost, is_active, created_at) "
            "VALUES (1, 1, 1, 'Cinema', 5, 1, '2026-01-01 10:00:00')"
        )
        conn.commit()

    command.upgrade(config, "0073_rewards_goals_and_praise")
    with sqlite3.connect(db_path) as conn:
        names = conn.execute("SELECT id, name FROM reward_currencies ORDER BY id").fetchall()
        kinds = conn.execute("SELECT kind, achieved_at FROM rewards").fetchall()
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        membership_columns = {row[1] for row in conn.execute("PRAGMA table_info(memberships)")}
    assert names == [(1, ""), (2, "Taler")]
    assert kinds == [("personal", None)]
    assert "praises" in tables
    assert "reward_goal_id" in membership_columns

    command.downgrade(config, "0072_contacts_carry_birthdays")
    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        membership_columns = {row[1] for row in conn.execute("PRAGMA table_info(memberships)")}
    assert "praises" not in tables
    assert "reward_goal_id" not in membership_columns


def test_member_birthdays_migration_fills_the_list_and_downgrades(tmp_path, monkeypatch):
    db_path = tmp_path / "member-birthdays.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0073_rewards_goals_and_praise")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One')")
        conn.execute(
            "INSERT INTO users (id, email, password_hash, display_name) VALUES "
            "(1, 'h@example.com', 'x', 'Hannelore'), (2, 'k@example.com', 'x', '')"
        )
        conn.execute(
            "INSERT INTO memberships (user_id, family_id, role, is_adult, date_of_birth) VALUES "
            "(1, 1, 'member', 1, '1950-03-14'), (2, 1, 'member', 0, NULL)"
        )
        conn.commit()

    command.upgrade(config, "0074_member_birthdays_links")
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute(
            "SELECT person_name, month, day, year, member_user_id, contact_id FROM family_birthdays"
        ).fetchall()
        contact_columns = {row[1] for row in conn.execute("PRAGMA table_info(contacts)")}
    assert rows == [("Hannelore", 3, 14, 1950, 1, None)]
    assert "member_user_id" in contact_columns

    command.downgrade(config, "0073_rewards_goals_and_praise")
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM family_birthdays").fetchone()[0] == 0
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert "contact_member_dismissals" not in tables



def test_notification_expiry_migration_backfills_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "notification-expiry.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0081_shopping_photo_thumbnails")

    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'One')")
        conn.execute(
            "INSERT INTO users (id, email, password_hash, display_name) VALUES (1, 'a@example.com', 'x', 'A')"
        )
        conn.execute(
            """
            INSERT INTO notifications (id, user_id, family_id, type, title, read, created_at)
            VALUES
                (1, 1, 1, 'event_reminder', 'Dentist', 0, '2026-11-01 10:00:00'),
                (2, 1, 1, 'birthday', 'Chloe', 1, '2026-11-14 07:00:00'),
                (3, 1, 1, 'duty_week', 'Duties', 0, '2026-11-08 17:00:00'),
                (4, 1, 1, 'event_assigned', 'Chloe Geburtstag', 1, '2026-11-12 09:00:00'),
                (5, 1, 1, 'task_due', 'Bins', 0, '2026-11-01 10:00:00')
            """
        )
        conn.execute(
            "INSERT INTO calendar_events (id, family_id, title, starts_at, all_day, recurrence) VALUES "
            "(1, 1, 'Weekly', '2026-11-03 16:00:00', 0, 'weekly'), (2, 1, 'Once', '2026-11-20 16:00:00', 0, NULL)"
        )
        conn.execute(
            "INSERT INTO reminder_snoozes (id, user_id, family_id, source_type, source_id, notification_type, title, remind_at) VALUES "
            "(1, 1, 1, 'event', 1, 'event_reminder', 'Weekly', '2026-11-17 15:00:00'), "
            "(2, 1, 1, 'event', 2, 'event_reminder', 'Once', '2026-11-17 15:00:00'), "
            "(3, 1, 1, 'task', 1, 'task_due', 'Bins', '2026-11-17 15:00:00')"
        )
        # More than one backfill batch.
        conn.executemany(
            "INSERT INTO notifications (id, user_id, family_id, type, title, read, created_at) VALUES (?, 1, 1, ?, 'x', 0, ?)",
            [(100 + n, "birthday", "2026-11-01 10:00:00") for n in range(1205)],
        )
        conn.commit()

    command.upgrade(config, "0082_notification_expiry")
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT id, read_at IS NOT NULL, expires_at FROM notifications WHERE id < 100 ORDER BY id").fetchall()
        batched = conn.execute(
            "SELECT COUNT(*) FROM notifications WHERE id >= 100 AND expires_at LIKE '2026-11-03 10:00:00%'"
        ).fetchone()[0]
        table_sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'notifications'").fetchone()[0]
        indexes = {row[1] for row in conn.execute("PRAGMA index_list(notifications)")}
        snooze_columns = {row[1] for row in conn.execute("PRAGMA table_info(reminder_snoozes)")}
        snooze_expiries = conn.execute("SELECT id, expires_at FROM reminder_snoozes ORDER BY id").fetchall()
        # Ids never repeat: deleting the newest rows does not hand their ids out again.
        conn.execute("DELETE FROM notifications WHERE id >= 100")
        conn.execute("INSERT INTO notifications (user_id, family_id, type, title, read) VALUES (1, 1, 'system', 'New', 0)")
        new_id = conn.execute("SELECT id FROM notifications WHERE title = 'New'").fetchone()[0]
        conn.execute("DELETE FROM notifications WHERE title = 'New'")
        conn.commit()
    assert batched == 1205
    assert "AUTOINCREMENT" in table_sql.upper()
    assert new_id == 100 + 1205
    assert {"ix_notifications_read_at", "ix_notifications_expires_at"} <= indexes
    assert "expires_at" in snooze_columns
    # A recurring event's snooze ends a day after it was snoozed (an hour before it ran out).
    assert [(row_id, (value or "")[:19]) for row_id, value in snooze_expiries] == [
        (1, "2026-11-18 14:00:00"), (2, ""), (3, ""),
    ]
    assert [(row_id, has_read_at) for row_id, has_read_at, _ in rows] == [(1, 0), (2, 1), (3, 0), (4, 1), (5, 0)]
    expiries = {row_id: (expires_at[:19] if expires_at else None) for row_id, _, expires_at in rows}
    assert expiries == {
        1: "2026-11-02 10:00:00",
        2: "2026-11-16 07:00:00",
        3: "2026-11-16 17:00:00",
        4: None,
        5: None,
    }

    command.downgrade(config, "0081_shopping_photo_thumbnails")
    with sqlite3.connect(db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(notifications)")}
        assert "expires_at" not in {row[1] for row in conn.execute("PRAGMA table_info(reminder_snoozes)")}
        assert conn.execute("SELECT COUNT(*) FROM notifications").fetchone()[0] == 5
    assert "read_at" not in columns and "expires_at" not in columns


@pytest.mark.skipif(
    not __import__("os").environ.get("TRIBU_TEST_POSTGRES_URL"),
    reason="needs an empty PostgreSQL database in TRIBU_TEST_POSTGRES_URL",
)
def test_notification_expiry_migration_converts_postgres_session_times(monkeypatch) -> None:
    """``now()`` wrote local wall time when sessions ran in another zone."""
    import os

    import sqlalchemy as sa

    url = os.environ["TRIBU_TEST_POSTGRES_URL"]
    engine = sa.create_engine(url.replace("postgresql://", "postgresql+psycopg2://", 1))
    with engine.begin() as conn:
        conn.execute(sa.text("DROP SCHEMA public CASCADE"))
        conn.execute(sa.text("CREATE SCHEMA public"))
        name = conn.execute(sa.text("SELECT current_database()")).scalar()
        conn.execute(sa.text(f'ALTER DATABASE "{name}" SET timezone TO \'Europe/Berlin\''))
    engine.dispose()
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    try:
        command.upgrade(config, "0081_shopping_photo_thumbnails")
        with engine.begin() as conn:
            conn.execute(sa.text("INSERT INTO families (id, name) VALUES (1, 'One')"))
            conn.execute(sa.text("INSERT INTO users (id, email, password_hash, display_name) VALUES (1, 'a@example.com', 'x', 'A')"))
            conn.execute(sa.text(
                "INSERT INTO notifications (id, user_id, family_id, type, title, read, created_at) VALUES "
                "(1, 1, 1, 'event_reminder', 'Winter', false, '2026-11-01 10:00:00'), "
                "(2, 1, 1, 'birthday', 'Summer', false, '2026-07-14 07:00:00')"
            ))
        command.upgrade(config, "0082_notification_expiry")
        with engine.begin() as conn:
            rows = conn.execute(sa.text("SELECT id, created_at, expires_at FROM notifications ORDER BY id")).fetchall()
        assert [(r.created_at, r.expires_at) for r in rows] == [
            # 10:00 in Berlin in winter is 09:00 UTC, in summer 07:00 is 05:00 UTC.
            (datetime(2026, 11, 1, 9, 0), datetime(2026, 11, 2, 9, 0)),
            (datetime(2026, 7, 14, 5, 0), datetime(2026, 7, 16, 5, 0)),
        ]
        command.downgrade(config, "0081_shopping_photo_thumbnails")
        with engine.begin() as conn:
            assert conn.execute(sa.text("SELECT created_at FROM notifications WHERE id = 1")).scalar() == datetime(2026, 11, 1, 10, 0)
    finally:
        with engine.begin() as conn:
            conn.execute(sa.text(f'ALTER DATABASE "{name}" RESET timezone'))
        engine.dispose()


def test_event_remind_only_creator_migration_defaults_to_everyone_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "event-remind-only-creator.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0082_notification_expiry")

    insert = (
        "INSERT INTO calendar_events (family_id, title, starts_at, all_day, created_at) "
        "VALUES (1, ?, '2026-12-01 09:00:00', 0, '2026-01-01 00:00:00')"
    )
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute(insert, ("Existing",))
        conn.commit()

    command.upgrade(config, "0083_event_remind_only_creator")
    with sqlite3.connect(db_path) as conn:
        conn.execute(insert, ("New",))
        rows = conn.execute("SELECT title, remind_only_creator FROM calendar_events ORDER BY id").fetchall()
        conn.commit()
    assert rows == [("Existing", 0), ("New", 0)]

    command.downgrade(config, "0082_notification_expiry")
    with sqlite3.connect(db_path) as conn:
        titles = [row[0] for row in conn.execute("SELECT title FROM calendar_events ORDER BY id")]
        columns = {row[1] for row in conn.execute("PRAGMA table_info(calendar_events)")}
        indexes = {row[1] for row in conn.execute("PRAGMA index_list(calendar_events)")}
    assert titles == ["Existing", "New"]
    assert "remind_only_creator" not in columns
    # The partial unique indexes on the UID survive the table rebuild.
    assert {"uq_calendar_events_family_uid", "uq_calendar_events_family_uid_recurrence"} <= indexes
    with sqlite3.connect(db_path) as conn:
        series_index = conn.execute(
            "SELECT sql FROM sqlite_master WHERE name = 'uq_calendar_events_family_uid'"
        ).fetchone()[0]
    assert "recurrence_id IS NULL" in series_index


def test_event_reminder_mutes_migration_creates_the_table_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "event-reminder-mutes.db"
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    command.upgrade(config, "0083_event_remind_only_creator")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute(
            "INSERT INTO users (id, email, display_name, must_change_password, has_completed_onboarding) "
            "VALUES (1, 'a@example.com', 'A', 0, 1)"
        )
        conn.execute(
            "INSERT INTO calendar_events (id, family_id, title, starts_at, all_day, created_at) "
            "VALUES (1, 1, 'Swim', '2026-12-01 09:00:00', 0, '2026-01-01 00:00:00')"
        )
        conn.commit()

    command.upgrade(config, "0084_event_reminder_mutes")
    insert = "INSERT INTO event_reminder_mutes (user_id, event_id, occurrence_start) VALUES (1, 1, ?)"
    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(insert, (None,))
        conn.execute(insert, ("2026-12-08 09:00:00.000000",))
        # One whole-series mute and one mute per occurrence and person.
        for duplicate in (None, "2026-12-08 09:00:00.000000"):
            with pytest.raises(sqlite3.IntegrityError):
                conn.execute(insert, (duplicate,))
        created = conn.execute("SELECT created_at FROM event_reminder_mutes").fetchall()
        assert all(row[0] for row in created)
        indexes = {row[1] for row in conn.execute("PRAGMA index_list(event_reminder_mutes)")}
        assert {"uq_event_reminder_mutes_series", "ix_event_reminder_mutes_event_id"} <= indexes
        snooze_columns = {row[1] for row in conn.execute("PRAGMA table_info(reminder_snoozes)")}
        assert {"occurrence_start", "event_created_at"} <= snooze_columns
        # Deleting the event removes its mutes.
        conn.execute("DELETE FROM calendar_events WHERE id = 1")
        assert conn.execute("SELECT COUNT(*) FROM event_reminder_mutes").fetchone()[0] == 0
        conn.commit()

    command.downgrade(config, "0083_event_remind_only_creator")
    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        snooze_columns = {row[1] for row in conn.execute("PRAGMA table_info(reminder_snoozes)")}
        snooze_indexes = {row[1] for row in conn.execute("PRAGMA index_list(reminder_snoozes)")}
    assert "event_reminder_mutes" not in tables
    assert not {"occurrence_start", "event_created_at"} & snooze_columns
    assert "ix_reminder_snoozes_due" in snooze_indexes
    command.upgrade(config, "head")


def test_subscription_color_migration_adds_nullable_column_and_downgrades(tmp_path, monkeypatch) -> None:
    db_path = tmp_path / "subscription-color.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.syspath_prepend(str(BACKEND_DIR))
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    command.upgrade(config, "0084_event_reminder_mutes")
    with sqlite3.connect(db_path) as conn:
        conn.execute("INSERT INTO families (id, name) VALUES (1, 'F')")
        conn.execute(
            "INSERT INTO calendar_subscriptions (id, family_id, name, source_url) "
            "VALUES (1, 1, 'School', 'https://feed.example.com/school.ics')"
        )
        conn.commit()

    command.upgrade(config, "0085_subscription_color")
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO calendar_subscriptions (id, family_id, name, source_url, color) "
            "VALUES (2, 1, 'Club', 'https://feed.example.com/club.ics', '#71a4dc')"
        )
        rows = conn.execute("SELECT id, name, color FROM calendar_subscriptions ORDER BY id").fetchall()
        conn.commit()
    assert rows == [(1, "School", None), (2, "Club", "#71a4dc")]

    command.downgrade(config, "0084_event_reminder_mutes")
    with sqlite3.connect(db_path) as conn:
        names = [row[0] for row in conn.execute("SELECT name FROM calendar_subscriptions ORDER BY id")]
        columns = {row[1] for row in conn.execute("PRAGMA table_info(calendar_subscriptions)")}
    assert names == ["School", "Club"]
    assert "color" not in columns
