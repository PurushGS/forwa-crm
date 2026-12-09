/**
 * F12 source & UTM attribution: field keys and the input normalizer.
 *
 * Every lead carries a first-touch and a last-touch copy of each attribute:
 *   first_utm_source … first_utm_term, first_landing_page, first_touch_source   (set once, never overwritten)
 *   last_utm_source  … last_utm_term,  last_landing_page,  last_touch_source    (updated on every touch)
 *
 * Input aliases accepted on every write path (REST, MCP, webhooks, imports), mapped by
 * normalizeAttributionInput before validation:
 *   utm_<part> | utm<Part> | utm: { <part> }        -> last_utm_<part>   (part = source, medium, campaign, content, term)
 *   landing_page | landingPage | utm: { landing_page } -> last_landing_page
 * The legacy `utm_source` / `utm_campaign` fields keep working and keep mirroring the latest value.
 * An explicit `last_*` in the same payload wins over an alias. The record hooks then copy last_* into
 * first_* while first_* is empty (see record-hooks.ts).
 */
import type { ObjectDef } from "../metadata/service";
import type { RecordData } from "../records/values";

export const UTM_PARTS = ["source", "medium", "campaign", "content", "term"] as const;

/** Attribute suffixes that exist as first_<s> and last_<s>. */
export const ATTRIBUTES = [...UTM_PARTS.map((p) => `utm_${p}` as const), "landing_page", "touch_source"] as const;
export type Attribute = (typeof ATTRIBUTES)[number];

export const first = (a: Attribute) => `first_${a}`;
export const last = (a: Attribute) => `last_${a}`;

/** Pre-F12 fields whose values stand in for a missing first touch on older leads. */
export const LEGACY: Partial<Record<Attribute, string>> = { utm_source: "utm_source", utm_campaign: "utm_campaign" };

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/**
 * Map UTM / landing-page aliases in raw input onto last_* fields. Pure and idempotent. Alias keys that
 * are not fields on the object are consumed; keys that are fields (utm_source) are kept.
 */
export function normalizeAttributionInput(obj: ObjectDef, input: RecordData): RecordData {
  const isField = (k: string) => obj.fields.some((f) => f.key === k);
  const nested = isObject(input.utm) && !isField("utm") ? input.utm : {};
  const aliasesOf = (a: Attribute): { keys: string[]; nested: string[] } =>
    a === "landing_page" ? { keys: ["landing_page", "landingPage"], nested: ["landing_page", "landingPage"] } : { keys: [a, camel(a)], nested: [a.slice(4)] };

  let out: RecordData | null = null;
  const edit = () => (out ??= { ...input });
  for (const a of ATTRIBUTES) {
    if (a === "touch_source" || !isField(last(a))) continue;
    const aliases = aliasesOf(a);
    const value = [...aliases.keys.map((k) => input[k]), ...aliases.nested.map((k) => nested[k])].find((v) => !isBlank(v));
    for (const k of aliases.keys) if (k in input && !isField(k)) delete edit()[k];
    if (value === undefined) continue;
    if (isBlank(input[last(a)])) edit()[last(a)] = value;
    // The legacy field mirrors the latest value whichever spelling it arrived in.
    const legacy = LEGACY[a];
    if (legacy && isField(legacy) && isBlank(input[legacy])) edit()[legacy] = value;
  }
  if ("utm" in input && !isField("utm") && isObject(input.utm)) delete edit().utm;
  return out ?? input;
}

const SOURCE_LABELS: Record<string, string> = { session: "app", api_key: "api", mcp: "mcp", webhook: "webhook", "import:csv": "csv import", "import:sheet": "sheet import" };

/** Human label for where a touch came from: the webhook's name, "csv import", "api"... */
export function touchSource(source: string, actorLabel: string): string {
  if (source === "webhook" && actorLabel.startsWith("Webhook: ")) return actorLabel.slice("Webhook: ".length);
  return SOURCE_LABELS[source] ?? source;
}
