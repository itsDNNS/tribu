import importlib

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text


def test_context_migration_preserves_existing_events_and_defaults_off():
    import importlib.util
    from pathlib import Path
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0089_event_day_context.py"
    spec = importlib.util.spec_from_file_location("event_day_context_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE calendar_events (id INTEGER PRIMARY KEY, title TEXT NOT NULL)"))
        conn.execute(text("INSERT INTO calendar_events VALUES (1, 'Holiday')"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
        assert conn.execute(text("SELECT title, display_as_context FROM calendar_events")).one() == ("Holiday", 0)
        conn.execute(text("INSERT INTO calendar_events (id, title) VALUES (2, 'Appointment')"))
        assert conn.execute(text("SELECT display_as_context FROM calendar_events WHERE id=2")).scalar_one() == 0
        with Operations.context(MigrationContext.configure(conn)):
            migration.downgrade()
        assert "display_as_context" not in {column["name"] for column in inspect(conn).get_columns("calendar_events")}
        assert conn.execute(text("SELECT COUNT(*) FROM calendar_events")).scalar_one() == 2
