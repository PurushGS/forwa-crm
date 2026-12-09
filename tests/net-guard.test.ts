import { afterEach, describe, expect, it } from "vitest";
import { assertPublicUrl, isPrivateAddress } from "@/server/lib/net-guard";

describe("SSRF guard", () => {
  const prev = process.env.CRM_ALLOW_PRIVATE_WEBHOOKS;
  afterEach(() => {
    process.env.CRM_ALLOW_PRIVATE_WEBHOOKS = prev;
  });

  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"])("blocks %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700::1111"])("allows %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it("rejects internal URLs unless explicitly allowed", async () => {
    process.env.CRM_ALLOW_PRIVATE_WEBHOOKS = "0";
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(assertPublicUrl("http://localhost:3000/x")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(assertPublicUrl("http://[::1]/x")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(assertPublicUrl("ftp://example.com")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(assertPublicUrl("https://1.1.1.1/hook")).resolves.toBeUndefined();
    process.env.CRM_ALLOW_PRIVATE_WEBHOOKS = "1";
    await expect(assertPublicUrl("http://127.0.0.1:9999/x")).resolves.toBeUndefined();
  });
});
