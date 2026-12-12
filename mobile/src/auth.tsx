import React, { createContext, useContext, useEffect, useState } from "react";
import { api, clearTokens, getRefreshToken, loadTokens, refreshSession, saveTokens, TokenOut, User } from "./api";

type Auth = {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<string>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<Auth>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        if (await loadTokens()) {
          const s = await refreshSession();
          if (s) setUser(s.user);
          else await clearTokens();
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const value: Auth = {
    user, loading,
    async signIn(email, password) {
      const t = await api<TokenOut>("/auth/login", { body: { email, password } });
      await saveTokens(t);
      setUser(t.user);
    },
    async signUp(email, password) {
      const r = await api<{ detail: string }>("/auth/register", { body: { email, password, accept_terms: true } });
      return r.detail;
    },
    async signOut() {
      try { await api("/auth/logout", { method: "POST", body: { refresh_token: (await getRefreshToken()) ?? "" } }); } catch { /* ok */ }
      await clearTokens();
      setUser(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
