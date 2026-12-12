"""bePaid (https://docs.bepaid.by): hosted payment page (Checkout API) + card-token charges for renewals.

Webhooks are authenticated with HTTP Basic (shop id / secret key), and the transaction is then re-fetched from
the gateway, so a forged or replayed body can never change a payment status.
"""
import base64
import hmac
import logging

import httpx
from fastapi import HTTPException, Request

from ...config import get_settings
from ...models import Payment
from . import Provider, Tx

log = logging.getLogger("billing.bepaid")
STATUS = {"successful": "succeeded", "failed": "failed", "declined": "failed", "expired": "failed", "error": "failed"}


def _tx(t: dict) -> Tx:
    card = t.get("credit_card") or {}
    return Tx(
        payment_id=t.get("tracking_id"), status=STATUS.get(t.get("status", ""), "pending"),  # type: ignore[arg-type]
        amount=int(t.get("amount") or 0), currency=t.get("currency") or "", uid=t.get("uid") or "",
        card_token=card.get("token"), card_last4=(card.get("last_4") or "")[:4], card_brand=(card.get("brand") or "")[:20],
        message=(t.get("friendly_message") or t.get("message") or "")[:255],
    )


class BePaid(Provider):
    name = "bepaid"

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self.transport = transport

    def _client(self, base: str) -> httpx.AsyncClient:
        s = get_settings()
        return httpx.AsyncClient(
            base_url=base, transport=self.transport, timeout=30, auth=(s.bepaid_shop_id, s.bepaid_secret_key),
            headers={"Accept": "application/json", "X-API-Version": "2"},
        )

    async def checkout(self, p, *, email, lang, save_card, return_url, notify_url, description) -> str:
        s = get_settings()
        order: dict = {"amount": p.amount, "currency": p.currency, "description": description, "tracking_id": str(p.id)}
        if save_card:
            order["additional_data"] = {"contract": ["recurring", "card_on_file"]}
        body = {"checkout": {
            "version": 2.1, "test": s.bepaid_test, "transaction_type": "payment", "attempts": 3,
            "settings": {
                "success_url": return_url, "decline_url": return_url, "fail_url": return_url, "cancel_url": return_url,
                "notification_url": notify_url, "language": lang, "customer_fields": {"read_only": ["email"]},
            },
            "payment_method": {"types": ["credit_card"]},
            "order": order, "customer": {"email": email},
        }}
        async with self._client(s.bepaid_checkout_url) as c:
            r = await c.post("/ctp/api/checkouts", json=body)
        if r.status_code >= 400:
            log.error("checkout failed payment=%s status=%s body=%s", p.id, r.status_code, r.text[:500])
            r.raise_for_status()
        return r.json()["checkout"]["redirect_url"]

    async def charge(self, p, *, token, email, notify_url, description) -> Tx:
        s = get_settings()
        body = {"request": {
            "amount": p.amount, "currency": p.currency, "description": description, "tracking_id": str(p.id),
            "test": s.bepaid_test, "notification_url": notify_url, "credit_card": {"token": token},
            "customer": {"email": email},
            "additional_data": {"contract": ["recurring"], "card_on_file": {"initiator": "merchant", "type": "delayed_charge"}},
        }}
        async with self._client(s.bepaid_gateway_url) as c:
            # RequestID makes a retried request (after a timeout/crash) return the original result instead of charging twice
            r = await c.post("/transactions/payments", json=body, headers={"RequestID": str(p.id)})
        data = r.json() if r.content else {}
        if "transaction" not in data:
            r.raise_for_status()
            raise RuntimeError(f"bePaid: unexpected response {r.status_code}: {r.text[:300]}")
        return _tx(data["transaction"])

    async def fetch(self, p: Payment) -> Tx | None:
        async with self._client(get_settings().bepaid_gateway_url) as c:
            r = await c.get(f"/v2/transactions/tracking_id/{p.id}")
        if r.status_code == 404:
            return None
        r.raise_for_status()
        data = r.json()
        items = data.get("transactions") or ([data["transaction"]] if data.get("transaction") else [])
        items = [t for t in items if t.get("type", "payment") == "payment"]
        if not items:
            return None
        # a hosted page allows several attempts with one tracking id: a successful one wins, otherwise the latest
        best = next((t for t in items if t.get("status") == "successful"), None) or max(items, key=lambda t: t.get("created_at") or "")
        return _tx(best)

    async def webhook(self, request: Request) -> Tx | None:
        s = get_settings()
        expected = "Basic " + base64.b64encode(f"{s.bepaid_shop_id}:{s.bepaid_secret_key}".encode()).decode()
        if not hmac.compare_digest(request.headers.get("authorization", "").encode(), expected.encode()):
            raise HTTPException(401)
        data = await request.json()
        uid = (data.get("transaction") or {}).get("uid")
        if not uid:  # e.g. an expired checkout token: nothing was charged
            return None
        async with self._client(s.bepaid_gateway_url) as c:
            r = await c.get(f"/transactions/{uid}")
        r.raise_for_status()
        return _tx(r.json()["transaction"])
