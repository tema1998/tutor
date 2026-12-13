# Skillio — notes for agents

- Product: Russian-only SaaS for CT (ЦТ/ЦЭ) preparation in Belarus. See README «Product» for the domain model.
- Local DB: `docker compose -p tutor_dev -f docker-compose.dev.yml up -d` (project name avoids clashing with base_saas).
- Backend (from `backend/`): `.venv/Scripts/alembic upgrade head`, `.venv/Scripts/python -m app.seed` (demo content),
  `.venv/Scripts/uvicorn app.main:app --reload`. Tests: `.venv/Scripts/python -m pytest -q` (SQLite, no DB needed).
- Frontend (from `frontend/`): `npm run dev` (http://localhost:5173, proxies /api), check: `npx tsc --noEmit`, `npm run build`.
- Mobile (from `mobile/`): `npx expo start` (Expo SDK 52; check: `npm run typecheck`, `npx expo export --platform android`, `npx expo-doctor`).
  Google sign-in needs a dev/release build (`expo run:android` / EAS), not Expo Go. Mobile strings live in `mobile/src/i18n.ts`.
- Working copy uses CRLF (`core.autocrlf=true`): scripted text replacements must normalise line endings.
- All user-facing text: `frontend/src/i18n/ru.ts` and `backend/app/i18n.py` — no hard-coded strings.
