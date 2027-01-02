"""Outbound webhook endpoint and delivery tests."""

from __future__ import annotations

import http.client
import io
import json
import socket
import ssl

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import WebhookDelivery, WebhookEndpoint
from tests.support import TestSession, auth, seed_member, seed_shopping_list

pytestmark = pytest.mark.usefixtures("app_db")

client = TestClient(app)


def _seed_admin(scopes: str = "admin:read,admin:write,shopping:write") -> tuple[str, int, int]:
    member = seed_member(
        "webhooks@example.com", scopes=scopes, family_name="Webhook Family", password="Password123",
        display_name="Webhook Admin", pat_name="webhook-pat",
    )
    return member.token, member.family_id, member.user_id


def _seed_webhook_endpoint(family_id: int, *, url: str = "https://receiver.example/hook?token=private") -> int:
    db = TestSession()
    try:
        endpoint = WebhookEndpoint(
            family_id=family_id,
            name="Receiver",
            url=url,
            events=["webhook.test"],
            active=True,
            secret_header_name="X-Tribu-Secret",
            secret_header_value="secret-value",
        )
        db.add(endpoint)
        db.commit()
        return int(endpoint.id)
    finally:
        db.close()



def test_create_webhook_redacts_url_and_secret():
    token, family_id, _ = _seed_admin()

    resp = client.post(
        "/webhooks",
        headers=auth(token),
        json={
            "family_id": family_id,
            "name": "Home Assistant",
            "url": "https://ha.example/api/webhook/synthetic-private-path?secret=private",
            "events": ["shopping.item.created", "task.created"],
            "secret_header_name": "X-Tribu-Secret",
            "secret_header_value": "super-secret",
        },
    )

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["name"] == "Home Assistant"
    assert body["url_redacted"] == "https://ha.example/[redacted]"
    assert body["has_secret"] is True
    assert "super-secret" not in str(body)
    assert "secret=private" not in str(body)
    assert "synthetic-private-path" not in str(body)


def test_rejects_invalid_webhook_url_without_echoing_secret_path():
    token, family_id, _ = _seed_admin()
    secret_url = "http://ha.example/api/webhook/private-token?secret=private-secret"

    resp = client.post(
        "/webhooks",
        headers=auth(token),
        json={
            "family_id": family_id,
            "name": "Unsafe endpoint",
            "url": secret_url,
            "events": ["webhook.test"],
        },
    )

    assert resp.status_code == 422
    body_text = str(resp.json())
    assert "private-token" not in body_text
    assert "private-secret" not in body_text
    assert secret_url not in body_text
    assert "[redacted]" in body_text


def test_rejects_reserved_secret_header_name():
    token, family_id, _ = _seed_admin()

    resp = client.post(
        "/webhooks",
        headers=auth(token),
        json={
            "family_id": family_id,
            "name": "Reserved header",
            "url": "https://ha.example/webhook",
            "events": ["webhook.test"],
            "secret_header_name": "Authorization",
            "secret_header_value": "secret-value",
        },
    )

    assert resp.status_code == 422
    assert "secret-value" not in str(resp.json())


@pytest.fixture
def webhook_transport(monkeypatch, request):
    peers, requests, timeouts, tls_hosts = [], [], [], []
    status_code = getattr(request, "param", 201)

    class FakeSocket:
        def __init__(self, *args):
            pass

        def settimeout(self, timeout):
            timeouts.append(timeout)

        def setsockopt(self, *args):
            pass

        def connect(self, peer):
            peers.append(peer)

        def sendall(self, data):
            requests.append(data)

        def makefile(self, *args, **kwargs):
            return io.BytesIO(f"HTTP/1.1 {status_code} Response\r\nContent-Length: 0\r\nConnection: close\r\nLocation: https://redirect.example/\r\n\r\n".encode())

        def close(self):
            pass

    def wrap_socket(context, sock, *, server_hostname, **kwargs):
        assert context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED
        assert context.minimum_version == ssl.TLSVersion.TLSv1_2
        tls_hosts.append(server_hostname)
        return sock

    monkeypatch.setattr(socket, "socket", FakeSocket)
    monkeypatch.setattr(ssl.SSLContext, "wrap_socket", wrap_socket)
    return peers, requests, timeouts, tls_hosts, status_code


@pytest.mark.parametrize("webhook_transport", [201, 302], indirect=True)
def test_webhook_post_uses_validated_address_and_preserves_https_request(monkeypatch, webhook_transport):
    from app.core import webhooks as webhooks_core

    peers, requests, timeouts, tls_hosts, expected_status = webhook_transport
    resolutions = []

    def dns(host, port, *args, **kwargs):
        resolutions.append((host, port))
        ip = "93.184.216.34" if len(resolutions) == 1 else "127.0.0.1"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]

    monkeypatch.setattr(socket, "getaddrinfo", dns)
    status = webhooks_core._post_webhook_json(
        "https://receiver.example:8443//hook;params?key=value",
        payload={"event_type": "webhook.test", "data": {"message": "hello"}},
        headers={"Content-Type": "application/json", "User-Agent": "Tribu-Webhooks/1.0", "X-Tribu-Secret": "secret"},
    )

    assert status == expected_status
    assert resolutions == [("receiver.example", 8443)]
    assert peers == [("93.184.216.34", 8443)]
    assert timeouts == [webhooks_core.WEBHOOK_TIMEOUT_SECONDS]
    assert tls_hosts == ["receiver.example"]
    headers, body = b"".join(requests).split(b"\r\n\r\n", 1)
    assert headers.startswith(b"POST //hook;params?key=value HTTP/1.1")
    assert b"host: receiver.example:8443" in headers.lower()
    assert b"content-type: application/json" in headers.lower()
    assert b"user-agent: tribu-webhooks/1.0" in headers.lower()
    assert b"x-tribu-secret: secret" in headers.lower()
    assert json.loads(body) == {"event_type": "webhook.test", "data": {"message": "hello"}}


def test_pinned_connection_cannot_reconnect_after_close(monkeypatch, webhook_transport):
    from app.core.calendar_subscriptions import _open_pinned_connection, _parse_subscription_url

    def unexpected_dns(*args, **kwargs):
        pytest.fail("closed pinned connection must not resolve the hostname again")

    monkeypatch.setattr(socket, "getaddrinfo", unexpected_dns)
    conn = _open_pinned_connection(
        _parse_subscription_url("https://receiver.example/hook"),
        (socket.AF_INET, socket.SOCK_STREAM, 6, ("93.184.216.34", 443)),
        3.0,
    )
    conn.close()
    with pytest.raises(http.client.NotConnected):
        conn.request("GET", "/hook")


def test_test_webhook_sends_redacted_delivery(monkeypatch):
    token, family_id, _ = _seed_admin()
    endpoint_id = _seed_webhook_endpoint(family_id)

    calls = []

    class FakeResponse:
        status_code = 204

    def fake_post(url, *, payload, headers):
        calls.append({"url": url, "payload": payload, "headers": headers})
        return FakeResponse.status_code

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", fake_post)

    resp = client.post(f"/webhooks/{endpoint_id}/test", headers=auth(token))

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["status"] == "delivered"
    assert body["delivery"]["status_code"] == 204
    assert calls[0]["url"] == "https://receiver.example/hook?token=private"
    assert calls[0]["headers"]["X-Tribu-Secret"] == "secret-value"
    assert calls[0]["payload"]["event_type"] == "webhook.test"
    assert "receiver.example" not in str(body)
    assert "secret-value" not in str(body)


def test_webhook_status_code_failure_is_recorded_safely(monkeypatch):
    token, family_id, _ = _seed_admin()
    endpoint_id = _seed_webhook_endpoint(family_id)

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", lambda *_args, **_kwargs: 503)

    resp = client.post(f"/webhooks/{endpoint_id}/test", headers=auth(token))

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["status"] == "failed"
    assert body["delivery"]["status_code"] == 503
    assert body["delivery"]["error"] == "HTTP 503"
    assert "secret-value" not in str(body)
    assert "token=private" not in str(body)


def test_webhook_connection_error_records_safe_operator_error(monkeypatch):
    token, family_id, _ = _seed_admin()
    endpoint_id = _seed_webhook_endpoint(family_id)

    def raise_connection_error(*_args, **_kwargs):
        raise ConnectionRefusedError("connection refused for token=private")

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", raise_connection_error)

    resp = client.post(f"/webhooks/{endpoint_id}/test", headers=auth(token))

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["status"] == "failed"
    assert body["delivery"]["status_code"] is None
    assert body["delivery"]["error"] == "ConnectionRefusedError"
    assert "token=private" not in str(body)
    assert "secret-value" not in str(body)


def test_webhook_timeout_error_records_safe_operator_error(monkeypatch):
    token, family_id, _ = _seed_admin()
    endpoint_id = _seed_webhook_endpoint(family_id)

    def raise_timeout(*_args, **_kwargs):
        raise TimeoutError("timeout for token=private")

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", raise_timeout)

    resp = client.post(f"/webhooks/{endpoint_id}/test", headers=auth(token))

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["status"] == "failed"
    assert body["delivery"]["status_code"] is None
    assert body["delivery"]["error"] == "TimeoutError"
    assert "token=private" not in str(body)
    assert "secret-value" not in str(body)


def test_subscribed_shopping_event_creates_delivery(monkeypatch):
    token, family_id, user_id = _seed_admin()
    list_id = seed_shopping_list(family_id, user_id=user_id)
    db = TestSession()
    db.add(WebhookEndpoint(
        family_id=family_id,
        name="Shopping Automation",
        url="https://automation.example/hook",
        events=["shopping.item.created"],
        active=True,
    ))
    db.commit()
    db.close()

    sent_payloads = []

    class FakeResponse:
        status_code = 200

    def fake_post(url, *, payload, headers):
        sent_payloads.append(payload)
        return FakeResponse.status_code

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", fake_post)

    resp = client.post(
        f"/shopping/lists/{list_id}/items",
        headers=auth(token),
        json={"name": "Milch"},
    )

    assert resp.status_code == 200, resp.json()
    assert sent_payloads[0]["event_type"] == "shopping.item.created"
    assert sent_payloads[0]["family_id"] == family_id
    assert sent_payloads[0]["data"]["name"] == "Milch"

    db = TestSession()
    try:
        delivery = db.query(WebhookDelivery).one()
        assert delivery.status == "delivered"
        assert delivery.status_code == 200
    finally:
        db.close()


def test_task_event_creates_delivery(monkeypatch):
    token, family_id, _ = _seed_admin("admin:read,admin:write,tasks:write")
    db = TestSession()
    endpoint = WebhookEndpoint(
        family_id=family_id,
        name="Task Automation",
        url="https://automation.example/tasks",
        events=["task.created"],
        active=True,
    )
    db.add(endpoint)
    db.commit()
    db.close()

    sent_payloads = []

    class FakeResponse:
        status_code = 202

    def fake_post(url, *, payload, headers):
        sent_payloads.append(payload)
        return FakeResponse.status_code

    from app.core import webhooks as webhooks_core

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", fake_post)

    resp = client.post(
        "/tasks",
        headers=auth(token),
        json={"family_id": family_id, "title": "Pack sports bag"},
    )

    assert resp.status_code == 200, resp.json()
    assert sent_payloads[0]["event_type"] == "task.created"
    assert sent_payloads[0]["family_id"] == family_id
    assert sent_payloads[0]["data"]["title"] == "Pack sports bag"

    db = TestSession()
    try:
        delivery = db.query(WebhookDelivery).one()
        assert delivery.status == "delivered"
        assert delivery.status_code == 202
    finally:
        db.close()


def test_inactive_or_unsubscribed_webhooks_are_skipped(monkeypatch):
    token, family_id, user_id = _seed_admin()
    list_id = seed_shopping_list(family_id, user_id=user_id)
    db = TestSession()
    db.add_all(
        [
            WebhookEndpoint(
                family_id=family_id,
                name="Inactive",
                url="https://inactive.example/hook",
                events=["shopping.item.created"],
                active=False,
            ),
            WebhookEndpoint(
                family_id=family_id,
                name="Other Event",
                url="https://other.example/hook",
                events=["task.created"],
                active=True,
            ),
        ]
    )
    db.commit()
    db.close()

    from app.core import webhooks as webhooks_core

    def fake_post(*args, **kwargs):
        raise AssertionError("No webhook should be sent")

    monkeypatch.setattr(webhooks_core, "_post_webhook_json", fake_post)

    resp = client.post(
        f"/shopping/lists/{list_id}/items",
        headers=auth(token),
        json={"name": "Bread"},
    )

    assert resp.status_code == 200, resp.json()
    db = TestSession()
    try:
        assert db.query(WebhookDelivery).count() == 0
    finally:
        db.close()


def test_webhook_delivery_blocks_private_network_targets(monkeypatch):
    token, family_id, _ = _seed_admin()
    endpoint_id = _seed_webhook_endpoint(family_id, url="https://receiver.example/hook")

    from app.core import webhooks as webhooks_core

    def private_dns(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port))]

    def unexpected_connection(*args):
        pytest.fail("connection should not be opened")

    monkeypatch.setattr(socket, "getaddrinfo", private_dns)
    monkeypatch.setattr(webhooks_core, "_open_pinned_connection", unexpected_connection)

    resp = client.post(f"/webhooks/{endpoint_id}/test", headers=auth(token))

    assert resp.status_code == 200, resp.json()
    body = resp.json()
    assert body["status"] == "failed"
    assert body["delivery"]["error"] == "NetworkTargetNotAllowed"


def test_webhook_delivery_reaches_private_hosts_only_when_listed(monkeypatch, webhook_transport):
    from app.core import webhooks as webhooks_core
    from app.core.calendar_subscriptions import IcsSubscriptionError

    peers, _, _, tls_hosts, expected_status = webhook_transport

    def lan_dns(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.50", port))]

    monkeypatch.setattr(socket, "getaddrinfo", lan_dns)
    monkeypatch.setenv("WEBHOOK_ALLOWED_HOSTS", " HomeAssistant.lan , 10.0.0.9")

    status = webhooks_core._post_webhook_json("https://homeassistant.lan/api/webhook/abc", payload={}, headers={})
    assert status == expected_status
    assert peers == [("192.168.1.50", 443)]
    assert tls_hosts == ["homeassistant.lan"]

    with pytest.raises(IcsSubscriptionError):
        webhooks_core._post_webhook_json("https://router.lan/admin", payload={}, headers={})
    assert len(peers) == 1
