import type { ObjectDef } from "@/lib/types";

/** Mapping target that resolves the record owner by email or name (server: OWNER_TARGET). */
export const OWNER_TARGET = "__owner";

const simplify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const OWNER_HEADERS = ["owner", "owneremail", "assignedto", "agent"];
const ALIASES: Record<string, string> = { mobile: "phone", mobilenumber: "phone", contactnumber: "phone", whatsapp: "phone", mail: "email", emailid: "email",
  // F12: UTM columns land in last-touch fields (the server fills first-touch).
  utmmedium: "last_utm_medium", utmcontent: "last_utm_content", utmterm: "last_utm_term", landingpage: "last_landing_page" };

/**
 * Suggest a field for each header: exact key/label match, then known aliases, then the longest
 * field key/label contained in the header ("Phone Number" → phone, "Full Name" → name).
 * Sent to the server as an explicit mapping, so the user's review is what gets imported.
 */
export function autoMap(object: ObjectDef, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  const byKey = (k: string) => object.fields.find((f) => f.key === k);
  for (const h of headers) {
    const s = simplify(h);
    out[h] = "";
    if (OWNER_HEADERS.includes(s)) {
      out[h] = OWNER_TARGET;
      continue;
    }
    let field = object.fields.find((f) => simplify(f.key) === s || simplify(f.label) === s) ?? (ALIASES[s] ? byKey(ALIASES[s]) : undefined);
    if (!field) {
      let best = 0;
      for (const f of object.fields) {
        for (const cand of [simplify(f.key), simplify(f.label)]) {
          if (cand.length >= 4 && cand.length > best && s.includes(cand) && !used.has(f.key)) {
            best = cand.length;
            field = f;
          }
        }
      }
    }
    if (field && !used.has(field.key)) {
      out[h] = field.key;
      used.add(field.key);
    }
  }
  return out;
}

export function sheetCsvUrl(url: string): string | null {
  const m = url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return null;
  const gid = url.match(/[#&?]gid=(\d+)/)?.[1] ?? "0";
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}`;
}
