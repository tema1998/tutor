# Skillio — notes for agents

- Product: Russian-only SaaS for CT (ЦТ/ЦЭ) preparation in Belarus. See README «Product» for the domain model.
- Local DB: `docker compose -p tutor_dev -f docker-compose.dev.yml up -d` (project name avoids clashing with base_saas).
- Backend (from `backend/`): `.venv/Scripts/alembic upgrade head`, `.venv/Scripts/python -m app.seed` (demo content),
  `.venv/Scripts/uvicorn app.main:app --reload`. Tests: `.venv/Scripts/python -m pytest -q` (SQLite, no DB needed).
- Frontend (from `frontend/`): `npm run dev` (http://localhost:5173, proxies /api), check: `npx tsc --noEmit`, `npm run build`.
- Mobile (from `mobile/`): `npx expo start` (Expo SDK 52; check: `npm run typecheck`, `npx expo export --platform android`, `npx expo-doctor`).
  Google sign-in needs a dev/release build (`expo run:android` / EAS), not Expo Go. Mobile strings live in `mobile/src/i18n.ts`.
- Local standalone APK (from `mobile/`, Windows): `scripts\build-apk.bat <API_URL> <WEB_URL>` builds release APK to `%USERPROFILE%\Desktop\Skillio.apk` with build time embedded. For ngrok forwarding to Vite, use the same HTTPS tunnel URL for both arguments (Vite proxies `/api`); current tunnel: `http://127.0.0.1:4040/api/tunnels`.
- Admin portal: `VITE_ADMIN_PATH` (default `/control-room`, rebuild frontend after changes); `ADMIN_LOGIN` and `ADMIN_PASSWORD` configure a separate env-only identity. Empty credentials disable login. `ADMIN_EMAIL` no longer grants access; ordinary user tokens and `is_admin` cannot authorize admin APIs.
- Database backups: admin «Резервные копии», `app/backups.py`, `app/routers/admin_backups.py`; schedule uses Minsk UTC+3 and runs in `python -m app.worker` (include `backups` if filtering queues). Requires private B2 bucket with bucket-ACL read and object-write permissions, plus PostgreSQL 16 `pg_dump` on PATH (included in backend image).
- When running SQLite tests concurrently with another session, set `DATABASE_URL=sqlite+aiosqlite:///:memory:` to avoid shared `test.db` DDL collisions. With real B2 credentials in `.env`, also pass empty `B2_ENDPOINT_URL`, `B2_KEY_ID`, `B2_APPLICATION_KEY`, `B2_BUCKET` to the test process: the avatar-disabled test assumes storage is off.
- Working copy uses CRLF (`core.autocrlf=true`): scripted text replacements must normalise line endings.
- All user-facing text: `frontend/src/i18n/ru.ts` and `backend/app/i18n.py` — no hard-coded strings.
- AI on Groq: `GROQ_API_KEY` enables task rewriting in the CSV import (`backend/app/ai_tasks.py`, prompts inside); `AI_PROVIDER=groq` for explanations. Tests mock `ai_tasks.groq_chat`.
- AI scan/PDF import: `backend/app/ai_parse.py` (+ `parse-file`, `…/pages/{n}`, `ai-complete` in `admin_content.py`; UI in `ImportCsv.tsx`). The vision model cannot localize figures: never trust its `box` — figure candidates are computed deterministically (PDF vector-object clusters / raster ink clusters) and drawn as numbered Р-boxes for the model to pick. Qwen's OTPM is small, so `groq_chat` shrinks `max_completion_tokens` on 413/429 and retries.
- Mistakes/analogs/adaptive trainer live in `backend/app/edu.py` (+ `routers/mistakes.py`, `content_ai.py`); tests in `tests/test_mistakes.py`. SQLite tests don't enforce FKs — flush a new Task before rows that reference it.
- On Windows `uvicorn --reload` sometimes misses edits: restart the server after backend changes before live checks.
- Android download page: `/download`; `/app` and `/app/` remain the web dashboard. APKs and `latest.json` are published to ignored `frontend/public/downloads/` and mounted into Caddy; Vite serves the same directory locally.
- After any Android changes, the agent must run `npm run apk:build` from `mobile/` and verify `frontend/public/downloads/latest.json` and its APK before finishing. This is a one-shot build/publication, not a watcher. Build-script checks: `node --test scripts/release.test.mjs`.
- Ngrok is started manually by the user. Its fixed URL is `https://nondiscretionary-nonportentously-celine.ngrok-free.dev`, configured in `mobile/app.json` for API and web. No `ANDROID_PUBLIC_URL`, ngrok autostart, watcher, or periodic polling on the download page. Android builds use the host Windows SDK/JDK, not a container.
