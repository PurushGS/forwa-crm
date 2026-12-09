import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppError } from "./errors";

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3], // multicast + reserved
];

const v4ToInt = (ip: string) => ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;

function isBlockedV4(ip: string) {
  const n = v4ToInt(ip);
  return V4_BLOCKED.some(([base, bits]) => (n >>> (32 - bits)) === (v4ToInt(base) >>> (32 - bits)));
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return isBlockedV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedV4(mapped[1]);
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}

const allowPrivate = () => process.env.CRM_ALLOW_PRIVATE_WEBHOOKS === "1";

/** SSRF guard for user-supplied callback URLs: http(s) only, and every resolved address must be public. */
export async function assertPublicUrl(raw: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("validation_failed", "Invalid URL");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new AppError("validation_failed", "URL must be http(s)");
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new AppError("validation_failed", `Cannot resolve ${host}`);
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new AppError("validation_failed", "URL resolves to a private or internal address");
}
