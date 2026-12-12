"""Development provider: a local "payment page" with Pay / Decline buttons (see routers/billing.py, /billing/fake).
Never enabled in production (config.get_settings refuses BILLING_PROVIDER=fake there)."""
from fastapi import Request

from ...config import get_settings
from ...models import Payment
from . import Provider, Tx


class Fake(Provider):
    name = "fake"

    def __init__(self):
        self.results: dict[str, Tx] = {}

    def complete(self, p: Payment, ok: bool, save_card: bool) -> Tx:
        tx = Tx(
            payment_id=str(p.id), status="succeeded" if ok else "failed", amount=p.amount, currency=p.currency,
            uid=f"fake-{p.id}", card_token=f"fake-token-{p.id}" if ok and save_card else None,
            card_last4="4242", card_brand="visa", message="" if ok else "Declined (test)",
        )
        self.results[str(p.id)] = tx
        return tx

    async def checkout(self, p, *, email, lang, save_card, return_url, notify_url, description) -> str:
        return f"{get_settings().public_url.rstrip('/')}/api/billing/fake/{p.id}?save_card={int(save_card)}"

    async def charge(self, p, *, token, email, notify_url, description) -> Tx:
        return self.complete(p, ok=not token.startswith("fail"), save_card=False)

    async def fetch(self, p: Payment) -> Tx | None:
        return self.results.get(str(p.id))

    async def webhook(self, request: Request) -> Tx | None:
        return None
