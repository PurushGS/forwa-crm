import { Suspense } from "react";
import { SettingsPage } from "@/components/crm/settings/settings-page";

// App pages render from client-side data behind the session-aware shell; see (app)/layout.tsx.
export const instant = false;

export default function Settings() {
  return (
    <Suspense>
      <SettingsPage />
    </Suspense>
  );
}
