# Skillio — подготовка к ЦТ

SaaS for Belarusian school students preparing for the centralized testing (ЦТ/ЦЭ): math, Russian, physics.
Freemium: a student tries it for free, a parent pays for a subscription.
FastAPI + PostgreSQL + React (Vite, TypeScript, Framer Motion, KaTeX). Built on the Nova SaaS starter (auth, billing, jobs, admin).

## Product

- **Roles** — `users.role` = `student` | `parent`, chosen at sign-up. A parent creates accounts for children (login + password,
  no email; `users.parent_id`) or links an existing student via an invite link (`POST /api/family/invite` → `/family/link?token=…`).
  Parents see children's stats and pay for them (`student_id` in billing endpoints; `payments.payer_id`, `subscriptions.payer_id`).
  Deleting a parent deletes the accounts they created and unlinks the others.
- **Content** (`backend/app/models.py`): `Subject` → `Topic` → `Task` (part A: `single`/`multiple` choice, `answer` = option indices;
  part B: `short` answer, `answer` = accepted values, `,`/`.` and `ё`/`е` are equivalent). Text supports LaTeX: `$…, `$…$`.
  `ExamVariant` = ordered task list + minutes. Managed in Admin → «Контент» (`/api/admin/content/*`), incl. auto-generated variants.
- **Trainer** (`/api/trainer/next`, `/api/trainer/answer`): unseen tasks first, then ones answered wrong, then the longest-unseen.
- **Mistakes** (`backend/app/edu.py`, `/api/mistakes/*`, page `/app/mistakes`): a wrong answer (trainer or exam) opens a
  `Mistake` (error type = `Task.option_notes` of the chosen option); a correct answer on the task or an analog while it is due
  moves it 1 → 3 → 7 days, closed after 3. Analogs: same `Task.cluster_id` first, then shared `Task.skills` in the topic
  (`best_analog`). No analog → the student can ask AI for one (`/api/mistakes/{id}/generate`, daily AI quota, verified only).
- **Trainer order** (`pick_task`): due mistake reviews (as analogs) → unseen tasks on weak skills (<60%) → unseen → wrong → stale.
- **Task reports** («Ошибка в задаче», `/api/tasks/{id}/report`) → Admin → «Контент» → «Жалобы».
- **AI spend**: every AI call is metered (`ai.track()` → `AiRequest` tokens/cost, prices in `ai.PRICES`) → «Контент» → «Расходы ИИ».
  Admin AI: «Разметить ИИ» (topic/skills/difficulty/option notes), «Сделать 3 аналога» (drafts in the task's group).
- **Mock exams** (`/api/exams/*`): timer, autosave, auto-grading on finish or deadline; score = share of points on a 100 scale (approximate).
- **Stats** (`/api/stats`): streak, activity, per-topic accuracy (weak/medium/strong), rough CT forecast. Logic in `backend/app/edu.py`.
- **AI explanations** (`/api/tasks/{id}/explain`, only after the student answered): `backend/app/ai.py` — provider interface + prompt;
  `AI_PROVIDER` empty = demo stub in development, disabled in production. Add a provider class and register it in `_PROVIDERS`.
- **AI task rewriting** (Admin → «Контент» → CSV import → «Уникализировать», `POST /api/admin/content/tasks/ai-rewrite`):
  `backend/app/ai_tasks.py` on Groq (`GROQ_API_KEY`). Vision model reads the picture → `openai/gpt-oss-120b` writes a new task
  (strict JSON: text, options with typical-mistake distractors, `params` + `answer_expr`, picture strategy keep/plot/manual/none)
  → the backend evaluates the formula (whitelisted AST) → a blind solver with Python code execution → answers compared, one retry
  with feedback, auto-fix when formula and solver agree. Graphs are redrawn as SVG from data (`render_plot`). `AI_PROVIDER=groq`
  also serves student explanations.
- **AI scan/PDF import** (Admin → «Контент» → «Импорт заданий» → «Скриншот, фото или PDF», `POST /api/admin/content/tasks/parse-file`
  + `/parse-file/{id}/pages/{n}` + `/ai-complete`): `backend/app/ai_parse.py` renders PDF pages with pypdfium2, cuts dense pages
  into bands, marks figure candidates as numbered boxes (vector clusters for PDFs, ink-component clusters for photos/screenshots)
  and asks the vision model for tasks + figure ids. Crops go to B2 (`task-images/…`). Completion (`ai-complete`) keeps a source
  answer/solution when present, otherwise the model solves the task and a blind solver double-checks it; it also fills topic,
  skills, difficulty and option notes. Results land in the same editable table — nothing is saved until «Импортировать».
  Uploads need the 10MB proxy body limit (`client_max_body_size` in `deploy/nginx.skillio.conf`, `request_body` in `frontend/Caddyfile`).
- **Plans** (`backend/app/billing/plans.py`): free «Старт» (20 trainer answers/day, 1 mock exam/week, 3 AI/day), «Стандарт», «Премиум».
- Motivational quotes: `frontend/src/quotes.ts`.

## Local development

```bash
docker compose -p tutor_dev -f docker-compose.dev.yml up -d   # PostgreSQL
cd backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
alembic upgrade head && python -m app.seed                # demo tasks and variants (optional)
uvicorn app.main:app --reload                            # http://localhost:8000/api/docs
python -m app.worker                                     # background jobs (second terminal, from backend/)
cd frontend && npm install && npm run dev                # http://localhost:5173 (proxies /api)
```
Tests: `cd backend && pytest`.

## Android app (`mobile/`)

Expo + React Native (TypeScript) on the same backend:

```bash
cd mobile && npm install && npx expo start   # then press "a" for the Android emulator
```

- Set the backend address in `mobile/app.json` → `extra.apiUrl` (`http://10.0.2.2:8000` reaches `localhost` from the emulator; for a device use your LAN/public URL, HTTPS in production) and the site URL in `extra.webUrl` (billing opens in the browser — hosted payment page).
- Auth: the API returns `refresh_token` in `TokenOut` and accepts it in the JSON body of `POST /api/auth/refresh` and `/api/auth/logout` — browsers keep using the httpOnly cookie. Tokens are stored in `expo-secure-store`.
- `extra.apiUrl`/`extra.webUrl` can also be overridden with `EXPO_PUBLIC_API_URL`/`EXPO_PUBLIC_WEB_URL`.
- Included: sign-in/sign-up/password reset + native Google sign-in, subjects → topics → trainer (single/multiple/short answers, solutions, streak, AI explanations), progress stats, profile, light/dark themes. Not included: exams, family, notifications, admin — same API endpoints work if you add screens.
- Build a release APK/AAB with `npx eas-cli build -p android` (requires `npm i -g eas-cli` and an Expo account), or `npx expo run:android` for a dev build. Google sign-in needs a dev/release build — the native module isn't in Expo Go.

## Server setup (once)

1. Install Docker on the server, clone the repo to e.g. `/opt/app`, `cp .env.example .env` and fill it in
   (`SITE_ADDRESS=your.domain` gives automatic HTTPS via Caddy; ports 80/443 must be open).
2. `docker compose up -d --build`
3. Create an SSH key for deploys, add the public key to the server's `~/.ssh/authorized_keys`.
4. GitHub → Settings → Secrets (environment `production`): `SSH_HOST`, `SSH_USER`, `SSH_KEY` (private key), `DEPLOY_PATH` (`/opt/app`), optional `SSH_PORT`. Repository variable `APP_DOMAIN` (e.g. `skillio.vol-test.ru`) sets the API/web URL baked into the Android APK.

Every push to `main` runs tests, builds the frontend, builds a release APK (`mobile/scripts/release.mjs` on the CI runner), uploads the APK + `latest.json` into `frontend/public/downloads/` on the server (mounted into Caddy at `/downloads/`, shown on the `/download` page), then SSHes in and runs `deploy/deploy.sh` (git reset, `docker compose up -d --build`, migrations run on API start, health check).

To serve a subdomain like `skillio.vol-test.ru`: add an `A` DNS record for the subdomain pointing to the VPS, set `SITE_ADDRESS=skillio.vol-test.ru`, `PUBLIC_URL`/`TRUSTED_HOSTS` accordingly in the server `.env`, and keep `WEB_HTTP_PORT=80`/`WEB_HTTPS_PORT=443`.

If ports 80/443 are already taken by another container: bind the web service to localhost only — `SITE_ADDRESS=:80`, `WEB_HTTP_PORT=127.0.0.1:8000`, `WEB_HTTPS_PORT=127.0.0.1:8443` — and terminate TLS in the existing nginx using `deploy/nginx.skillio.conf` (`certbot certonly --nginx -d skillio.vol-test.ru`, then reload nginx). Still set `PUBLIC_URL`/`TRUSTED_HOSTS`/`COOKIE_SECURE` for the real domain.

## Database backups

In the admin portal, open «Резервные копии» to start a backup, see the history and the latest successful upload, or set a daily or weekly schedule (selected weekdays, Minsk time UTC+3). The background `worker` checks every five seconds. If it was offline, it runs one overdue backup after it returns, then resumes the schedule.

Configure the existing `B2_*` variables with an HTTPS endpoint and a private bucket. The application key must be allowed to write objects under `database-backups/`. Backups request the private ACL and server-side encryption (SSE-B2); they contain sensitive data, so keep access restricted and set a bucket lifecycle rule for this prefix if automatic expiry is needed. The application retains the execution history independently of object expiry. The Docker image includes `pg_dump` 16. For a local worker, install PostgreSQL 16 client tools and put `pg_dump` on `PATH`.

To verify a downloaded archive, run `pg_restore --list database.dump`. Restore it into an empty PostgreSQL database with `pg_restore --exit-on-error --no-owner --no-privileges --dbname=<database> database.dump` using a PostgreSQL 16 client. Keep the worker stopped during a restore and review the restored schedule and queued runs before restarting it.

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

## Language

The product is Russian-only. Frontend texts live in one typed dictionary `frontend/src/i18n/ru.ts`
(`const { t, locale } = useI18n()`, `plural()` for Russian plurals); API messages in `backend/app/i18n.py` (`t("key")`).
Never hard-code user-facing text in components or routers.

## Google sign-in

Google Cloud Console → Credentials → OAuth client ID (Web). Add your domain (and `http://localhost:5173`) to *Authorized JavaScript origins*, put the ID into `GOOGLE_CLIENT_ID`. The ID token is verified server-side.

Android app: create an Android OAuth client in the same project for the package `by.skillio.app` and your signing SHA-1 (debug keystore for dev builds, Play/EAS keystore for release). The app fetches the Web client ID from `/api/config` and requests an ID token with it, so the same `GOOGLE_CLIENT_ID` covers both site and app — no extra backend setting needed.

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
