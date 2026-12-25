#!/usr/bin/env python3
"""Render production .env from GitHub Actions secrets/env vars (run in CI)."""
import os
import sys

REQUIRED = ["POSTGRES_PASSWORD", "SECRET_KEY"]
OPTIONAL = [
    "SITE_ADDRESS", "WEB_HTTP_PORT", "WEB_HTTPS_PORT", "PUBLIC_URL", "TRUSTED_HOSTS",
    "COOKIE_SECURE", "GOOGLE_CLIENT_ID", "ADMIN_LOGIN", "ADMIN_PASSWORD", "VITE_ADMIN_PATH",
    "APP_NAME", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "SMTP_SSL",
    "B2_ENDPOINT_URL", "B2_KEY_ID", "B2_APPLICATION_KEY", "B2_BUCKET",
    "BILLING_PROVIDER", "BILLING_CURRENCY", "BEPAID_SHOP_ID", "BEPAID_SECRET_KEY", "BEPAID_TEST",
    "EMAIL_VERIFICATION",
    "FRONT_PROXY_NETWORK",
    "WORKER_CONCURRENCY", "AI_PROVIDER", "GROQ_API_KEY", "GROQ_MODEL", "GROQ_VISION_MODEL", "GROQ_MAX_TOKENS",
]
DEFAULTS = {
    "SITE_ADDRESS": ":80",
    "WEB_HTTP_PORT": "127.0.0.1:8000",
    "WEB_HTTPS_PORT": "127.0.0.1:8444",
    "COOKIE_SECURE": "true",
    "APP_NAME": "Skillio",
}

missing = [k for k in REQUIRED if not os.environ.get(k)]
if missing:
    sys.exit(f"Missing required secrets: {', '.join(missing)}")

lines = [f"{k}={os.environ[k]}" for k in REQUIRED]
for k in OPTIONAL:
    v = os.environ.get(k, DEFAULTS.get(k))
    if v is not None and v != "":
        lines.append(f"{k}={v}")

with open("production.env", "w") as f:
    f.write("\n".join(lines) + "\n")
os.chmod("production.env", 0o600)
print(f"Rendered production.env with {len(lines)} keys")
