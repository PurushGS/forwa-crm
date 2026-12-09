"use client";

import { BookOpen, Bot, ExternalLink, Terminal } from "lucide-react";
import { CodeBlock, CopyField } from "@/components/ui";
import { useApp } from "../app-context";

function Section({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-0.5 text-fg-muted">{icon}</span>
        <div>
          <div className="text-[13px] font-semibold">{title}</div>
          <div className="text-[12.5px] text-fg-muted">{body}</div>
        </div>
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function DeveloperSettings() {
  const { objects } = useApp();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const mcpUrl = `${origin}/api/mcp`;
  const obj = objects[0]?.key ?? "lead";

  const claudeCode = `claude mcp add --transport http forwa-crm ${mcpUrl} \\\n  --header "Authorization: Bearer <YOUR_AI_AGENT_KEY>"`;
  const desktop = JSON.stringify(
    {
      mcpServers: {
        "forwa-crm": {
          command: "npx",
          args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:Bearer ${CRM_API_KEY}"],
          env: { CRM_API_KEY: "<YOUR_AI_AGENT_KEY>" },
        },
      },
    },
    null,
    2,
  );
  const curl = `curl '${origin}/api/v1/objects/${obj}/records?pageSize=5' \\\n  -H 'Authorization: Bearer <YOUR_API_KEY>'\n\n# create or update by unique fields (email / phone)\ncurl -X PUT '${origin}/api/v1/objects/${obj}/records' \\\n  -H 'Authorization: Bearer <YOUR_API_KEY>' -H 'content-type: application/json' \\\n  -d '{"data":{"name":"Jane Doe","email":"jane@example.com"}}'`;


  return (
    <div className="space-y-5">
      <Section icon={<BookOpen className="size-4" />} title="REST API" body="Everything in the UI is available over the API. The OpenAPI spec is generated from your live objects and fields.">
        <div className="flex flex-wrap items-center gap-2">
          <CopyField value={`${origin}/api/v1`} className="flex-1" />
          <a href="/api/v1/openapi.json" target="_blank" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-hover">
            OpenAPI spec <ExternalLink className="size-3.5" />
          </a>
        </div>
        <CodeBlock code={curl} />
      </Section>
      <Section
        icon={<Bot className="size-4" />}
        title="MCP server"
        body="Let Claude or any MCP client search, create and update records with an API key's permissions."
      >
        <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[12.5px] text-violet-900 dark:border-violet-800 dark:bg-violet-900/30 dark:text-violet-200">
          Create an <b>AI agent</b> key in the API keys tab for each agent. Its changes show on the timeline as <b>“AI · key name”</b>, every tool result
          names it in <code className="font-mono">performedBy</code>, and it may write 1,000 records an hour by default (a 429 tells the agent when it hits the
          limit). Change the budget per key if your agent needs more.
        </div>
        <CopyField value={mcpUrl} />
        <div className="pt-1 text-[12px] font-medium text-fg-muted">Claude Code</div>
        <CodeBlock code={claudeCode} />
        <div className="pt-1 text-[12px] font-medium text-fg-muted">Claude Desktop · claude_desktop_config.json</div>
        <CodeBlock code={desktop} />
      </Section>
      <Section icon={<Terminal className="size-4" />} title="Webhooks" body="Inbound URLs and outbound subscriptions are managed in the Webhooks tab.">
        <span />
      </Section>
    </div>
  );
}
