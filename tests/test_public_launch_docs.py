"""Durable public-surface checks for Tribu docs and launch assets."""

from html.parser import HTMLParser
from pathlib import Path
import json
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
README = ROOT / "README.md"
CONTRIBUTING = ROOT / "CONTRIBUTING.md"
DOCS_INDEX = ROOT / "docs" / "index.html"
OG_IMAGE = ROOT / "docs" / "assets" / "og-image.png"
SECURITY = ROOT / "SECURITY.md"
PR_TEMPLATE = ROOT / ".github" / "pull_request_template.md"
BACKUP_SECTION = ROOT / "frontend" / "components" / "admin" / "BackupSection.js"
EN_MESSAGES = ROOT / "frontend" / "i18n" / "en.json"
LOCALE_DIR = ROOT / "frontend" / "i18n"
COMPOSE = ROOT / "docker" / "docker-compose.yml"
DEV_COMPOSE = ROOT / "docker" / "docker-compose.dev.yml"
E2E_WORKFLOW = ROOT / ".github" / "workflows" / "e2e.yml"
LEGACY_BACKUP_SCRIPTS = (
    ROOT / "scripts" / "backup.sh",
    ROOT / "scripts" / "restore.sh",
)

ANDROID_CLIENT = re.compile(r"android (?:through|via|using|requires?) [^<\n]{0,100}davx5", re.IGNORECASE)
NATIVE_ANDROID_CLAIM = re.compile(r"native android sync|davx5 (?:is )?optional", re.IGNORECASE)


REQUIRED_META = {
    ("name", "description"),
    ("property", "og:title"),
    ("property", "og:description"),
    ("property", "og:image"),
    ("property", "og:url"),
    ("name", "twitter:card"),
    ("name", "twitter:image"),
}


class MetaParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = set()
        self.images = []
        self.links = []

    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if tag == "meta":
            for kind in ("name", "property"):
                if kind in data:
                    self.meta.add((kind, data[kind]))
        if tag == "img" and data.get("src"):
            self.images.append(data["src"])
        if tag == "a" and data.get("href"):
            self.links.append(data["href"])


def test_public_launch_page_has_social_metadata_and_assets():
    html = DOCS_INDEX.read_text(encoding="utf-8")
    parser = MetaParser()
    parser.feed(html)

    assert REQUIRED_META <= parser.meta
    assert "https://itsdnns.github.io/tribu/assets/og-image.png" in html
    assert OG_IMAGE.is_file() and OG_IMAGE.stat().st_size > 0


def test_public_launch_page_local_references_exist():
    html = DOCS_INDEX.read_text(encoding="utf-8")
    parser = MetaParser()
    parser.feed(html)

    local_refs = [
        ref
        for ref in [*parser.images, *parser.links]
        if ref
        and not ref.startswith("#")
        and "://" not in ref
        and not ref.startswith("mailto:")
    ]

    assert local_refs
    for ref in local_refs:
        assert not ref.startswith("/"), f"root-relative paths break project Pages: {ref}"
        assert (ROOT / "docs" / ref).exists(), f"missing docs-local asset/link: {ref}"


def test_readme_local_image_references_exist():
    readme = README.read_text(encoding="utf-8")
    refs = {
        ref
        for ref in re.findall(r'<img[^>]+src="([^"]+)"', readme)
        if "://" not in ref
    }

    assert refs
    for ref in refs:
        assert not ref.startswith("/"), f"root-relative local README reference: {ref}"
        assert (ROOT / ref).exists(), f"missing README local reference: {ref}"


def test_public_github_docs_avoid_process_leakage():
    public_docs = [README, CONTRIBUTING, SECURITY, PR_TEMPLATE, DOCS_INDEX]
    public_text = "\n".join(path.read_text(encoding="utf-8") for path in public_docs).lower()

    for forbidden in ("review gate", "reviewed the commit", "no discrete regression"):
        assert forbidden not in public_text


def test_landing_page_keeps_objective_security_and_phone_sync_caveats():
    landing = DOCS_INDEX.read_text(encoding="utf-8")

    assert "SECURE_COOKIES=true" in landing
    assert ANDROID_CLIENT.search(landing)
    assert not NATIVE_ANDROID_CLAIM.search(landing)


def test_backup_restore_guidance_uses_supported_public_docs():
    readme = README.read_text(encoding="utf-8")
    security = SECURITY.read_text(encoding="utf-8")
    admin_backup = BACKUP_SECTION.read_text(encoding="utf-8")

    for script in LEGACY_BACKUP_SCRIPTS:
        assert not script.exists(), f"legacy backup helper remains tracked: {script.relative_to(ROOT)}"

    supported_url = "https://github.com/itsDNNS/tribu/wiki/Backup-&-Restore"
    assert supported_url in readme
    assert supported_url in security
    assert supported_url in admin_backup

    admin_links = re.findall(r"'(https://[^']+)'", admin_backup)
    assert admin_links
    for link in admin_links:
        assert link.startswith("https://github.com/itsDNNS/tribu/wiki/"), f"admin backup help must link the Wiki: {link}"

    checked_text = "\n".join(
        path.read_text(encoding="utf-8")
        for path in (README, SECURITY, CONTRIBUTING, BACKUP_SECTION)
    )
    assert "scripts/backup.sh" not in checked_text
    assert "scripts/restore.sh" not in checked_text


def test_public_compose_is_image_only_and_uses_shared_database_password():
    compose = COMPOSE.read_text(encoding="utf-8")
    dev_compose = DEV_COMPOSE.read_text(encoding="utf-8")
    workflow = E2E_WORKFLOW.read_text(encoding="utf-8")

    db_url = "postgresql://tribu:" + "${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}" + "@postgres:5432/tribu"
    assert "build:" not in compose
    assert "postgresql://tribu:***@postgres" not in compose
    assert db_url in compose
    assert "ghcr.io/itsdnns/tribu-backend:latest" in compose
    assert "ghcr.io/itsdnns/tribu-frontend:latest" in compose
    assert "build:" in dev_compose
    assert "docker-compose.dev.yml" in workflow


def test_readme_example_generates_fresh_secrets(tmp_path):
    readme = README.read_text(encoding="utf-8")
    example = (ROOT / "docker" / ".env.example").read_text(encoding="utf-8")
    script = re.search(r"python3 - <<'PY'\n([\s\S]+?)\nPY", readme)
    assert script is not None, "documented secret generation is missing"
    assert all(call in script.group(1) for call in ("secrets.token_hex(32)", "secrets.token_hex(16)"))
    env = tmp_path / ".env"
    generated = []
    for _ in range(2):
        env.write_text(example, encoding="utf-8")
        subprocess.run([sys.executable, "-c", script.group(1)], cwd=tmp_path, env={}, check=True)
        content = env.read_text(encoding="utf-8")
        jwt = re.search(r"(?m)^JWT_SECRET=([0-9a-f]{64})$", content)
        password = re.search(r"(?m)^POSTGRES_PASSWORD=([0-9a-f]{32})$", content)
        assert jwt is not None and password is not None
        assert content.replace(jwt.group(1), "", 1).replace(password.group(1), "", 1) == example
        generated.append((jwt.group(1), password.group(1)))
    assert all(first != second for first, second in zip(*generated))


def test_security_and_setup_docs_keep_contractual_secret_guidance():
    readme = README.read_text(encoding="utf-8")
    security = SECURITY.read_text(encoding="utf-8")
    privacy = json.loads(EN_MESSAGES.read_text(encoding="utf-8"))["privacy_note"].lower()

    db_url = "postgresql://tribu:" + "${" + "POSTGRES_PASSWORD" + "}" + "@postgres:5432/tribu"
    assert db_url in readme
    assert all(term in security.lower() for term in ("non-root", "`tribu`", "`gosu`"))
    assert re.findall(r"(?m)^USER\s+(\S+)", (ROOT / "frontend" / "Dockerfile").read_text(encoding="utf-8"))[-1].split(":")[0] == "tribu"
    assert 'exec gosu tribu "$@"' in (ROOT / "backend" / "entrypoint.sh").read_text(encoding="utf-8")
    assert re.search(r"household data (?:stays|remains|is (?:kept|stored)) (?:only |solely )?on your (?:own )?server", privacy)
    assert re.search(r"admin-only (?:update|release) checks?[^.!?]{0,40}github[^.!?]{0,30}release metadata", privacy)


def test_locale_privacy_and_phone_sync_claims_are_caveated():
    locale_files = sorted(LOCALE_DIR.glob("*.json"))
    assert locale_files

    for locale_file in locale_files:
        messages = json.loads(locale_file.read_text(encoding="utf-8"))
        privacy = messages.get("privacy_note", "").lower()
        phone_intro = messages.get("phone_sync_intro", "").lower()

        assert re.search(r"android.{0,150}davx5", phone_intro), f"{locale_file.name} must caveat Android DAV sync"
        assert not re.search(r"\bios (?:and|und|y|et|e|en|și) android\b", phone_intro), f"{locale_file.name} keeps old native Android wording"
        if locale_file.stem == "en":
            assert ANDROID_CLIENT.search(phone_intro)
            assert not NATIVE_ANDROID_CLAIM.search(phone_intro)
        assert "github" in privacy, f"{locale_file.name} must disclose admin release checks"
