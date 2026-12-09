"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { MenuLabel, Popover, Spinner } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { Notification } from "@/lib/types";
import { mutateCache, useApi } from "@/lib/use-api";
import { cn, timeAgo } from "@/lib/utils";

const KEY = "notifications";
const POLL_MS = 30_000;
type Inbox = { items: Notification[]; unread: number };

export function NotificationsBell() {
  const router = useRouter();
  const inbox = useApi<Inbox>(KEY, () => api.notifications.list({ limit: 30 }).then((r) => ({ items: r.data, unread: r.meta?.unread ?? 0 })));
  const { reload } = inbox;

  useEffect(() => {
    // Poll only while the tab is visible; catch up as soon as it is shown again.
    const tick = () => document.visibilityState === "visible" && reload();
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload]);

  const markRead = (ids: string[] | "all") => {
    const now = new Date().toISOString();
    mutateCache<Inbox>(KEY, (prev) =>
      prev && {
        items: prev.items.map((n) => (ids === "all" || ids.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n)),
        unread: ids === "all" ? 0 : Math.max(0, prev.unread - prev.items.filter((n) => !n.readAt && ids.includes(n.id)).length),
      },
    );
    api.notifications
      .markRead(ids === "all" ? { all: true } : { ids })
      .catch(() => {})
      .finally(() => reload());
  };

  const unread = inbox.data?.unread ?? 0;
  const items = inbox.data?.items ?? [];

  return (
    <Popover
      className="w-80 p-0"
      trigger={({ toggle }) => (
        <button
          onClick={toggle}
          className="relative rounded-md p-1.5 text-fg-muted hover:bg-hover hover:text-fg"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell className="size-4" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-none font-semibold text-accent-fg">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div className="flex max-h-[min(28rem,70vh)] flex-col">
          <div className="flex items-center justify-between border-b border-border px-2 py-1">
            <MenuLabel>Notifications</MenuLabel>
            {unread > 0 && (
              <button onClick={() => markRead("all")} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-fg-muted hover:bg-hover hover:text-fg">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="scrollbar-thin flex-1 overflow-y-auto p-1">
            {!inbox.data ? (
              <div className="flex justify-center py-6">{inbox.error ? <span className="text-[13px] text-fg-muted">Could not load notifications</span> : <Spinner />}</div>
            ) : !items.length ? (
              <div className="px-3 py-8 text-center text-[13px] text-fg-muted">You&apos;re all caught up.</div>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    if (!n.readAt) markRead([n.id]);
                    if (n.recordId && n.objectKey) {
                      close();
                      router.push(`/o/${n.objectKey}/${n.recordId}`);
                    }
                  }}
                  className="flex w-full gap-2.5 rounded-md px-2 py-2 text-left hover:bg-hover"
                >
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-accent")} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-[13px]", n.readAt ? "text-fg-muted" : "font-medium text-fg")}>{n.title}</span>
                    {n.body && <span className="block truncate text-[12px] text-fg-muted">{n.body}</span>}
                    <span className="block text-[11px] text-fg-subtle">{timeAgo(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </Popover>
  );
}
