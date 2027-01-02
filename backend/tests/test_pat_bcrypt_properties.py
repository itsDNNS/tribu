"""Regression tests for post-migration PAT invariants.

Two properties this suite pins down:

1. ``pat_lookup_key`` is a pure function of the plain token and does
   not depend on ``JWT_SECRET``. This is the property whose earlier
   HMAC-based implementation stranded every PAT on secret rotation
   (fixed in 69c1275).

2. A freshly-minted bcrypt PAT on a clean install authenticates via
   the single-equality ``token_lookup`` path without triggering lazy
   migration. The existing ``test_pat_hash_migration.py`` exercises
   the legacy fallback; this file covers the happy path for brand-new
   rows so both code paths have explicit coverage.
"""
from __future__ import annotations

import hashlib

from fastapi.testclient import TestClient

from app.main import app
from app.models import PersonalAccessToken
from app.security import (
    PAT_PREFIX,
    generate_pat,
    pat_lookup_key,
)
from tests.support import TestSession, add_member, auth


# ---------------------------------------------------------------------------
# Property 1: JWT_SECRET rotation does not invalidate PAT lookups
# ---------------------------------------------------------------------------

def test_pat_lookup_key_is_plain_sha256():
    """The on-disk index value is sha256(plain) with no secret mixed in."""
    plain = f"{PAT_PREFIX}rotation-probe"
    assert pat_lookup_key(plain) == hashlib.sha256(plain.encode()).hexdigest()


def test_pat_lookup_key_unaffected_by_jwt_secret_rotation(monkeypatch):
    """Changing the signing key must not change the stored PAT fingerprint."""
    import app.security as sec

    plain = f"{PAT_PREFIX}rotation-probe"
    before = pat_lookup_key(plain)
    monkeypatch.setattr(sec, "JWT_SECRET", "totally-different-secret-after-rotation")
    assert pat_lookup_key(plain) == before


# ---------------------------------------------------------------------------
# Property 2: Freshly-minted bcrypt PAT authenticates without migration
# ---------------------------------------------------------------------------

def test_fresh_bcrypt_pat_authenticates_without_migration(app_db):
    db = TestSession()
    member = add_member(db, "fresh-bcrypt@example.com", scopes=None, family_name="Fresh Family", display_name="Fresh Install")

    plain, token_hash, lookup_key = generate_pat()
    pat = PersonalAccessToken(
        user_id=member.user_id,
        name="fresh-pat",
        token_hash=token_hash,
        token_lookup=lookup_key,
        scopes="profile:read",
    )
    db.add(pat)
    db.commit()
    pat_id = pat.id

    # Row is in the post-migration layout: bcrypt envelope for verification
    # and a plain SHA-256 fingerprint for the index lookup.
    assert token_hash.startswith("$2")
    assert lookup_key == hashlib.sha256(plain.encode()).hexdigest()
    db.close()

    client = TestClient(app)
    resp = client.get("/tokens", headers=auth(plain))
    assert resp.status_code == 200, resp.text
    assert any(t["name"] == "fresh-pat" for t in resp.json())

    # Lazy migration must be a no-op here: the stored hash should still
    # be the exact bcrypt envelope minted at creation, bit-for-bit.
    db = TestSession()
    try:
        row = db.query(PersonalAccessToken).filter(PersonalAccessToken.id == pat_id).one()
        assert row.token_hash == token_hash
        assert row.token_lookup == lookup_key
        assert row.last_used_at is not None
    finally:
        db.close()
