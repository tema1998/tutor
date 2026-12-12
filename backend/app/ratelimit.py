import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

from .config import get_settings
from .i18n import t


def client_ip(request: Request) -> str:
    """Peer address as resolved by uvicorn --proxy-headers (never trust raw X-Forwarded-For here)."""
    return request.client.host if request.client else "?"


def rate_limit(limit: int, window: int = 60):
    """Simple in-memory sliding window limiter per client IP (single-instance deployments)."""
    hits: dict[str, deque[float]] = defaultdict(deque)
    state = {"swept": time.monotonic()}

    async def dep(request: Request) -> None:
        if not get_settings().rate_limit_enabled:
            return
        t = time.monotonic()
        if t - state["swept"] > window:
            state["swept"] = t
            for k in [k for k, q in hits.items() if not q or q[-1] < t - window]:
                del hits[k]
        q = hits[client_ip(request)]
        while q and q[0] < t - window:
            q.popleft()
        if len(q) >= limit:
            raise HTTPException(429, t("too_many_requests"), headers={"Retry-After": str(window)})
        q.append(t)

    return dep
