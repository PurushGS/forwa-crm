/**
 * F6 lead routing: new records created without an owner are round-robined across the object's
 * routing team (see assignOwners). Runs for every source the rule lists; agents (no
 * records.reassign) always own what they create, so their writes are never routed.
 */
import { can } from "../../auth/policy";
import type { Tx } from "../../db/client";
import { notify, type NewNotification } from "../notifications/service";
import { registerRecordHook } from "../records/hooks";
import { assignOwners, routingSource, type Assignment } from "./service";

type Routed = { assignment: Assignment; byIndex: Map<number, string> };

/** beforeCreate → afterWrite hand-off, keyed by the write transaction. */
const routedIn = new WeakMap<Tx, Routed>();

registerRecordHook({
  name: "routing.round_robin",
  order: 50,
  async beforeCreate(ctx, rows) {
    if (!can(ctx.actor, "records.reassign")) return;
    const source = routingSource(ctx.source);
    if (!source) return;
    const pending = rows.filter((r) => r.requestedOwnerId === undefined);
    if (!pending.length) return;
    const assignment = await assignOwners(ctx.tx, ctx.obj.id, source, pending.length);
    if (!assignment) return;
    const byIndex = new Map<number, string>();
    pending.forEach((row, i) => {
      row.ownerId = assignment.ownerIds[i];
      byIndex.set(row.index, row.ownerId);
    });
    routedIn.set(ctx.tx, { assignment, byIndex });
  },
  async afterWrite(ctx, { created }) {
    const routed = routedIn.get(ctx.tx);
    if (!routed) return;
    routedIn.delete(ctx.tx);
    const rows = created.filter((r) => r.index !== undefined && r.ownerId && routed.byIndex.get(r.index) === r.ownerId);
    if (!rows.length) return;

    const perUser = new Map<string, typeof rows>();
    for (const r of rows) perUser.set(r.ownerId!, [...(perUser.get(r.ownerId!) ?? []), r]);
    const { obj } = ctx;
    // One notification per assignee per batch, so a 1,000-row import doesn't flood the bell.
    const items: NewNotification[] = [...perUser].map(([userId, mine]) =>
      mine.length === 1
        ? { userId, type: "record.assigned", title: `New ${obj.label.toLowerCase()} assigned to you`, body: String(mine[0].data[obj.primaryField] ?? ""), recordId: mine[0].id }
        : { userId, type: "record.assigned", title: `${mine.length} new ${obj.pluralLabel.toLowerCase()} assigned to you`, body: `Routed from ${ctx.source}` },
    );
    await notify(ctx.tx, ctx.actor.workspaceId, items);
    const { teamId, fallback } = routed.assignment;
    return { activities: rows.map((r) => ({ recordId: r.id, type: "assigned" as const, payload: { reason: "routing", to: r.ownerId, teamId, fallback } })) };
  },
});
