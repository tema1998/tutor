import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, refreshSession, setToken, type TokenOut, type User } from "./api";

type Ctx = {
  user: User | null;
  loading: boolean;
  signIn: (path: string, body: unknown) => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (u: User | null) => void;
};
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    refreshSession()
      .then((s) => {
        if (s) { setToken(s.access_token); setUser(s.user); return; }
        // dev mode: backend may authenticate an existing account without a token (DEV_AUTH_EMAIL)
        return api<User>("/me").then(setUser).catch(() => {});
      })
      .finally(() => setLoading(false));
  }, []);

  const signIn = useCallback(async (path: string, body: unknown) => {
    const s = await api<TokenOut>(path, { body });
    setToken(s.access_token);
    setUser(s.user);
  }, []);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST", body: {} }).catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, signIn, signOut, setUser }), [user, loading, signIn, signOut]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
