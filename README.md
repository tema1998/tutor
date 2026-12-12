# Nova — SaaS starter

FastAPI + PostgreSQL + React (Vite, TypeScript, Framer Motion). Mobile-first SPA, email/password and Google sign-in, Docker, CI/CD on push.

## Local development

```bash
docker compose -f docker-compose.dev.yml up -d          # PostgreSQL
cd backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
alembic upgrade head && uvicorn app.main:app --reload    # http://localhost:8000/api/docs
python -m app.worker                                     # background jobs (second terminal, from backend/)
cd frontend && npm install && npm run dev                # http://localhost:5173 (proxies /api)
```
Tests: `cd backend && pytest`.

## Server setup (once)

1. Install Docker on the server, clone the repo to e.g. `/opt/app`, `cp .env.example .env` and fill it in
   (`SITE_ADDRESS=your.domain` gives automatic HTTPS via Caddy; ports 80/443 must be open).
2. `docker compose up -d --build`
3. Create an SSH key for deploys, add the public key to the server's `~/.ssh/authorized_keys`.
4. GitHub → Settings → Secrets (environment `production`): `SSH_HOST`, `SSH_USER`, `SSH_KEY` (private key), `DEPLOY_PATH` (`/opt/app`), optional `SSH_PORT`.

Every push to `main` runs tests, builds the frontend, then SSHes in and runs `deploy/deploy.sh` (git reset, `docker compose up -d --build`, migrations run on API start, health check).

## Background jobs

Durable queue in PostgreSQL (`backend/app/queue.py`, worker `backend/app/worker.py`, compose service `worker`) — no Redis needed.

```python
# backend/app/tasks/billing.py — every module in app/tasks is auto-loaded by the worker
from datetime import timedelta
from ..queue import Queue

billing = Queue("billing", max_attempts=10, timeout=60, retry_delay=30)   # reusable: many tasks per queue

@billing.task                                    # name defaults to "billing.send_invoice"
async def send_invoice(invoice_id: str): ...

@billing.task(every=timedelta(days=1))           # periodic, runs once per interval across all workers
async def expire_trials(): ...

# in a request handler — the job is written in the same transaction as your data:
await send_invoice.defer(db, invoice_id=str(inv.id))            # options: delay=, run_at=, dedup_key=, priority=
await db.commit()
await send_invoice.defer_now(invoice_id="...")                  # outside a transaction (own commit)
```

Guarantees: a job is stored if and only if your transaction commits; failures are retried with exponential backoff
(`raise PermanentError` to stop retries); jobs of a crashed/killed worker are picked up again after `timeout + 30s`;
on SIGTERM the worker finishes running jobs (25 s) and returns unfinished ones to the queue; a worker only takes tasks
it knows, so jobs survive rolling deploys. Delivery is **at-least-once** — make tasks idempotent (pass IDs, not secrets
or big payloads). Scale with more workers (`docker compose up -d --scale worker=3`) or dedicated ones
(`python -m app.worker --queues emails`). Failed jobs are visible and retryable in Admin → «Задачи»; finished jobs are
cleaned up after `JOBS_KEEP_DAYS` (7), failed after `FAILED_JOBS_KEEP_DAYS` (30). In tests use `await drain()`.

Admin → «Метрики» (`GET /api/admin/metrics`): DAU/WAU/MAU, stickiness, MRR/ARR, ARPU, paying conversion, revenue,
customer and MRR churn over 30 days. Activity = one `user_activity` row per user per UTC day with an authenticated
request (`app/activity.py`), kept for `ACTIVITY_KEEP_DAYS` (400). Revenue history is rebuilt from succeeded payments.

## Billing (plans, subscriptions, payments)

Plans are code: `backend/app/billing/plans.py` (price per month in kopecks, `features`, `limits`); their names and
feature texts for the UI are in `frontend/src/i18n/*.ts` → `billing.plans`. Users choose on `/app/billing` (also shown on
the landing page): **Subscribe** = card is saved, charged monthly until cancelled; **Pay for a month** = one-off payment,
no card stored (months stack). No subscription row or an expired one = the `free` plan.

```python
from app.billing import current_plan, ensure_limit, require_feature

@router.get("/api-keys", dependencies=[Depends(require_feature("api"))])        # 402 if the plan lacks it
async def keys(...): ...

ensure_limit(await current_plan(db, user), "projects", used=projects_count)      # 402 when over the quota
```

Flow: `POST /api/billing/checkout` creates a `Payment` (pending) and returns the provider's hosted page URL → the
customer returns to `/app/billing?payment=…` (the page polls `GET /api/billing/payments/{id}`, which also asks the
provider) and/or the provider calls `POST /api/billing/webhook/{provider}`. Webhooks are authenticated and the
transaction is re-fetched from the provider, results are applied idempotently (`billing/service.py: apply_tx`), the
amount is checked against the payment. The `billing.scan` task (every 10 min) charges saved cards ~1 h before the
period ends (`RequestID` = payment id, so a retried request never charges twice); failed renewals keep access
(`past_due`) and are retried after 1, 2 and 4 days, then the plan ends. Users without auto-renewal get a reminder
`BILLING_REMINDER_DAYS` (3) before expiry. Abandoned payments are closed after 25 h. Emails: receipt, failed renewal,
plan ended, expiring soon. Plan switch starts a new period immediately (no proration).

Providers live in `billing/providers/` behind one interface (`checkout`, `charge`, `fetch`, `webhook`); add a module and
register it in `_registry()` to use WebPay, Stripe, YooKassa… Locally `BILLING_PROVIDER` is empty → `fake` provider
with a test page (Pay / Decline), no keys needed.

bePaid: set `BILLING_PROVIDER=bepaid`, `BEPAID_SHOP_ID`, `BEPAID_SECRET_KEY`, keep `BEPAID_TEST=true` until the
shop is live (test card 4200 0000 0000 0000). `PUBLIC_URL` must be reachable from the internet for webhooks. Ask your
bePaid manager to enable recurring (card-on-file, merchant-initiated) payments for the shop and confirm the
`additional_data.contract` values for your acquirer. Card data never touches your server (hosted page).

## Localization (RU / EN)

- **Frontend** — no i18n library: typed dictionaries in `frontend/src/i18n/ru.ts` (source of truth, defines the `Dict` type)
  and `en.ts` (must match it, so a missing key fails `tsc`). Use `const { t, lang, locale, setLang } = useI18n()`,
  then `t.settings.title`; `nl()` turns `\n` into `<br />`; format dates with `locale`. Initial language: `localStorage.lang`,
  else browser language (ru/be/uk/kk → RU, otherwise EN). Switch with the RU/EN button in every header or in Settings.
  Legal texts live in `pages/Legal.tsx` (Russian version prevails).
- **Backend** — every request sends `Accept-Language`; `app/i18n.py` stores it in a context var and `t("key")` returns
  the message (`MESSAGES` catalogue, fallback `DEFAULT_LOCALE`). Add new messages there, never hard-code text in routers.
- **Emails** use `users.locale`: set at sign-up and kept in sync with the language picked in the UI (`PATCH /api/me {"locale": "en"}`).

To add a language: extend `Lang`, `LANGS` and `dicts` in `i18n/index.tsx` with a new dictionary typed `Dict`; on the backend add it to `LANGS`, to every `MESSAGES` entry in `app/i18n.py` and to the `ProfileIn.locale` literal.

## Google sign-in

Google Cloud Console → Credentials → OAuth client ID (Web). Add your domain (and `http://localhost:5173`) to *Authorized JavaScript origins*, put the ID into `GOOGLE_CLIENT_ID`. The ID token is verified server-side.

## Security

Argon2 password hashes; short-lived JWT access token (kept in memory) + rotating refresh token in an httpOnly, SameSite=Strict cookie with reuse detection; per-IP rate limiting (in-memory — use Redis if you scale to several API replicas); CSP/HSTS headers in Caddy; docs disabled in production.

## Belarus compliance (technical measures — not legal advice)

Implemented per Law No. 99-Z "On personal data protection" (07.05.2021):
- explicit, recorded consent at registration (`consent_at`, `consent_version`); Google sign-up requires it too;
- privacy policy, terms and cookie policy pages (`frontend/src/pages/Legal.tsx`);
- data subject rights in the UI: export (`GET /api/me/export`), deletion/consent withdrawal (`DELETE /api/me`, hard delete);
- minimal data collection, no analytics/ads cookies, fonts self-hosted (no third-party requests except optional Google sign-in);
- cross-border transfer disclosure for Google sign-in (opt-in only).

Before launch you must: fill in the operator details in `Legal.tsx` (name, UNP, address, contact); host the database in Belarus if your policy states so; have a lawyer review the texts; check whether your activity requires notifying/registering with the National Center for Personal Data Protection; if you run a Belarusian information system with PD, follow OAC Order No. 66 (security classification); for payments use a Belarusian provider (e.g. bePaid, WebPay) and BYN pricing; Belarusian-language UI may be required for some audiences.
