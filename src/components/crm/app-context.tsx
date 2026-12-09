"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { api } from "@/lib/api-client";
import type { Me, ObjectDef, User } from "@/lib/types";
import { useApi } from "@/lib/use-api";

type AppState = {
  me: Me;
  objects: ObjectDef[];
  users: User[];
  can: (permission: string) => boolean;
  objectByKey: (key: string) => ObjectDef | undefined;
  userById: (id: string | null | undefined) => User | undefined;
  reloadObjects: () => Promise<unknown>;
  reloadUsers: () => Promise<unknown>;
};

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ me, children }: { me: Me; children: ReactNode }) {
  const objects = useApi("objects", () => api.objects.list().then((r) => r.data));
  const users = useApi("users", () => api.users.list().then((r) => r.data));

  const value = useMemo<AppState>(() => {
    const objs = objects.data ?? [];
    const us = users.data ?? [];
    return {
      me,
      objects: objs,
      users: us,
      can: (p) => me.permissions.includes(p),
      objectByKey: (key) => objs.find((o) => o.key === key),
      userById: (id) => (id ? us.find((u) => u.id === id) : undefined),
      reloadObjects: objects.reload,
      reloadUsers: users.reload,
    };
  }, [me, objects.data, users.data, objects.reload, users.reload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
