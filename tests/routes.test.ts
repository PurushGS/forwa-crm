import { readdirSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { buildOpenApi } from "@/server/http/openapi";
import { allowedMethods, API_ROUTES } from "@/server/http/routes";
import { proxy } from "@/proxy";

const ROOT = "src/app/api/v1";

function routesOnDisk() {
  const out: Record<string, string[]> = {};
  for (const f of readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith("route.ts"))) {
    const path = `/api/v1/${f.replace(/\/?route\.ts$/, "")}`.replace(/\/$/, "");
    out[path] = [...readFileSync(`${ROOT}/${f}`, "utf8").matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
  }
  return out;
}

describe("API route table (QA #19)", () => {
  it("matches the route handlers on disk", () => {
    const disk = routesOnDisk();
    expect(Object.keys(API_ROUTES).sort()).toEqual(Object.keys(disk).sort());
    for (const [path, methods] of Object.entries(disk)) expect([...API_ROUTES[path]].sort(), path).toEqual(methods.sort());
  });

  it("prefers static segments", () => {
    expect(allowedMethods("/api/v1/objects/lead/records/bulk")).toEqual(["POST", "OPTIONS"]);
    expect(allowedMethods("/api/v1/objects/lead/records/123")).toContain("PATCH");
    expect(allowedMethods("/api/v1/nope")).toBeNull();
  });

  it("the proxy answers wrong methods and unknown paths with the JSON envelope", async () => {
    const put = await proxy(new NextRequest("http://localhost:3000/api/v1/objects", { method: "PUT" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET, POST, HEAD, OPTIONS");
    expect(await put.json()).toMatchObject({ error: { code: "method_not_allowed", message: expect.any(String) } });
    const missing = await proxy(new NextRequest("http://localhost:3000/api/v1/nope"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "not_found" } });
    const ok = await proxy(new NextRequest("http://localhost:3000/api/v1/objects"));
    expect(ok.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("OpenAPI covers every v1 operation (QA #15)", () => {
  it("documents each route and method", () => {
    const objects = [{ id: "o", key: "lead", label: "Lead", pluralLabel: "Leads", icon: "", color: "", primaryField: "name", isSystem: true, fields: [] }];
    const doc = buildOpenApi(objects, "http://localhost");
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    for (const [route, methods] of Object.entries(API_ROUTES)) {
      const path = route.replace("[object]", "lead").replace(/\[(\w+)\]/g, "{$1}");
      for (const m of methods) expect(paths[path]?.[m.toLowerCase()], `${m} ${path}`).toBeDefined();
    }
  });
});
