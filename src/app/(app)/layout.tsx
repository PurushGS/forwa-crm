import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/crm/app-shell";

// The shell is client-rendered from /api/v1/me and renders pages only once the session is known, so it
// streams in behind Suspense and each page opts out of instant-navigation prerender validation.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="h-full bg-bg" />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
