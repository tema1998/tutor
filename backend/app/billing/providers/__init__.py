"""Payment provider interface. To add a provider (WebPay, Stripe, YooKassa…), implement `Provider`
in a new module and register it in `_REGISTRY`; the rest of billing does not change.

Contract:
- `checkout` returns a URL of the hosted payment page; the provider must send the customer back to `return_url`
  and report the result by webhook and/or `fetch`. With `save_card=True` the card must be tokenized for renewals.
- `charge` makes a merchant-initiated payment with a saved card token (renewals). Must be idempotent per payment.id.
- `fetch` returns the current state of a payment (by our payment.id) or None if the provider has no transaction yet.
- `webhook` authenticates the request (raise HTTPException(401) if forged) and returns the *verified* transaction.
Amounts are integers in minor units. `Tx.payment_id` is our Payment.id (tracking id on the provider side).
"""
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Literal

from fastapi import Request

from ...config import get_settings
from ...models import Payment


@dataclass
class Tx:
    payment_id: str | None
    status: Literal["succeeded", "failed", "pending"]
    amount: int
    currency: str
    uid: str = ""
    card_token: str | None = None
    card_last4: str = ""
    card_brand: str = ""
    message: str = ""


class Provider(ABC):
    name: str

    @abstractmethod
    async def checkout(self, p: Payment, *, email: str, lang: str, save_card: bool, return_url: str,
                       notify_url: str, description: str) -> str: ...

    @abstractmethod
    async def charge(self, p: Payment, *, token: str, email: str, notify_url: str, description: str) -> Tx: ...

    @abstractmethod
    async def fetch(self, p: Payment) -> Tx | None: ...

    @abstractmethod
    async def webhook(self, request: Request) -> Tx | None: ...


def _registry() -> dict[str, type[Provider]]:
    from .bepaid import BePaid
    from .fake import Fake
    return {"bepaid": BePaid, "fake": Fake}


_instances: dict[str, Provider] = {}


def get_provider(name: str | None = None) -> Provider | None:
    """Configured provider (or the one with the given name, e.g. for webhooks). None = billing disabled."""
    name = name if name is not None else get_settings().payment_provider
    cls = _registry().get(name)
    if not cls:
        return None
    if name not in _instances:
        _instances[name] = cls()
    return _instances[name]
