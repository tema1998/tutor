import React, { createContext, useContext, useEffect, useState } from "react";
import { api, clearTokens, getRefreshToken, loadTokens, refreshSession, saveTokens, setOnSessionExpired, TokenOut, User } from "./api";
import { googleIdToken, googleSignOut } from "./google";

export type Role = "student" | "parent";

type Auth = {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Returns false when the user closed the Google account picker. */
  signInWithGoogle: (opts: { role: Role; acceptTerms: boolean }) => Promise<boolean>;
  signUp: (data: { email: string; password: string; role: Role }) => Promise<string>;
  signOut: () => Promise<void>;
  setUser: (u: User) => void;
};

const Ctx = createContext<Auth>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setOnSessionExpired(() => setUser(null));
    (async () => {
      try {
        if (await loadTokens()) {
          const s = await refreshSession();
          if (s) { setUser(s.user); return; }
          await clearTokens();
        }
        // dev mode: backend may authenticate an existing account without a token (DEV_AUTH_EMAIL)
        await api<User>("/me").then(setUser).catch(() => {});
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const start = async (t: TokenOut) => { await saveTokens(t); setUser(t.user); };

  const value: Auth = {
    user, loading, setUser,
    async signIn(email, password) {
      await start(await api<TokenOut>("/auth/login", { body: { email, password } }));
    },
    async signInWithGoogle({ role, acceptTerms }) {
      const credential = await googleIdToken();
      if (!credential) return false;
      await start(await api<TokenOut>("/auth/google", { body: { credential, role, accept_terms: acceptTerms } }));
      return true;
    },
    async signUp({ email, password, role }) {
      const r = await api<{ detail: string }>("/auth/register", { body: { email, password, role, accept_terms: true } });
      return r.detail;
    },
    async signOut() {
      try { await api("/auth/logout", { method: "POST", body: { refresh_token: (await getRefreshToken()) ?? "" } }); } catch { /* ok */ }
      await Promise.all([clearTokens(), googleSignOut()]);
      setUser(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
