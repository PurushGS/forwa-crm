/**
 * Canonical E.164 phone normalization, dependency-free. Phones are dedupe keys, so every spelling
 * of one number must collapse to a single value:
 *   "+91 98765 43210", "91-9876543210", "09876543210", "98765 43210"  ->  "+919876543210"
 *
 * Rules (national number lengths follow the default region, India by default):
 *   - leading "+" or "00"         -> already international
 *   - "(0)" trunk marker          -> dropped ("+91 (0) 98765 43210")
 *   - "0" + country code + national -> drop the 0 ("091-9876543210")
 *   - national length             -> prefix the default country code
 *   - trunk "0" + national length -> drop the 0, prefix the default country code
 *   - country code + national     -> prefix "+"
 *   - any other 11-15 digits      -> assume it already carries a country code (Superleap exports "1-6407778626")
 */
export type PhoneRegion = { countryCode: string; nationalLength: number };

export const DEFAULT_REGION: PhoneRegion = { countryCode: "91", nationalLength: 10 };

const E164 = /^\+[1-9]\d{7,14}$/;

export function toE164(raw: string, region: PhoneRegion = DEFAULT_REGION): string | null {
  const trimmed = raw.trim().replace(/\(\s*0\s*\)/g, "");
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  let international = trimmed.startsWith("+");
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }

  let e164: string;
  if (international) e164 = `+${digits}`;
  else if (digits.length === region.nationalLength) e164 = `+${region.countryCode}${digits}`;
  else if (digits.length === region.nationalLength + 1 && digits.startsWith("0")) e164 = `+${region.countryCode}${digits.slice(1)}`;
  else if (digits.length === region.countryCode.length + region.nationalLength && digits.startsWith(region.countryCode)) e164 = `+${digits}`;
  else if (digits.length === 1 + region.countryCode.length + region.nationalLength && digits.startsWith(`0${region.countryCode}`)) e164 = `+${digits.slice(1)}`;
  else if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("0")) e164 = `+${digits}`;
  else return null;

  return E164.test(e164) ? e164 : null;
}
