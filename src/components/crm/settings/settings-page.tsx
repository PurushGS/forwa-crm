"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Code2, KeyRound, ListTree, Settings, ShieldCheck, Webhook } from "lucide-react";
import { EmptyState, PageHeader, Tabs } from "@/components/ui";
import { useApp } from "../app-context";
import { ApiKeysSettings } from "./api-keys-settings";
import { AuditSettings } from "./audit-settings";
import { DeveloperSettings } from "./developer-settings";
import { FieldsSettings } from "./fields-settings";
import { WebhooksSettings } from "./webhooks-settings";

type Tab = "fields" | "api-keys" | "webhooks" | "developer" | "audit";

export function SettingsPage() {
  const { can } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const integrations = can("integrations.manage");
  // Audit is admin-only (users.manage) on the server.
  const audit = can("users.manage");
  const tabs: { value: Tab; label: string; icon: React.ReactNode }[] = [
    { value: "fields", label: "Fields", icon: <ListTree className="size-3.5" /> },
    ...(integrations
      ? ([
          { value: "api-keys", label: "API keys", icon: <KeyRound className="size-3.5" /> },
          { value: "webhooks", label: "Webhooks", icon: <Webhook className="size-3.5" /> },
          { value: "developer", label: "Developer", icon: <Code2 className="size-3.5" /> },
        ] as const)
      : []),
    ...(audit ? ([{ value: "audit", label: "Audit", icon: <ShieldCheck className="size-3.5" /> }] as const) : []),
  ];
  const requested = params.get("tab") as Tab | null;
  const tab = tabs.some((t) => t.value === requested) ? (requested as Tab) : "fields";

  return (
    <>
      <PageHeader title="Settings" icon={<Settings className="size-4 text-fg-muted" />} />
      <div className="border-b border-border bg-surface px-5">
        <Tabs value={tab} onChange={(t) => router.replace(`/settings?tab=${t}`, { scroll: false })} items={tabs} className="border-0" />
      </div>
      <div className="scrollbar-thin flex-1 overflow-y-auto bg-bg">
        <div className="mx-auto max-w-4xl px-5 py-6">
          {tab === "fields" && <FieldsSettings />}
          {tab === "api-keys" && integrations && <ApiKeysSettings />}
          {tab === "webhooks" && integrations && <WebhooksSettings />}
          {tab === "developer" && integrations && <DeveloperSettings />}
          {tab === "audit" && audit && <AuditSettings />}
          {!integrations && tab !== "fields" && tab !== "audit" && <EmptyState title="Admins only" />}
        </div>
      </div>
    </>
  );
}
