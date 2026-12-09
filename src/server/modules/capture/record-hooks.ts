/**
 * F12 attribution + F13 re-enquiry, as lead record hooks.
 *
 * Attribution: first_* is filled from last_* (or the legacy utm_source/utm_campaign) while empty and is
 * never changed afterwards, whatever the client sends. The only exception is a manager or admin editing
 * the record directly (PATCH, not an upsert). last_touch_source is stamped on creates and re-enquiries.
 *
 * Re-enquiry: an upsert from a capture source (webhook, import, REST PUT / bulk upsert, MCP upsert;
 * never seed, never a PATCH) that matches an existing lead bumps enquiry_count and last_enquiry_at in
 * beforeUpdate, so it lands in the same UPDATE. afterWrite then logs a `re_enquiry` activity, emits
 * `record.re_enquired`, and sends one in-app notification per owner per batch (aggregated for imports).
 */
import type { Tx } from "../../db/client";
import { can } from "../../auth/policy";
import type { NewActivity } from "../activities/log";
import type { DomainEvent } from "../events/outbox";
import { notify, type NewNotification } from "../notifications/service";
import type { HookContext, UpdateRow, WrittenRecord } from "../records/hooks";
import { registerRecordHook } from "../records/hooks";
import type { RecordData } from "../records/values";
import { ATTRIBUTES, first, last, LEGACY, normalizeAttributionInput, touchSource, UTM_PARTS } from "./attribution";

export const ENQUIRY_COUNT = "enquiry_count";
export const LAST_ENQUIRY_AT = "last_enquiry_at";

/** Sources whose upserts are a person enquiring again. Seed data is not. */
const isReEnquiry = (ctx: Pick<HookContext, "upsert" | "source">) => ctx.upsert && ctx.source !== "seed";

const has = (ctx: Pick<HookContext, "obj">, key: string) => ctx.obj.fields.some((f) => f.key === key);
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? v : 1);

/** UTM values carried by this enquiry, keyed utm_source, landing_page... */
type Touch = Record<string, unknown>;
// Handed from beforeUpdate to afterWrite of the same write (same transaction object).
const touches = new WeakMap<Tx, Map<string, Touch>>();

export function ordinal(n: number): string {
  const t = n % 100;
  return t >= 11 && t <= 13 ? `${n}th` : `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** Fill empty first_* from what was known before this write (`prior`), else from this write's last_*. */
function fillFirst(ctx: HookContext, data: RecordData, prior: (a: (typeof ATTRIBUTES)[number]) => unknown) {
  for (const a of ATTRIBUTES) {
    if (!has(ctx, first(a)) || data[first(a)] != null) continue;
    const v = prior(a) ?? data[last(a)];
    if (v != null) data[first(a)] = v;
  }
}

registerRecordHook({
  name: "capture.attribution",
  objects: ["lead"],
  order: 30,
  mapInput: normalizeAttributionInput,

  beforeCreate(ctx, rows) {
    const now = new Date().toISOString();
    const via = touchSource(ctx.source, ctx.actor.label);
    for (const r of rows) {
      if (has(ctx, last("touch_source")) && r.data[last("touch_source")] == null) r.data[last("touch_source")] = via;
      // A client may set first_* on create (e.g. migrating history); last_* then starts from it.
      for (const a of ATTRIBUTES) if (has(ctx, last(a)) && r.data[last(a)] == null && r.data[first(a)] != null) r.data[last(a)] = r.data[first(a)];
      fillFirst(ctx, r.data, () => undefined);
      if (has(ctx, ENQUIRY_COUNT)) r.data[ENQUIRY_COUNT] = 1;
      if (has(ctx, LAST_ENQUIRY_AT)) r.data[LAST_ENQUIRY_AT] = now;
    }
  },

  beforeUpdate(ctx, rows) {
    const reEnquiry = isReEnquiry(ctx);
    const managerEdit = !ctx.upsert && can(ctx.actor, "records.reassign");
    const now = new Date().toISOString();
    const via = touchSource(ctx.source, ctx.actor.label);
    const batch = reEnquiry ? new Map<string, Touch>() : null;
    for (const r of rows) {
      const cur = r.current.data;
      for (const a of ATTRIBUTES) {
        const f = first(a);
        if (!has(ctx, f)) continue;
        if (managerEdit && f in r.patch) continue; // explicit manager correction, even a clear
        if (cur[f] != null) r.data[f] = cur[f];
      }
      if (reEnquiry && has(ctx, last("touch_source")) && r.patch[last("touch_source")] == null) r.data[last("touch_source")] = via;
      fillFirst(ctx, r.data, (a) => cur[last(a)] ?? (LEGACY[a] ? cur[LEGACY[a]!] : undefined));

      // Read-only counters: only a re-enquiry moves them.
      if (has(ctx, ENQUIRY_COUNT)) r.data[ENQUIRY_COUNT] = reEnquiry ? count(cur[ENQUIRY_COUNT]) + 1 : (cur[ENQUIRY_COUNT] ?? null);
      if (has(ctx, LAST_ENQUIRY_AT)) r.data[LAST_ENQUIRY_AT] = reEnquiry ? now : (cur[LAST_ENQUIRY_AT] ?? null);
      if (batch) batch.set(r.id, touchOf(r));
    }
    if (batch) touches.set(ctx.tx, new Map([...(touches.get(ctx.tx) ?? []), ...batch]));
  },

  async afterWrite(ctx, { updated }) {
    const batch = touches.get(ctx.tx);
    touches.delete(ctx.tx);
    if (!isReEnquiry(ctx) || !batch || !has(ctx, ENQUIRY_COUNT)) return;
    const again = updated.filter((u) => batch.has(u.id) && count(u.data[ENQUIRY_COUNT]) > count(u.before?.data[ENQUIRY_COUNT]));
    if (!again.length) return;

    const fallbackVia = touchSource(ctx.source, ctx.actor.label);
    const activities: NewActivity[] = [];
    const events: DomainEvent[] = [];
    const byOwner = new Map<string, { record: WrittenRecord; via: string; n: number }[]>();
    for (const u of again) {
      const utm = batch.get(u.id)!;
      const via = String(utm.utm_source ?? fallbackVia);
      const n = count(u.data[ENQUIRY_COUNT]);
      const payload = { source: ctx.source, via, enquiryCount: n, utm };
      activities.push({ recordId: u.id, type: "re_enquiry", payload });
      events.push({ type: "record.re_enquired", objectKey: ctx.obj.key, data: { recordId: u.id, ...payload, record: { id: u.id, objectKey: ctx.obj.key, data: u.data, ownerId: u.ownerId } } });
      if (u.ownerId) byOwner.set(u.ownerId, [...(byOwner.get(u.ownerId) ?? []), { record: u, via, n }]);
    }

    const name = (r: WrittenRecord) => String(r.data[ctx.obj.primaryField] ?? `A ${ctx.obj.label.toLowerCase()}`);
    const items: NewNotification[] = [...byOwner].map(([userId, list]) => {
      if (list.length === 1) {
        const [{ record, via, n }] = list;
        return { userId, type: "record.re_enquiry", title: `${name(record)} enquired again via ${via} (${ordinal(n)} time)`, recordId: record.id };
      }
      const vias = [...new Set(list.map((l) => l.via))];
      const shown = list.slice(0, 5).map((l) => `${name(l.record)} (${ordinal(l.n)})`);
      const more = list.length - shown.length;
      return {
        userId,
        type: "record.re_enquiry",
        title: `${list.length} ${ctx.obj.pluralLabel.toLowerCase()} enquired again via ${vias.length === 1 ? vias[0] : `${vias.length} sources`}`,
        body: `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
      };
    });
    await notify(ctx.tx, ctx.actor.workspaceId, items);
    return { activities, events };
  },
});

/** The attribution values this enquiry brought (after alias mapping), for the activity and event. */
function touchOf(r: UpdateRow): Touch {
  const out: Touch = {};
  for (const p of UTM_PARTS) if (r.patch[last(`utm_${p}`)] != null) out[`utm_${p}`] = r.patch[last(`utm_${p}`)];
  if (r.patch[last("landing_page")] != null) out.landing_page = r.patch[last("landing_page")];
  return out;
}
