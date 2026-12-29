/** What a person may open on the admin page. Shared by the server (which decides) and the page (which only shows). */
export const TABS = ["home", "intel", "god", "results", "behaviour", "ads", "instagram", "customers", "events", "orders", "money", "accounts", "organisers", "reports", "whatsapp", "reach", "tech", "team", "settings"] as const;
export type Tab = (typeof TABS)[number];
export type Level = "r" | "w";
export type Grants = Partial<Record<Tab, Level>>;
export const TAB_NAME: Record<Tab, string> = { home: "Home", intel: "Intelligence", god: "God mode", results: "Results", behaviour: "Analytics", ads: "Ads", instagram: "Instagram", customers: "Customers", events: "Events", orders: "Orders", money: "Money", accounts: "Accounts", organisers: "Organisers", reports: "Reports", whatsapp: "WhatsApp", reach: "Messages", tech: "Technical", team: "Team", settings: "Settings" };
/** Pages where there is nothing to change: "look" is all there is. */
export const LOOK_ONLY: Tab[] = ["home", "god", "behaviour", "instagram", "orders"];
/** Only a super admin gives these with "can change": who gives powers could give himself more. */
export const BOSS_ONLY: Tab[] = ["team"];

export interface Template { id: string; name: string; what: string; can: Grants; papers: boolean; phones: boolean }
const all = (l: Level): Grants => Object.fromEntries(TABS.map((t) => [t, LOOK_ONLY.includes(t) ? "r" : l]));
export const TEMPLATES: Template[] = [
  { id: "full", name: "Super admin", what: "Everything, like you: money, customers, people and settings.", can: all("w"), papers: true, phones: true },
  { id: "readonly", name: "Mentor (sees everything)", what: "Every page you see, only to look. Cannot change, send, pay or delete anything.", can: all("r"), papers: false, phones: false },
  { id: "operations", name: "Operations", what: "Events, organisers, reports and WhatsApp bookings. No money.", can: { home: "r", behaviour: "r", events: "w", orders: "r", customers: "r", organisers: "w", reports: "w", whatsapp: "w" }, papers: false, phones: true },
  { id: "support", name: "Customer support", what: "Answers customers and problem reports. No money.", can: { home: "r", customers: "w", orders: "r", events: "r", reports: "w", whatsapp: "w" }, papers: false, phones: true },
  { id: "finance", name: "Finance", what: "Bank check, settlements, refunds and costs.", can: { home: "r", intel: "r", results: "w", orders: "r", money: "w", accounts: "w", organisers: "r" }, papers: true, phones: false },
  { id: "marketing", name: "Marketing", what: "Analytics, ads, Instagram and events. No customers, no money.", can: { home: "r", behaviour: "r", ads: "w", instagram: "r", events: "r" }, papers: false, phones: false },
  { id: "investor", name: "Investor", what: "Results and numbers, only to look.", can: { home: "r", results: "r", behaviour: "r", ads: "r", instagram: "r" }, papers: false, phones: false },
  { id: "technical", name: "Technical", what: "Servers, errors, problem reports and settings.", can: { home: "r", behaviour: "r", reports: "w", tech: "w", settings: "r" }, papers: false, phones: false },
  { id: "custom", name: "Custom", what: "You choose every page yourself.", can: { home: "r" }, papers: false, phones: false }
];
export const templateOf = (id: string) => TEMPLATES.find((t) => t.id === id);
/** Keeps only known pages and levels, whatever somebody sends. Home is always open, and nobody but a super admin changes the team. */
export function cleanGrants(raw: unknown): Grants {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, out: Grants = { home: "r" };
  for (const t of TABS) { const l = Object.prototype.hasOwnProperty.call(g, t) ? g[t] : null; if (l !== "r" && l !== "w") continue; out[t] = LOOK_ONLY.includes(t) || BOSS_ONLY.includes(t) ? "r" : l; }
  return out;
}
/** One person in the list of people with access. */
export interface Person { id: string; phone: string; name: string; template: string; can: Grants; papers: boolean; phones: boolean; until: string | null; off: boolean; joined: boolean; lastSeen: string | null; addedAt: string; me: boolean }

/** Phone numbers and mail addresses for people who may not see them: only the last 3 digits stay. */
const PHONE = /(?<![\d.])(?:\+|00)?(?:91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, MAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g, KEY = /^(phone|wa|tel|mobile|whatsapp|contact_?phone|phone_?number|to_phone|from_phone)$/i;
export const hidePhone = (s: string) => { const d = s.replace(/\D/g, ""); return d.length < 6 ? s : `••••• ••${d.slice(-3)}`; };
export function masked<T>(v: T, key = ""): T {
  if (typeof v === "string") return (KEY.test(key) || (key === "id" && /^\d{10,15}$/.test(v)) ? hidePhone(v) : v.replace(PHONE, hidePhone).replace(MAIL, "hidden mail")) as T;
  if (typeof v === "number" && KEY.test(key)) return hidePhone(String(v)) as T;
  if (Array.isArray(v)) return v.map((x) => masked(x, key)) as T;
  if (v && typeof v === "object" && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [PHONE.test(k) ? ((PHONE.lastIndex = 0), hidePhone(k)) : ((PHONE.lastIndex = 0), k), masked(x, k)])) as T;
  return v;
}
