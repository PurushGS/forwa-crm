/**
 * Dev seed: wipes and recreates the "forwa" workspace with users, the B2C schema and ~2,000 leads.
 *   pnpm db:seed
 */
import { loadEnv } from "./env";

loadEnv();

const FIRST = ["Aarav", "Vivaan", "Aditya", "Ananya", "Diya", "Ishaan", "Kavya", "Rohan", "Saanvi", "Arjun", "Meera", "Karthik", "Priya", "Rahul", "Sneha", "Vikram", "Neha", "Siddharth", "Pooja", "Aditi", "Nikhil", "Riya", "Manish", "Tanvi", "Harsh", "Divya", "Yash", "Shreya", "Kunal", "Ishita"];
const LAST = ["Sharma", "Verma", "Iyer", "Reddy", "Nair", "Gupta", "Mehta", "Singh", "Patel", "Rao", "Kulkarni", "Joshi", "Das", "Menon", "Chopra", "Bose", "Pillai", "Kapoor", "Agarwal", "Mishra"];
const CITIES: [string, string][] = [["Bengaluru", "India"], ["Mumbai", "India"], ["Delhi", "India"], ["Hyderabad", "India"], ["Pune", "India"], ["Chennai", "India"], ["Kolkata", "India"], ["Dubai", "UAE"], ["Singapore", "Singapore"], ["Toronto", "Canada"]];
const DOMAINS = ["gmail.com", "outlook.com", "yahoo.com", "proton.me", "company.in"];
const STAGES = ["new", "new", "new", "contacted", "contacted", "qualified", "follow_up", "call_back", "non_contact", "won", "lost"];
const SOURCES = ["website", "referral", "facebook_ads", "google_ads", "instagram", "webinar", "partner"];
const PROGRAMS = ["data_science", "product_management", "digital_marketing", "ai_for_business", "full_stack_development"];
const PRIORITIES = ["hot", "warm", "cold"];
const NOTES = [
  "Interested in weekend batch, asked about EMI options.",
  "Wants a call after 7pm. Working professional, 6 yrs experience.",
  "Compared us with two other programs; price-sensitive.",
  "Attended the webinar, asked about placement support.",
  "Requested brochure on WhatsApp.",
];

/** Deterministic PRNG so every seed produces the same dataset. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

async function main() {
  const { provisionWorkspace } = await import("../src/server/modules/workspaces/provision");
  const { bulkWrite } = await import("../src/server/modules/records/bulk");
  const { createRecord, listRecords } = await import("../src/server/modules/records/service");
  const { addActivity } = await import("../src/server/modules/activities/service");
  const { createTask } = await import("../src/server/modules/tasks/service");
  const { createView } = await import("../src/server/modules/views/service");
  const { createInbound } = await import("../src/server/modules/webhooks/inbound");
  const { db, pg } = await import("../src/server/db/client");
  const { sql } = await import("drizzle-orm");

  const rand = rng(42);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const t0 = Date.now();

  const { workspace, users } = await provisionWorkspace({
    name: "Forwa",
    slug: "forwa",
    users: [
      { name: "Asha Admin", email: "admin@forwa.dev", role: "admin", password: "password123" },
      { name: "Manoj Manager", email: "manager@forwa.dev", role: "manager", password: "password123" },
      { name: "Ravi Agent", email: "agent1@forwa.dev", role: "agent", password: "password123" },
      { name: "Sana Agent", email: "agent2@forwa.dev", role: "agent", password: "password123" },
      { name: "Maya Marketing", email: "marketing@forwa.dev", role: "marketing", password: "password123" },
      { name: "Tara Team Lead", email: "lead@forwa.dev", role: "team_lead", password: "password123" },
    ],
  });
  const byEmail = (e: string) => users.find((u) => u.email === e)!;
  const admin = byEmail("admin@forwa.dev");
  const actorFor = (u: (typeof users)[number]) => ({ workspaceId: workspace.id, userId: u.id, role: u.role, label: u.name, via: "session" as const });
  const adminActor = actorFor(admin);
  // F1: Tara leads "North" (Ravi + Tara), so her team scope covers Ravi's leads but not Sana's.
  const { createTeam } = await import("../src/server/modules/teams/service");
  await createTeam(adminActor, { name: "North", leadUserId: byEmail("lead@forwa.dev").id, memberIds: [byEmail("lead@forwa.dev").id, byEmail("agent1@forwa.dev").id] });
  const owners = [byEmail("agent1@forwa.dev").id, byEmail("agent2@forwa.dev").id, byEmail("manager@forwa.dev").id, null];

  const leads = Array.from({ length: 2000 }, (_, i) => {
    const first = pick(FIRST);
    const last = pick(LAST);
    const [city, country] = pick(CITIES);
    const stage = pick(STAGES);
    const follow = new Date(Date.now() + Math.floor(rand() * 20 - 5) * 86400000).toISOString().slice(0, 10);
    return {
      ownerId: pick(owners),
      data: {
        name: `${first} ${last}`,
        email: `${first}.${last}${i}@${pick(DOMAINS)}`.toLowerCase(),
        phone: `+91${String(7000000000 + Math.floor(rand() * 2999999999))}`,
        stage,
        source: pick(SOURCES),
        program: pick(PROGRAMS),
        priority: pick(PRIORITIES),
        city,
        country,
        follow_up_date: ["follow_up", "call_back"].includes(stage) ? follow : null,
        deal_value: stage === "won" ? 45000 + Math.floor(rand() * 8) * 10000 : null,
        utm_source: pick(["google", "facebook", "instagram", "newsletter", null]),
        utm_campaign: pick(["diwali_2026", "q4_brand", "webinar_nov", null]),
      },
    };
  });
  let created = 0;
  for (let i = 0; i < leads.length; i += 1000) created += (await bulkWrite(adminActor, "lead", leads.slice(i, i + 1000), { mode: "upsert", source: "seed", createdActivity: "imported" })).created;

  // Spread created_at over the last 60 days so lists and charts look real.
  await db.execute(sql`update records set created_at = now() - (random() * interval '60 days'), updated_at = now() - (random() * interval '5 days') where workspace_id = ${workspace.id}`);
  await db.execute(sql`update activities a set created_at = r.created_at from records r where a.record_id = r.id and r.workspace_id = ${workspace.id}`);

  const recent = (await listRecords(adminActor, "lead", { pageSize: 40 })).records;
  for (const [i, lead] of recent.entries()) {
    await addActivity(adminActor, "lead", lead.id, { type: i % 3 === 0 ? "call" : "note", body: pick(NOTES), payload: i % 3 === 0 ? { duration: 60 + Math.floor(rand() * 600), disposition: pick(["connected", "busy", "no_answer"]) } : {} });
    if (i % 4 === 0) await createTask(adminActor, { title: `Follow up with ${lead.data.name}`, recordId: lead.id, assigneeId: lead.ownerId ?? admin.id, dueAt: new Date(Date.now() + (i - 10) * 3600_000 * 6) });
  }

  for (const [i, lead] of recent.slice(0, 15).entries()) {
    await createRecord(adminActor, "opportunity", { data: { name: `${lead.data.name} — ${pick(["Data Science", "Product Management", "AI for Business"])}`, lead: lead.id, stage: pick(["discovery", "proposal", "negotiation", "won", "lost"]), amount: 60000 + i * 5000, close_date: new Date(Date.now() + i * 86400000 * 3).toISOString().slice(0, 10) }, ownerId: lead.ownerId });
    await createRecord(adminActor, "payment", { data: { name: `PAY-${1000 + i}`, reference_id: `pay_${(1000 + i).toString(36)}${i}`, lead: lead.id, amount: 15000 + i * 1000, status: pick(["pending", "paid", "paid", "failed"]), method: pick(["upi", "card", "net_banking", "emi"]), paid_at: new Date().toISOString() } });
  }
  for (const [i, p] of PROGRAMS.entries()) {
    await createRecord(adminActor, "cohort", { data: { name: `${p.replace(/_/g, " ")} — Jan 2027`, program: p, start_date: `2027-01-${String(10 + i).padStart(2, "0")}`, seats: 60, status: "upcoming" } });
  }

  await createView(adminActor, "lead", { name: "Hot leads", filters: [{ field: "priority", op: "eq", value: "hot" }], sort: { field: "createdAt", dir: "desc" } });
  await createView(adminActor, "lead", { name: "Follow-ups due", filters: [{ field: "stage", op: "in", value: ["follow_up", "call_back"] }], sort: { field: "follow_up_date", dir: "asc" } });
  const hook = await createInbound(adminActor, { name: "Website lead form", objectKey: "lead", mapping: {}, defaults: { source: "website", stage: "new" } });

  console.log(`seeded workspace ${workspace.slug}: ${users.length} users, ${created} leads in ${Date.now() - t0}ms`);
  console.log(`inbound webhook: ${hook.url}`);
  console.log("login: admin@forwa.dev / password123 (also manager@, agent1@, agent2@, marketing@, lead@)");
  await pg.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
