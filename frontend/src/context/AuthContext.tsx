import React, { createContext, useContext, useEffect, useState } from "react";
import { api } from "../api/client";

type User = { id: string; name: string; email: string };
type Workspace = { id: string; name: string };

type AuthContextValue = {
  user: User | null;
  workspace: Workspace | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, workspaceName?: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      const data = await api<{ user: User; workspace: Workspace }>("/api/auth/me");
      setUser(data.user);
      setWorkspace(data.workspace);
    } catch {
      setUser(null);
      setWorkspace(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const login = async (email: string, password: string) => {
    const data = await api<{ user: User; workspace: Workspace }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });
    setUser(data.user);
    setWorkspace(data.workspace);
  };

  const register = async (name: string, email: string, password: string, workspaceName?: string) => {
    const data = await api<{ user: User; workspace: Workspace }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, workspaceName })
    });
    setUser(data.user);
    setWorkspace(data.workspace);
  };

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
    setWorkspace(null);
  };

  return <AuthContext.Provider value={{ user, workspace, loading, refresh, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
