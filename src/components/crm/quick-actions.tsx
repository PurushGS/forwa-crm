import { Mail, MessageCircle, MessageCircleOff, Phone } from "lucide-react";
import { cn, formatPhone, phoneDigits } from "@/lib/utils";

/** Inline call / WhatsApp / email chips, shown in tables and record headers. `dnd` blocks WhatsApp and flags calls. */
export function QuickActions({
  phone,
  email,
  size = "sm",
  dnd,
  onAction,
}: {
  phone?: unknown;
  email?: unknown;
  size?: "sm" | "md";
  dnd?: boolean;
  onAction?: (kind: "call" | "whatsapp" | "email") => void;
}) {
  const p = typeof phone === "string" && phone ? phone : null;
  const e = typeof email === "string" && email ? email : null;
  if (!p && !e) return null;
  const cls = cn(
    "inline-flex items-center justify-center rounded-md border border-border bg-surface text-fg-muted transition-colors",
    size === "sm" ? "size-6" : "size-8",
  );
  const icon = size === "sm" ? "size-3" : "size-3.5";
  return (
    <span className="inline-flex items-center gap-1" onClick={(ev) => ev.stopPropagation()}>
      {p && (
        <a
          href={`tel:${p}`}
          title={dnd ? `On DND: call ${formatPhone(p)} only for service or transactional reasons` : `Call ${formatPhone(p)}`}
          className={cn(cls, dnd ? "border-warning/50 bg-warning-soft text-warning" : "hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-sky-900/40")}
          onClick={() => onAction?.("call")}
        >
          <Phone className={icon} />
        </a>
      )}
      {p && dnd && (
        <span title="On DND: WhatsApp is blocked" aria-disabled className={cn(cls, "cursor-not-allowed opacity-50")}>
          <MessageCircleOff className={icon} />
        </span>
      )}
      {p && !dnd && (
        <a
          href={`https://wa.me/${phoneDigits(p)}`}
          target="_blank"
          rel="noreferrer"
          title="WhatsApp"
          className={cn(cls, "hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-900/40")}
          onClick={() => onAction?.("whatsapp")}
        >
          <MessageCircle className={icon} />
        </a>
      )}
      {e && (
        <a href={`mailto:${e}`} title={`Email ${e}`} className={cn(cls, "hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:hover:bg-orange-900/40")} onClick={() => onAction?.("email")}>
          <Mail className={icon} />
        </a>
      )}
    </span>
  );
}

/** First field value of a given type, used to find phone/email on any object. */
export const firstOfType = (data: Record<string, unknown>, fields: { key: string; type: string }[], type: string) => {
  for (const f of fields) if (f.type === type && data[f.key]) return data[f.key];
  return undefined;
};
