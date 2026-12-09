/**
 * Claude review pass: independent black-box repros for suspected bugs.
 *   pnpm exec tsx scripts/qa/claude-repros.ts            (server on :3200)
 * Each check prints PASS (behaves correctly) or BUG (repro confirmed) with evidence.
 */
const BASE = process.env.BASE_URL ?? "http://localhost:3200";
const run = Date.now().toString(36);
let xff = 0;

type Res = { status: number; body: any; headers: Headers; text: string };
async function call(method: string, path: string, opts: { cookie?: string; bearer?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  let body: string | undefined = opts.raw;
  if (opts.body !== undefined) {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(opts.body);
  }
  const r = await fetch(BASE + path, { method, headers, body, redirect: "manual" });
  const text = await r.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: r.status, body: parsed, headers: r.headers, text };
}

async function login(email: string): Promise<string> {
  // Unique X-Forwarded-For per login so we never collide with the e2e suite's login rate-limit bucket.
  const r = await fetch(BASE + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${run.length}.${++xff}` },
    body: JSON.stringify({ email, password: "password123" }),
  });
  const set = r.headers.get("set-cookie") ?? "";
  const m = set.match(/crm_session=([^;]+)/);
  if (!m) throw new Error(`login failed ${email} ${r.status}`);
  return `crm_session=${m[1]}`;
}

const results: { id: string; verdict: "BUG" | "PASS" | "INFO"; note: string }[] = [];
const report = (id: string, bug: boolean, note: string) => {
  results.push({ id, verdict: bug ? "BUG" : "PASS", note });
  console.log(`${bug ? "BUG " : "PASS"} ${id}: ${note}`);
};
const info = (id: string, note: string) => {
  results.push({ id, verdict: "INFO", note });
  console.log(`INFO ${id}: ${note}`);
};
const rnd10 = () => "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0");

async function main() {
  const admin = await login("admin@forwa.dev");
  const agent1 = await login("agent1@forwa.dev");
  const agent2 = await login("agent2@forwa.dev");
  const users = (await call("GET", "/api/v1/users", { cookie: admin })).body.data as { id: string; email: string }[];
  const uid = (e: string) => users.find((u) => u.email === e)!.id;

  // 1. Login rate limit keyed on client-supplied X-Forwarded-For.
  {
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      const r = await fetch(BASE + "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${i}` },
        body: JSON.stringify({ email: "admin@forwa.dev", password: `wrong-${i}` }),
      });
      statuses.push(r.status);
    }
    report("C1 login-limit-xff-bypass", !statuses.includes(429), `15 wrong-password attempts with rotating X-Forwarded-For -> statuses ${[...new Set(statuses)].join(",")} (no 429)`);
  }

  // 2. Phone formats: 091-XXXXXXXXXX (listed in ARCH-REVIEW H4 as must-collapse).
  {
    const n = rnd10();
    const a = await call("PUT", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: `QA phone ${run}`, phone: n } } });
    const formats = [`+91 ${n.slice(0, 5)} ${n.slice(5)}`, `91${n}`, `0${n}`, `0091 ${n}`, `091-${n}`, `+91 (0) ${n}`, `+91-${n.slice(0, 5)}-${n.slice(5)}`];
    const outcomes: string[] = [];
    for (const f of formats) {
      const r = await call("PUT", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { phone: f } } });
      outcomes.push(`${f} -> ${r.status}${r.body?.data?.id ? (r.body.data.id === a.body.data.id ? " same" : " NEW " + r.body.data.data.phone) : " " + r.body?.error?.message}`);
    }
    const bad = outcomes.filter((o) => !o.endsWith(" same"));
    report("C2 phone-dedupe-formats", bad.length > 0, `base ${n} stored ${a.body.data?.data?.phone}; non-matching: ${bad.join(" | ") || "none"}`);
    await call("DELETE", `/api/v1/objects/lead/records/${a.body.data.id}`, { cookie: admin });
  }

  // 3. Lead has a data field named `source`; filter/sort on it hits the system column instead.
  {
    const opts = (await call("GET", "/api/v1/objects", { cookie: admin })).body.data.find((o: any) => o.key === "lead").fields.find((f: any) => f.key === "source").config.options;
    const val = opts[0].value;
    const viaFilter = await call("GET", `/api/v1/objects/lead/records?pageSize=1&filters=${encodeURIComponent(JSON.stringify([{ field: "source", op: "eq", value: val }]))}`, { cookie: admin });
    const all = await call("GET", "/api/v1/objects/lead/records?pageSize=200", { cookie: admin });
    const sample = all.body.data.filter((r: any) => r.data.source === val).length;
    report("C3 lead-source-field-shadowed", viaFilter.body?.meta?.total === 0 && sample > 0, `filter source eq '${val}' -> total ${viaFilter.body?.meta?.total} (status ${viaFilter.status}), yet ${sample}/200 sampled leads have data.source='${val}'`);
  }

  // 4. Malformed system-field filter values -> 500.
  for (const [name, filt] of [
    ["createdAt garbage", { field: "createdAt", op: "gt", value: "not-a-date" }],
    ["ownerId not uuid", { field: "ownerId", op: "eq", value: "abc" }],
    ["in empty array", { field: "city", op: "in", value: [] }],
    ["number gt text", { field: "deal_value", op: "gt", value: "abc" }],
  ] as const) {
    const r = await call("GET", `/api/v1/objects/lead/records?filters=${encodeURIComponent(JSON.stringify([filt]))}`, { cookie: admin });
    report(`C4 filter-500 (${name})`, r.status >= 500, `-> ${r.status} ${JSON.stringify(r.body?.error ?? "").slice(0, 120)}`);
  }

  // 5. Idempotency-Key is scoped per workspace, not per actor: agent2 replays agent1's response.
  {
    const created = await call("POST", "/api/v1/objects/lead/records", { cookie: agent1, body: { data: { name: `QA a1 secret ${run}`, email: `a1-${run}@qa.dev` } } });
    const id = created.body.data.id;
    const key = `qa-shared-${run}`;
    const patch = { data: { city: "Pune" } };
    const p1 = await call("PATCH", `/api/v1/objects/lead/records/${id}`, { cookie: agent1, body: patch, headers: { "idempotency-key": key } });
    const p2 = await call("PATCH", `/api/v1/objects/lead/records/${id}`, { cookie: agent2, body: patch, headers: { "idempotency-key": key } });
    const direct = await call("GET", `/api/v1/objects/lead/records/${id}`, { cookie: agent2 });
    report(
      "C5 idempotency-cross-user-replay",
      p2.status === 200 && p2.body?.data?.data?.name?.includes("secret"),
      `agent1 PATCH -> ${p1.status}; agent2 same key+body -> ${p2.status} replayed=${p2.headers.get("idempotent-replayed")} name='${p2.body?.data?.data?.name}'; agent2 direct GET -> ${direct.status}`,
    );
    // 5b. Different user, same key, create endpoint: second user's write silently never happens.
    const k2 = `qa-shared-create-${run}`;
    const body = { data: { name: `QA same body ${run}` } };
    const c1 = await call("POST", "/api/v1/objects/lead/records", { cookie: agent1, body, headers: { "idempotency-key": k2 } });
    const c2 = await call("POST", "/api/v1/objects/lead/records", { cookie: agent2, body, headers: { "idempotency-key": k2 } });
    report("C5b idempotency-cross-user-create", c2.body?.data?.id === c1.body?.data?.id, `agent2 got agent1's record id back (${c2.status}, owner ${c2.body?.data?.owner?.name}); agent2 record never created`);
    await call("DELETE", `/api/v1/objects/lead/records/${id}`, { cookie: admin });
    if (c1.body?.data?.id) await call("DELETE", `/api/v1/objects/lead/records/${c1.body.data.id}`, { cookie: admin });
  }

  // 6. Task PATCH recordId is not visibility-checked: agent learns names of leads they don't own.
  {
    const lead = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: `QA hidden owner2 ${run}` }, ownerId: uid("agent2@forwa.dev") } });
    const lid = lead.body.data.id;
    const asAgent1 = await call("GET", `/api/v1/objects/lead/records/${lid}`, { cookie: agent1 });
    const t = await call("POST", "/api/v1/tasks", { cookie: agent1, body: { title: `QA task ${run}` } });
    const p = await call("PATCH", `/api/v1/tasks/${t.body.data.id}`, { cookie: agent1, body: { recordId: lid } });
    const list = await call("GET", "/api/v1/tasks", { cookie: agent1 });
    const mine = list.body.data.find((x: any) => x.id === t.body.data.id);
    report("C6 task-recordId-leak", p.status === 200 && mine?.record?.title?.includes("hidden"), `agent1 GET lead -> ${asAgent1.status}; PATCH task.recordId -> ${p.status}; task.record.title='${mine?.record?.title}'`);
    const tl = await call("GET", `/api/v1/objects/lead/records/${lid}/activities`, { cookie: admin });
    info("C6b", `admin timeline of that lead has ${tl.body.data.length} activities (task link not logged on PATCH)`);
    await call("DELETE", `/api/v1/objects/lead/records/${lid}`, { cookie: admin });
  }

  // 7. Adding a required field makes every existing record uneditable.
  {
    const okey = `qa_req_${run}`;
    await call("POST", "/api/v1/objects", { cookie: admin, body: { key: okey, label: "QA Req", pluralLabel: "QA Reqs" } });
    const r = await call("POST", `/api/v1/objects/${okey}/records`, { cookie: admin, body: { data: { name: "before" } } });
    const f = await call("POST", `/api/v1/objects/${okey}/fields`, { cookie: admin, body: { key: "must", label: "Must", type: "text", required: true } });
    const p = await call("PATCH", `/api/v1/objects/${okey}/records/${r.body.data.id}`, { cookie: admin, body: { data: { name: "after" } } });
    const b = await call("POST", `/api/v1/objects/${okey}/records/bulk`, { cookie: admin, body: { records: [{ data: { name: "bulk-new" } }], mode: "create" } });
    report("C7 required-field-locks-existing", p.status === 422, `add required field -> ${f.status}; PATCH unrelated field on pre-existing record -> ${p.status} ${p.body?.error?.message ?? ""}; bulk create w/o field -> ${JSON.stringify(b.body?.data)}`);
  }

  // 8. Export: CSV formula injection + backpressure (memory) check.
  {
    const r = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: `=HYPERLINK("http://evil.example","x") ${run}`, city: "+1+cmd|' /C calc'!A0" } } });
    const ex = await fetch(`${BASE}/api/v1/objects/lead/export?q=${encodeURIComponent("hyperlink")}`, { headers: { cookie: admin } });
    const csv = await ex.text();
    const line = csv.split("\r\n").find((l) => l.includes("HYPERLINK")) ?? "";
    report("C8 csv-formula-injection", /(^|,)"?=HYPERLINK/.test(line), `exported cell starts with '=': ${line.slice(0, 120)}`);
    await call("DELETE", `/api/v1/objects/lead/records/${r.body.data.id}`, { cookie: admin });
  }

  // 9. Search by a phone the way an agent types it.
  {
    const n = rnd10();
    const r = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: `QA srch ${run}`, phone: n } } });
    const forms = [n, `${n.slice(0, 5)} ${n.slice(5)}`, `+91 ${n.slice(0, 5)} ${n.slice(5)}`, `0${n}`];
    const hits: string[] = [];
    for (const q of forms) {
      const s = await call("GET", `/api/v1/search?q=${encodeURIComponent(q)}`, { cookie: admin });
      const l = await call("GET", `/api/v1/objects/lead/records?q=${encodeURIComponent(q)}`, { cookie: admin });
      hits.push(`'${q}': search=${s.body.data.some((h: any) => h.id === r.body.data.id)} list=${l.body.meta.total}`);
    }
    report("C9 phone-search-formatted", hits.some((h) => h.includes("search=false")), hits.join(" | "));
    await call("DELETE", `/api/v1/objects/lead/records/${r.body.data.id}`, { cookie: admin });
  }

  // 10. Upsert where email matches A and phone matches B.
  {
    const p = rnd10();
    const A = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: "A", email: `a-${run}@qa.dev` } } });
    const B = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: "B", phone: p } } });
    const u = await call("PUT", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { email: `a-${run}@qa.dev`, phone: p } } });
    info("C10 upsert-cross-match", `-> ${u.status} ${u.body?.error?.code ?? ""} ${u.body?.error?.message ?? ""}`);
    for (const x of [A, B]) await call("DELETE", `/api/v1/objects/lead/records/${x.body.data.id}`, { cookie: admin });
  }

  // 11. Agent upsert on a phone owned by another agent: 404 (existence leak / confusing) vs create.
  {
    const p = rnd10();
    const own2 = await call("POST", "/api/v1/objects/lead/records", { cookie: agent2, body: { data: { name: "owned by 2", phone: p } } });
    const u = await call("PUT", "/api/v1/objects/lead/records", { cookie: agent1, body: { data: { name: "agent1 try", phone: p } } });
    const b = await call("POST", "/api/v1/objects/lead/records/bulk", { cookie: agent1, body: { records: [{ data: { name: "agent1 try", phone: p } }] } });
    info("C11 agent-upsert-foreign-key", `single PUT -> ${u.status} ${u.body?.error?.message}; bulk -> ${JSON.stringify(b.body?.data?.errors)}`);
    await call("DELETE", `/api/v1/objects/lead/records/${own2.body.data.id}`, { cookie: admin });
  }

  // 12. Agent PATCH with own ownerId (UI may send it) -> 403.
  {
    const r = await call("POST", "/api/v1/objects/lead/records", { cookie: agent1, body: { data: { name: `QA own ${run}` } } });
    const p = await call("PATCH", `/api/v1/objects/lead/records/${r.body.data.id}`, { cookie: agent1, body: { data: { city: "Goa" }, ownerId: r.body.data.ownerId } });
    info("C12 agent-patch-same-owner", `PATCH with unchanged ownerId -> ${p.status} ${p.body?.error?.message ?? ""}`);
    await call("DELETE", `/api/v1/objects/lead/records/${r.body.data.id}`, { cookie: admin });
  }

  // 13. Outbound payload shape differs between single create and bulk/import create.
  {
    // Inspect via deliveries of a temporary subscription (no receiver needed; delivery to a closed port just fails).
    const sub = await call("POST", "/api/v1/webhooks/outbound", { cookie: admin, body: { name: `qa shape ${run}`, url: "http://127.0.0.1:9/never", events: ["record.created"], objectKeys: ["lead"] } });
    const s = await call("POST", "/api/v1/objects/lead/records", { cookie: admin, body: { data: { name: `QA shape single ${run}` } } });
    const b = await call("POST", "/api/v1/objects/lead/records/bulk", { cookie: admin, body: { records: [{ data: { name: `QA shape bulk ${run}` } }], mode: "create" } });
    const d = await call("GET", `/api/v1/webhooks/outbound/${sub.body.data.id}/deliveries`, { cookie: admin });
    const keys = d.body.data.map((x: any) => Object.keys(x.payload.data.record).sort().join(","));
    report("C13 outbound-payload-shape-drift", new Set(keys).size > 1, `record keys per delivery: ${keys.join("  VS  ")}`);
    await call("DELETE", `/api/v1/webhooks/outbound/${sub.body.data.id}`, { cookie: admin });
    await call("DELETE", `/api/v1/objects/lead/records/${s.body.data.id}`, { cookie: admin });
    void b;
  }

  // 14. Error envelope on unknown method / non-JSON routes.
  {
    const r405 = await call("PUT", "/api/v1/search", { cookie: admin, body: {} });
    const rUnknown = await call("GET", "/api/v1/does-not-exist", { cookie: admin });
    const mcpNoAuth = await call("POST", "/api/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { accept: "application/json, text/event-stream" } });
    const hookBad = await call("POST", "/api/hooks/nope", { raw: "{bad", headers: { "content-type": "application/json" } });
    info("C14 envelope", `405 -> ${r405.status} ${r405.text.slice(0, 60)} | unknown route -> ${rUnknown.status} ${rUnknown.headers.get("content-type")} | mcp no auth -> ${mcpNoAuth.status} ${mcpNoAuth.text.slice(0, 80)} | hook bad token+bad json -> ${hookBad.status} ${hookBad.text.slice(0, 80)}`);
  }

  // 15. Import: malformed CSV row (unbalanced quote / extra columns) is it reported?
  {
    const okey = `qa_imp_${run}`;
    await call("POST", "/api/v1/objects", { cookie: admin, body: { key: okey, label: "QA Imp", pluralLabel: "QA Imps", fields: [{ key: "email", label: "Email", type: "email", isUnique: true }] } });
    const csv = 'name,email\nok1,ok1@x.dev\n"broken,bro@x.dev\nok2,ok2@x.dev,EXTRA,COLS\nok3,ok3@x.dev\n';
    const r = await call("POST", `/api/v1/objects/${okey}/import`, { cookie: admin, raw: csv, headers: { "content-type": "text/csv" } });
    const cnt = await call("GET", `/api/v1/objects/${okey}/records`, { cookie: admin });
    info("C15 import-malformed", `job ${r.status} total=${r.body?.data?.total} created=${r.body?.data?.created} failed=${r.body?.data?.failed} errors=${JSON.stringify(r.body?.data?.errors)}; records now ${cnt.body.meta.total}: ${cnt.body.data.map((x: any) => x.data.name).join("|")}`);
  }

  console.log("\nSUMMARY");
  for (const r of results) console.log(`${r.verdict}\t${r.id}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
