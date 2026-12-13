import { dict } from "./i18n";

export type User = {
  id: string; email: string | null; username: string | null; role: "student" | "parent"; parent_id: string | null;
  full_name: string; avatar_url: string | null; email_verified: boolean; is_admin: boolean; has_password: boolean;
  has_google: boolean; created_at: string;
};
export type TokenOut = { access_token: string; user: User };

let adminToken: string | null = null;
export const setAdminToken = (t: string | null) => (adminToken = t);

let accessToken: string | null = null;
export const setToken = (t: string | null) => (accessToken = t);

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function message(body: any, status: number): string {
  const d = body?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, "");
  return dict.common.errorStatus(status);
}

let refreshing: Promise<TokenOut | null> | null = null;
export function refreshSession(): Promise<TokenOut | null> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin", headers: { "Accept-Language": "ru" } })
    .then(async (r) => (r.ok ? ((await r.json()) as TokenOut) : null))
    .catch(() => null)
    .finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; blob?: Blob } = {}, retry = true): Promise<T> {
  const token = path.startsWith("/admin/") ? adminToken : accessToken;
  const r = await fetch("/api" + path, {
    method: opts.method ?? (opts.body || opts.blob ? "POST" : "GET"),
    credentials: "same-origin",
    headers: {
      "Accept-Language": "ru",
      ...(opts.body ? { "Content-Type": "application/json" } : opts.blob ? { "Content-Type": opts.blob.type } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.blob ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  if (path.startsWith("/admin/") && (r.status === 401 || r.status === 403)) {
    setAdminToken(null);
    window.dispatchEvent(new Event("admin-session-expired"));
  }
  if (r.status === 401 && retry && accessToken && !path.startsWith("/auth/") && !path.startsWith("/admin")) {
    const s = await refreshSession();
    if (s) { setToken(s.access_token); return api<T>(path, opts, false); }
  }
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, message(body, r.status));
  return body as T;
}
