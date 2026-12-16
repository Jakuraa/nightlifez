/**
 * Pure parsing for the WhatsApp Catalog checkout: Meta Cloud API `messages` webhook payloads
 * and the customer's replies. No I/O, so every rule here is unit-tested directly.
 *
 * Meta payload reference: messages webhook, `type: "order"` (catalog cart). Users are
 * identified by their business-scoped user ID (`from_user_id`); `from` (phone) is omitted
 * when the user has adopted a WhatsApp username, so the BSUID is the primary key.
 */
import { normalizePhoneNumber, normalizeUtr } from "@nightlifez/shared";

export interface CartLine {
  retailerId: string;
  quantity: number;
  itemPrice: number | null;
  currency: string | null;
}

export interface InboundWaMessage {
  id: string;
  /** Stable customer key: BSUID when present, else E.164 phone. */
  contactKey: string;
  fromUserId: string | null;
  fromPhone: string | null;
  profileName: string | null;
  phoneNumberId: string | null;
  type: string;
  timestamp: Date;
  text: string | null;
  order: { catalogId: string | null; text: string | null; items: CartLine[] } | null;
  raw: Record<string, unknown>;
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const asStr = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

function toE164(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return normalizePhoneNumber(raw.startsWith("+") ? raw : `+${raw}`);
  } catch {
    return null;
  }
}

function messageText(m: Obj, type: string): string | null {
  if (type === "text") return asStr(asObj(m.text)?.body);
  if (type === "button") return asStr(asObj(m.button)?.text) ?? asStr(asObj(m.button)?.payload);
  if (type === "interactive") {
    const i = asObj(m.interactive);
    const reply = asObj(i?.button_reply) ?? asObj(i?.list_reply);
    return asStr(reply?.title) ?? asStr(reply?.id);
  }
  return null;
}

/** Customer messages from a signed `messages` webhook payload. Status updates are ignored here. */
/** Whole positive numbers only (number or digit string); anything else is NaN (invalid). */
function strictQuantity(v: unknown): number {
  if (typeof v === "number") return Number.isInteger(v) ? v : Number.NaN;
  if (typeof v === "string" && /^\s*\d{1,6}\s*$/.test(v)) return Number(v);
  return Number.NaN;
}

/** A finite, non-negative amount (number or decimal string); missing or blank is null. */
function strictPrice(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && /^\s*\d{1,9}(\.\d{1,2})?\s*$/.test(v)) return Number(v);
  return null;
}

export interface CartLineProblem {
  /** 1-based position in the submitted cart. */
  line: number;
  retailerId: string;
  problem: "MISSING_RETAILER_ID" | "INVALID_QUANTITY" | "MISSING_OR_INVALID_PRICE" | "CURRENCY_NOT_INR";
}

/**
 * Structural checks on every submitted line. Any problem rejects the whole cart: nothing is
 * dropped, guessed or defaulted (a missing currency is not assumed to be INR).
 */
export function validateCartLines(items: CartLine[]): CartLineProblem[] {
  const problems: CartLineProblem[] = [];
  items.forEach((it, i) => {
    const base = { line: i + 1, retailerId: it.retailerId };
    if (!it.retailerId) problems.push({ ...base, problem: "MISSING_RETAILER_ID" });
    if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 10) problems.push({ ...base, problem: "INVALID_QUANTITY" });
    if (it.itemPrice === null || !Number.isFinite(it.itemPrice)) problems.push({ ...base, problem: "MISSING_OR_INVALID_PRICE" });
    if (it.currency !== "INR") problems.push({ ...base, problem: "CURRENCY_NOT_INR" });
  });
  return problems;
}

export function describeCartProblems(problems: CartLineProblem[]): string {
  return problems.map((p) => `line ${p.line}${p.retailerId ? ` (${p.retailerId})` : ""}: ${p.problem}`).join("; ");
}

export function extractInboundMessages(payload: unknown): InboundWaMessage[] {
  const out: InboundWaMessage[] = [];
  for (const entry of (asObj(payload)?.entry as unknown[]) ?? []) {
    for (const change of (asObj(entry)?.changes as unknown[]) ?? []) {
      const ch = asObj(change);
      if (ch?.field && ch.field !== "messages") continue;
      const value = asObj(ch?.value);
      if (!value) continue;
      const phoneNumberId = asStr(asObj(value.metadata)?.phone_number_id);
      const contacts = ((value.contacts as unknown[]) ?? []).map(asObj).filter(Boolean) as Obj[];
      for (const raw of (value.messages as unknown[]) ?? []) {
        const m = asObj(raw);
        const id = asStr(m?.id);
        if (!m || !id) continue;
        const fromUserId = asStr(m.from_user_id);
        const fromPhone = toE164(asStr(m.from));
        const contactKey = fromUserId ?? fromPhone;
        if (!contactKey) continue;
        const contact =
          contacts.find((c) => (fromUserId && asStr(c.user_id) === fromUserId) || (asStr(m.from) && asStr(c.wa_id) === asStr(m.from))) ??
          (contacts.length === 1 ? contacts[0] : undefined);
        const type = asStr(m.type) ?? "unknown";
        const ts = Number(asStr(m.timestamp));
        let order: InboundWaMessage["order"] = null;
        if (type === "order") {
          const o = asObj(m.order);
          order = {
            catalogId: asStr(o?.catalog_id),
            text: asStr(o?.text),
            // Every submitted line is kept, malformed or not: validateCartLines refuses the whole
            // cart rather than silently dropping a line the customer thinks they ordered.
            items: (Array.isArray(o?.product_items) ? (o!.product_items as unknown[]) : []).map((raw) => {
              const it = asObj(raw) ?? {};
              return {
                retailerId: (asStr(it.product_retailer_id) ?? "").trim(),
                quantity: strictQuantity(it.quantity),
                itemPrice: strictPrice(it.item_price),
                currency: asStr(it.currency)?.trim().toUpperCase() || null
              };
            })
          };
        }
        out.push({
          id,
          contactKey,
          fromUserId,
          fromPhone,
          profileName: asStr(asObj(contact?.profile)?.name),
          phoneNumberId,
          type,
          timestamp: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date(),
          text: messageText(m, type),
          order,
          raw: m
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

export type Command = "STOP" | "START" | "CANCEL" | "NEW" | "STATUS" | "HUMAN";

const COMMANDS: Record<string, Command> = {
  STOP: "STOP",
  UNSUBSCRIBE: "STOP",
  OPTOUT: "STOP",
  "OPT OUT": "STOP",
  START: "START",
  UNSTOP: "START",
  CANCEL: "CANCEL",
  "CANCEL ORDER": "CANCEL",
  NEW: "NEW",
  "NEW ORDER": "NEW",
  STATUS: "STATUS",
  "ORDER STATUS": "STATUS",
  HUMAN: "HUMAN",
  AGENT: "HUMAN",
  HELP: "HUMAN"
};

export function parseCommand(text: string | null): Command | null {
  if (!text) return null;
  const key = text.trim().toUpperCase().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  return COMMANDS[key] ?? null;
}

/** Age as a whole number of years, 1-120. Accepts "24", "24 yrs", "I am 24", "age: 24". */
export function parseAge(text: string | null): number | null {
  if (!text) return null;
  const cleaned = text
    .toLowerCase()
    .replace(/\b(i am|i'm|im|my age is|age|aged|years?|yrs?|old)\b/g, " ")
    .replace(/[:.,!]/g, " ")
    .trim();
  if (!/^\d{1,3}$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n >= 1 && n <= 120 ? n : null;
}

/** Minimum age from the event's configured age limit ("18+ yrs", "21+", "18 and above"); null = none set. */
export function minimumAgeFromLimit(ageLimit: string | null | undefined): number | null {
  if (!ageLimit) return null;
  const s = ageLimit.toLowerCase();
  if (/all ages|no age limit|any age/.test(s)) return null;
  const m = s.match(/(\d{1,2})\s*\+/) ?? s.match(/(\d{1,2})\s*(?:yrs?|years?)?\s*(?:and|&)\s*(?:above|over|older)/);
  return m ? Number(m[1]) : null;
}

export const GENDER_OPTIONS = [
  { code: "WOMAN", label: "Woman" },
  { code: "MAN", label: "Man" },
  { code: "NON_BINARY", label: "Non-binary" },
  { code: "PREFER_NOT_TO_SAY", label: "Prefer not to say" }
] as const;
export type GenderCode = (typeof GENDER_OPTIONS)[number]["code"];

const GENDER_WORDS: Record<string, GenderCode> = {
  "1": "WOMAN", woman: "WOMAN", female: "WOMAN", f: "WOMAN", girl: "WOMAN", lady: "WOMAN",
  "2": "MAN", man: "MAN", male: "MAN", m: "MAN", boy: "MAN", guy: "MAN",
  "3": "NON_BINARY", "non-binary": "NON_BINARY", "non binary": "NON_BINARY", nonbinary: "NON_BINARY", nb: "NON_BINARY", enby: "NON_BINARY",
  "4": "PREFER_NOT_TO_SAY", "prefer not to say": "PREFER_NOT_TO_SAY", "rather not say": "PREFER_NOT_TO_SAY", skip: "PREFER_NOT_TO_SAY"
};

export function parseGender(text: string | null): GenderCode | null {
  if (!text) return null;
  const key = text.trim().toLowerCase().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  const numbered = key.match(/^([1-4])(?:\s*[).:-]\s*.*)?$/);
  return GENDER_WORDS[numbered ? numbered[1]! : key] ?? null;
}

export function genderLabel(code: string | null): string {
  return GENDER_OPTIONS.find((g) => g.code === code)?.label ?? "";
}

/** City as the customer wrote it: letters, spaces, dots, hyphens, apostrophes; 2-60 characters. */
export function parseCity(text: string | null): string | null {
  if (!text) return null;
  const city = text.trim().replace(/\s+/g, " ");
  if (city.length < 2 || city.length > 60) return null;
  if (!/^\p{L}[\p{L}\p{M} .'-]*$/u.test(city)) return null;
  if (parseCommand(city)) return null;
  return city;
}

/** A UPI transaction reference in the message, or null. Needs at least 6 digits so words never match. */
export function extractUtr(text: string | null): string | null {
  if (!text) return null;
  const twelve = text.match(/(?<!\d)\d{12}(?!\d)/);
  if (twelve) return twelve[0];
  const token = text
    .replace(/\b(utr|upi|ref|reference|txn|transaction|id|no|number|is)\b[:#.\s-]*/gi, " ")
    .trim();
  if (/\s/.test(token) || (token.match(/\d/g)?.length ?? 0) < 6) return null;
  try {
    return normalizeUtr(token);
  } catch {
    return null;
  }
}

/** "I paid" without a reference. */
export function looksLikePaymentClaimWithoutUtr(text: string | null): boolean {
  return Boolean(text && /\b(paid|payment done|done|sent|transferred|completed)\b/i.test(text));
}

export type FaqIntent = "PRICE" | "VENUE" | "DATE" | "VIP" | "INCLUDES" | "AGE_LIMIT";

const FAQ_PATTERNS: Array<[FaqIntent, RegExp]> = [
  ["VIP", /\bvip\b/i],
  ["PRICE", /\b(price|prices|cost|costs|how much|rate|rates|fee|fees|charges?)\b|₹/i],
  ["VENUE", /\b(where|venue|location|address|place|directions?|map)\b/i],
  ["DATE", /\b(when|date|time|timing|timings|day|starts?|start time|what time)\b/i],
  ["INCLUDES", /\b(include|includes|included|inclusions?|what do i get|benefits?|perks?|covers?)\b/i],
  ["AGE_LIMIT", /\b(age limit|age restriction|minimum age|under ?age|minors?)\b/i]
];

export interface FaqDetection {
  intents: FaqIntent[];
  /** Looks like a question we have no verified answer for. */
  unknownQuestion: boolean;
}

export function detectFaq(text: string | null): FaqDetection | null {
  if (!text) return null;
  const intents = FAQ_PATTERNS.filter(([, re]) => re.test(text)).map(([i]) => i);
  if (intents.length > 0) return { intents, unknownQuestion: false };
  const questionLike =
    text.includes("?") || /^(what|where|when|how|is|are|can|could|do|does|will|which|who|why|should)\b/i.test(text.trim());
  return questionLike ? { intents: [], unknownQuestion: true } : null;
}
