import type {
  Activity,
  ApiKey,
  CrmRecord,
  FieldDef,
  ImportJob,
  InboundWebhook,
  ListMeta,
  Me,
  Notification,
  ObjectDef,
  OutboundWebhook,
  Role,
  RoleDef,
  Team,
  User,
  View,
  ViewFilter,
  ViewInput,
} from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Envelope<T, M = undefined> = { data: T; meta?: M };

async function request<T, M = undefined>(path: string, init: RequestInit = {}): Promise<Envelope<T, M>> {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { ...(init.body && !isForm ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  if (res.status === 204) return { data: undefined as T };
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth")) {
      // Outside React, so a hard navigation is the only option here.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    const err = body?.error ?? {};
    throw new ApiError(res.status, err.code ?? "error", err.message ?? res.statusText, err.details);
  }
  return body as Envelope<T, M>;
}

const json = (body: unknown) => JSON.stringify(body);
/** Server dedupes writes carrying the same key, so double-submits are safe. */
const idempotent = () => ({ "idempotency-key": crypto.randomUUID() });
const qs = (params: Record<string, string | number | undefined | null>) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
};

export type RecordQuery = {
  q?: string;
  filters?: ViewFilter[];
  sort?: string;
  page?: number;
  pageSize?: number;
  viewId?: string;
};

const recordQs = (query: RecordQuery) =>
  qs({
    q: query.q,
    filters: query.filters?.length ? JSON.stringify(query.filters) : undefined,
    sort: query.sort,
    page: query.page,
    pageSize: query.pageSize,
    viewId: query.viewId,
  });

const obj = (key: string) => `/api/v1/objects/${encodeURIComponent(key)}`;

export const api = {
  auth: {
    login: (email: string, password: string) =>
      request<{ user: User }>("/api/auth/login", { method: "POST", body: json({ email, password }) }),
    logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  },
  me: () => request<Me>("/api/v1/me"),
  users: {
    list: () => request<User[]>("/api/v1/users"),
    create: (input: { name: string; email: string; role: Role; password: string; teamId?: string | null }) =>
      request<User>("/api/v1/users", { method: "POST", body: json(input) }),
    update: (id: string, input: { name?: string; role?: Role; teamId?: string | null; active?: boolean }) =>
      request<User>(`/api/v1/users/${id}`, { method: "PATCH", body: json(input) }),
  },
  roles: {
    list: () => request<RoleDef[]>("/api/v1/roles"),
    create: (input: Omit<RoleDef, "isSystem">) => request<RoleDef>("/api/v1/roles", { method: "POST", body: json(input) }),
    update: (key: string, input: Partial<Omit<RoleDef, "key" | "isSystem">>) =>
      request<RoleDef>(`/api/v1/roles/${encodeURIComponent(key)}`, { method: "PATCH", body: json(input) }),
    remove: (key: string) => request<void>(`/api/v1/roles/${encodeURIComponent(key)}`, { method: "DELETE" }),
  },
  views: {
    list: (objectKey: string) => request<View[]>(`${obj(objectKey)}/views`),
    /** Views assigned to my role or team, across objects. */
    assigned: () => request<View[]>("/api/v1/views"),
    create: (objectKey: string, input: ViewInput) => request<View>(`${obj(objectKey)}/views`, { method: "POST", body: json(input) }),
    update: (id: string, input: Partial<ViewInput>) => request<View>(`/api/v1/views/${id}`, { method: "PATCH", body: json(input) }),
    remove: (id: string) => request<void>(`/api/v1/views/${id}`, { method: "DELETE" }),
  },
  teams: {
    list: () => request<Team[]>("/api/v1/teams"),
    create: (input: { name: string; leadUserId?: string | null; memberIds?: string[] }) => request<Team>("/api/v1/teams", { method: "POST", body: json(input) }),
    update: (id: string, input: { name?: string; leadUserId?: string | null; memberIds?: string[] }) =>
      request<Team>(`/api/v1/teams/${id}`, { method: "PATCH", body: json(input) }),
    remove: (id: string) => request<void>(`/api/v1/teams/${id}`, { method: "DELETE" }),
  },
  notifications: {
    list: (params: { unread?: boolean; limit?: number } = {}) =>
      request<Notification[], { unread: number }>(`/api/v1/notifications${qs({ unread: params.unread ? 1 : undefined, limit: params.limit })}`),
    markRead: (input: { ids: string[] } | { all: true }) => request<{ updated: number }>("/api/v1/notifications/read", { method: "POST", body: json(input) }),
  },
  objects: {
    list: () => request<ObjectDef[]>("/api/v1/objects"),
    create: (input: { key: string; label: string; pluralLabel: string; icon?: string; color?: string }) =>
      request<ObjectDef>("/api/v1/objects", { method: "POST", body: json(input) }),
    addField: (objectKey: string, input: Partial<FieldDef> & { key: string; label: string; type: FieldDef["type"] }) =>
      request<FieldDef>(`${obj(objectKey)}/fields`, { method: "POST", body: json(input) }),
    updateField: (objectKey: string, fieldKey: string, input: Partial<FieldDef>) =>
      request<FieldDef>(`${obj(objectKey)}/fields/${encodeURIComponent(fieldKey)}`, { method: "PATCH", body: json(input) }),
    deleteField: (objectKey: string, fieldKey: string) =>
      request<void>(`${obj(objectKey)}/fields/${encodeURIComponent(fieldKey)}`, { method: "DELETE" }),
    exportUrl: (objectKey: string, query: RecordQuery = {}) => {
      const filters = query.filters ?? [];
      return `${obj(objectKey)}/export${qs({
        format: "csv",
        q: query.q,
        viewId: query.viewId,
        filters: filters.length ? JSON.stringify(filters) : undefined,
      })}`;
    },
  },
  records: {
    list: (objectKey: string, query: RecordQuery = {}) => request<CrmRecord[], ListMeta>(`${obj(objectKey)}/records${recordQs(query)}`),
    get: (objectKey: string, id: string) => request<CrmRecord>(`${obj(objectKey)}/records/${id}`),
    create: (objectKey: string, input: { data: Record<string, unknown>; ownerId?: string | null }) =>
      request<CrmRecord>(`${obj(objectKey)}/records`, { method: "POST", body: json(input), headers: idempotent() }),
    update: (objectKey: string, id: string, input: { data?: Record<string, unknown>; ownerId?: string | null }) =>
      request<CrmRecord>(`${obj(objectKey)}/records/${id}`, { method: "PATCH", body: json(input) }),
    remove: (objectKey: string, id: string) => request<void>(`${obj(objectKey)}/records/${id}`, { method: "DELETE" }),
    activities: (objectKey: string, id: string) => request<Activity[]>(`${obj(objectKey)}/records/${id}/activities`),
    addActivity: (objectKey: string, id: string, input: { type: string; body: string; payload?: Record<string, unknown> }) =>
      request<Activity>(`${obj(objectKey)}/records/${id}/activities`, { method: "POST", body: json(input) }),
  },


  imports: {
    list: () => request<ImportJob[]>("/api/v1/imports"),
    get: (id: string) => request<ImportJob>(`/api/v1/imports/${id}`),
    uploadCsv: (objectKey: string, file: File, mode: "upsert" | "create", mapping: Record<string, string>) => {
      const form = new FormData();
      form.set("file", file);
      form.set("mode", mode);
      form.set("mapping", JSON.stringify(mapping));
      return request<ImportJob>(`${obj(objectKey)}/import`, { method: "POST", body: form, headers: idempotent() });
    },
    fromSheet: (objectKey: string, sheetUrl: string, mode: "upsert" | "create", mapping: Record<string, string>) =>
      request<ImportJob>(`${obj(objectKey)}/import`, { method: "POST", body: json({ sheetUrl, mode, mapping }), headers: idempotent() }),
  },
  apiKeys: {
    list: () => request<ApiKey[]>("/api/v1/api-keys"),
    create: (input: { name: string; role?: Role }) => request<ApiKey>("/api/v1/api-keys", { method: "POST", body: json(input) }),
    revoke: (id: string) => request<void>(`/api/v1/api-keys/${id}`, { method: "DELETE" }),
  },
  inbound: {
    list: () => request<InboundWebhook[]>("/api/v1/webhooks/inbound"),
    create: (input: { name: string; objectKey: string; mapping?: Record<string, string>; defaults?: Record<string, unknown> }) =>
      request<InboundWebhook>("/api/v1/webhooks/inbound", { method: "POST", body: json(input) }),
    update: (id: string, input: Partial<InboundWebhook>) =>
      request<InboundWebhook>(`/api/v1/webhooks/inbound/${id}`, { method: "PATCH", body: json(input) }),
    remove: (id: string) => request<void>(`/api/v1/webhooks/inbound/${id}`, { method: "DELETE" }),
  },
  outbound: {
    list: () => request<OutboundWebhook[]>("/api/v1/webhooks/outbound"),
    create: (input: { name: string; url: string; events: string[]; objectKeys: string[] }) =>
      request<OutboundWebhook>("/api/v1/webhooks/outbound", { method: "POST", body: json(input) }),
    update: (id: string, input: Partial<OutboundWebhook>) =>
      request<OutboundWebhook>(`/api/v1/webhooks/outbound/${id}`, { method: "PATCH", body: json(input) }),
    remove: (id: string) => request<void>(`/api/v1/webhooks/outbound/${id}`, { method: "DELETE" }),
  },
};
