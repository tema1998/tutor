import { storage as SecureStore } from "./storage";
import { API_URL } from "./config";
import { t } from "./i18n";

export type User = {
  id: string; email: string | null; username: string | null; role: "student" | "parent"; parent_id: string | null;
  full_name: string; avatar_url: string | null; email_verified: boolean; is_admin: boolean; has_password: boolean;
  has_google: boolean; created_at: string;
};
export type TokenOut = { access_token: string; refresh_token: string | null; user: User };

const K_ACCESS = "access_token";
const K_REFRESH = "refresh_token";

let accessToken: string | null = null;

export async function loadTokens(): Promise<boolean> {
  accessToken = await SecureStore.getItemAsync(K_ACCESS);
  return accessToken != null;
}

export async function saveTokens(t: TokenOut) {
  accessToken = t.access_token;
  await SecureStore.setItemAsync(K_ACCESS, t.access_token);
  if (t.refresh_token) await SecureStore.setItemAsync(K_REFRESH, t.refresh_token);
}

export const getRefreshToken = () => SecureStore.getItemAsync(K_REFRESH);

export async function clearTokens() {
  accessToken = null;
  await Promise.all([SecureStore.deleteItemAsync(K_ACCESS), SecureStore.deleteItemAsync(K_REFRESH)]);
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function message(body: any, status: number): string {
  const d = body?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, "");
  return t.common.errorStatus(status);
}

/** Called when the session can no longer be refreshed (the auth context signs the user out). */
let onExpired: () => void = () => {};
export const setOnSessionExpired = (f: () => void) => { onExpired = f; };

let refreshing: Promise<TokenOut | null> | null = null;
export function refreshSession(): Promise<TokenOut | null> {
  refreshing ??= (async () => {
    try {
      const raw = await SecureStore.getItemAsync(K_REFRESH);
      if (!raw) return null;
      const r = await fetch(`${API_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept-Language": "ru" },
        body: JSON.stringify({ refresh_token: raw }),
      });
      if (!r.ok) return null;
      const t = (await r.json()) as TokenOut;
      await saveTokens(t);
      return t;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}, retry = true): Promise<T> {
  const r = await fetch(`${API_URL}/api${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      "Accept-Language": "ru",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401 && retry && accessToken && !path.startsWith("/auth/")) {
    const s = await refreshSession();
    if (s) return api<T>(path, opts, false);
    await clearTokens();
    onExpired();
  }
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, message(body, r.status));
  return body as T;
}
