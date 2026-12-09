export { clsx as cn } from "clsx";

export function formatDate(value: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, opts);
}

export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function timeAgo(value: string | Date) {
  const d = typeof value === "string" ? new Date(value) : value;
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.round(h / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(d);
}

export function initials(name: string | null | undefined) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

export function formatNumber(n: number) {
  return new Intl.NumberFormat().format(n);
}

/** List totals above the server's exact-count limit are estimates: "10,000+" or "~3.0M". */
export function formatTotal(total: number, isEstimate?: boolean) {
  if (!isEstimate) return formatNumber(total);
  if (total >= 1_000_000) return `~${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 100_000) return `~${Math.round(total / 1000)}K`;
  return "10,000+";
}

/** Human formatting for E.164 numbers: +91 98765 43210, +1 415 555 0100, other countries unchanged. */
export function formatPhone(phone: string) {
  const m = phone.match(/^\+(\d+)$/);
  if (!m) return phone;
  const d = m[1];
  if (d.startsWith("91") && d.length === 12) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  if (d.startsWith("1") && d.length === 11) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (d.startsWith("44") && d.length === 12) return `+44 ${d.slice(2, 6)} ${d.slice(6)}`;
  if (d.startsWith("971") && d.length === 12) return `+971 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  if (d.startsWith("65") && d.length === 10) return `+65 ${d.slice(2, 6)} ${d.slice(6)}`;
  return phone;
}

/** Digits-only phone for wa.me / tel: links. */
export const phoneDigits = (phone: string) => phone.replace(/[^\d+]/g, "").replace(/^\+/, "");

export function errorMessage(err: unknown) {
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}
