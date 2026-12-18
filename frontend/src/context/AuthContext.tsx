import React, { createContext, useContext, useEffect, useState } from "react";
import { ApiError, api } from "../api/client";

type User = { id: string; name: string; email: string; pendingEmail?: string | null; emailVerifiedAt?: string | null };
type Workspace = { id: string; name: string };
type LoginResult = { workspaceSelectionRequired: boolean; workspaces?: Workspace[] };

type AuthContextValue = {
  user: User | null;
  workspace: Workspace | null;
  workspaces: Workspace[];
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string, workspaceId?: string) => Promise<LoginResult>;
  register: (name: string, email: string, password: string, workspaceName?: string) => Promise<void>;
  createWorkspace: (name: string) => Promise<void>;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      const data = await api<{ user: User; workspace: Workspace; workspaces: Workspace[] }>("/api/auth/me");
      setUser(data.user);
      setWorkspace(data.workspace);
      setWorkspaces(data.workspaces);
    } catch (error) {
      if (
        error instanceof ApiError
        && (error.status === 401 || error.status === 403)
      ) {
        setUser(null);
        setWorkspace(null);
        setWorkspaces([]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const login = async (email: string, password: string, workspaceId?: string): Promise<LoginResult> => {
    const data = await api<{
      user?: User;
      workspace?: Workspace;
      workspaces?: Workspace[];
      workspaceSelectionRequired?: boolean;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, workspaceId })
    });
    if (data.workspaceSelectionRequired) {
      return { workspaceSelectionRequired: true, workspaces: data.workspaces ?? [] };
    }
    if (!data.user || !data.workspace) throw new Error("Login response did not include an active workspace");
    setUser(data.user);
    setWorkspace(data.workspace);
    setWorkspaces(data.workspaces ?? [data.workspace]);
    return { workspaceSelectionRequired: false };
  };

  const register = async (name: string, email: string, password: string, workspaceName?: string) => {
    const data = await api<{ user: User; workspace: Workspace; workspaces: Workspace[] }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, workspaceName })
    });
    setUser(data.user);
    setWorkspace(data.workspace);
    setWorkspaces(data.workspaces);
  };

  const createWorkspace = async (name: string) => {
    const data = await api<{ workspace: Workspace; workspaces: Workspace[] }>("/api/workspaces", {
      method: "POST",
      body: JSON.stringify({ name })
    });
    setWorkspace(data.workspace);
    setWorkspaces(data.workspaces);
  };

  const switchWorkspace = async (workspaceId: string) => {
    const data = await api<{ workspace: Workspace }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/select`, {
      method: "POST"
    });
    setWorkspace(data.workspace);
  };

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
    setWorkspace(null);
    setWorkspaces([]);
  };

  return <AuthContext.Provider value={{ user, workspace, workspaces, loading, refresh, login, register, createWorkspace, switchWorkspace, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
