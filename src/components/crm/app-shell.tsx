"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Spinner, Toaster } from "@/components/ui";
import { api } from "@/lib/api-client";
import { useApi } from "@/lib/use-api";
import { AppProvider } from "./app-context";
import { Sidebar } from "./sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  const me = useApi("me", () => api.me().then((r) => r.data));
  const pathname = usePathname();
  // The mobile drawer is tied to the path it was opened on, so navigating closes it.
  const [navOpenAt, setNavOpenAt] = useState<string | null>(null);
  const mobileNav = navOpenAt === pathname;
  const setMobileNav = (open: boolean) => setNavOpenAt(open ? pathname : null);

  if (!me.data) {
    return (
      <div className="flex h-full items-center justify-center">
        {me.error ? <div className="text-[13px] text-fg-muted">Could not load your workspace: {me.error.message}</div> : <Spinner />}
      </div>
    );
  }

  return (
    <AppProvider me={me.data}>
      <div className="flex h-full overflow-hidden">
        <div className="hidden md:block">
          <Sidebar />
        </div>
        {mobileNav && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/30" onClick={() => setMobileNav(false)} />
            <div className="animate-slide-in absolute inset-y-0 left-0">
              <Sidebar />
            </div>
          </div>
        )}
        <button
          onClick={() => setMobileNav(true)}
          className="fixed top-3.5 left-3 z-30 rounded-md p-1.5 text-fg-muted hover:bg-hover md:hidden"
          aria-label="Open navigation"
        >
          <Menu className="size-4" />
        </button>
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface">{children}</main>
      </div>
      <Toaster />
    </AppProvider>
  );
}
