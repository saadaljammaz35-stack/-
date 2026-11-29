"use client";

import type { User } from "@bayyinah/contracts";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError } from "./api";

type AuthState = { user: User | null; loading: boolean; refresh: () => Promise<User | null>; logout: () => Promise<void>; setUser: (u: User | null) => void };
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const { user: u } = await api<{ user: User | null }>("/auth/session");
      setUser(u);
      return u;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return <AuthContext.Provider value={{ user, loading, refresh, logout, setUser }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}
