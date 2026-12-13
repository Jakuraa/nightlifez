import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeviceLabEnabled } from "../src/lib/labGate.ts";
import { evaluateOrgP2mIntentCheckout, isUpiP2mIntentCheckoutEnabled } from "../src/lib/upiP2mIntentService.ts";

/**
 * NPCI OC-76A (Mar 2024): payer apps block P2P "intent" payments, i.e. a UPI app
 * opened from a upi:// / tez:// / phonepe:// / paytmmp:// / gpay:// link to a
 * personal UPI ID. GPay, PhonePe and Paytm show that block as "You've exceeded the
 * bank limit". The only allowed home for a upi://pay string is the QR image payload.
 *
 * This guard statically scans every .ts/.tsx file under implementation/web/src and
 * fails on any navigation whose value starts with a UPI app scheme, or any import
 * of buildUpiAppDeepLink (the shared helper stays for shared-package tests only).
 */

const SRC_DIR = fileURLToPath(new URL("../src/", import.meta.url));
const SCHEME = String.raw`(?:upi|tez|phonepe|paytmmp|gpay):`;
const Q = String.raw`\s*\{?\s*[\`"']\s*`; // opening quote, optionally inside a JSX expression

/** Navigation sinks whose value must never start with a UPI app scheme. */
const NAVIGATION_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "href", re: new RegExp(String.raw`\bhref\s*[:=]${Q}${SCHEME}`, "i") },
  { name: "location assignment", re: new RegExp(String.raw`\blocation(?:\.href)?\s*=${Q}${SCHEME}`, "i") },
  { name: "location.assign/replace", re: new RegExp(String.raw`\blocation\.(?:assign|replace)\(${Q}${SCHEME}`, "i") },
  { name: "window.open", re: new RegExp(String.raw`\bwindow\.open\(${Q}${SCHEME}`, "i") },
  { name: "router.push/replace", re: new RegExp(String.raw`\brouter\.(?:push|replace)\(${Q}${SCHEME}`, "i") },
  { name: "redirect", re: new RegExp(String.raw`\b(?:redirect|permanentRedirect|NextResponse\.redirect)\(${Q}${SCHEME}`, "i") },
  { name: "form action", re: new RegExp(String.raw`\b(?:action|formAction)\s*=${Q}${SCHEME}`, "i") },
  { name: "meta refresh", re: new RegExp(String.raw`url=\s*${SCHEME}`, "i") }
];

const DEEP_LINK_IMPORT = /\bbuildUpiAppDeepLink\b|\bUPI_APP_SCHEME_PREFIX\b/;

/**
 * The ONLY exemption: the Preview-only device lab, whose L4 buttons are bare app schemes
 * (tez://upi, phonepe://, paytmmp://) with no payment data. It 404s in production (tested below).
 */
const ALLOWLIST = new Set(["app/lab/upi-launch/UpiLaunchLab.tsx"]);

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Drops comments so doc text that explains the rule (e.g. "no `upi://` link") does not trip it. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function findViolations(code: string): string[] {
  const hits: string[] = [];
  for (const { name, re } of NAVIGATION_PATTERNS) if (re.test(code)) hits.push(`${name} to a UPI app scheme`);
  if (DEEP_LINK_IMPORT.test(code)) hits.push("uses buildUpiAppDeepLink / UPI_APP_SCHEME_PREFIX");
  return hits;
}

test("the scanner itself catches every forbidden navigation shape", () => {
  const bad = [
    `<a href="upi://pay?pa=x@y&am=10.00">Pay</a>`,
    `<a href={\`upi://pay?\${q}\`}>Pay</a>`,
    `<a href='tez://upi/pay?pa=x'>GPay</a>`,
    `window.location.href = "phonepe://pay?pa=x";`,
    `location = 'paytmmp://pay?pa=x';`,
    `window.location.assign(\`gpay://upi/pay\`);`,
    `window.location.replace("upi://pay");`,
    `window.open("upi://pay?pa=x", "_self");`,
    `router.push("upi://pay?pa=x");`,
    `<form action="upi://pay">`,
    `<meta httpEquiv="refresh" content="0;url=upi://pay?pa=x" />`,
    `return NextResponse.redirect("upi://pay?pa=x");`,
    `import { buildUpiAppDeepLink } from "@nightlifez/shared";`
  ];
  for (const sample of bad) assert.ok(findViolations(stripComments(sample)).length > 0, `must flag: ${sample}`);

  const ok = [
    `QRCode.toDataURL(i.qrPayload)`,
    `<a href={qrDataUrl} download="qr.png">Save QR image</a>`,
    `/** There is deliberately no \`upi://\` intent link. */`,
    `// never href="upi://pay"`,
    `<a href="https://nightlifez.com/events">Events</a>`
  ];
  for (const sample of ok) assert.deepEqual(findViolations(stripComments(sample)), [], `must not flag: ${sample}`);
});

test("no file under implementation/web/src navigates to a UPI app scheme or builds app deep links", () => {
  const files = listSourceFiles(SRC_DIR);
  assert.ok(files.length > 50, `expected to scan the whole web src tree (found ${files.length} files)`);
  const violations: string[] = [];
  for (const file of files) {
    if (ALLOWLIST.has(relative(SRC_DIR, file))) continue;
    const hits = findViolations(stripComments(readFileSync(file, "utf8")));
    for (const h of hits) violations.push(`${relative(SRC_DIR, file)}: ${h}`);
  }
  assert.deepEqual(violations, [], `UPI intent leaks found:\n${violations.join("\n")}`);
});

test("no client component uses an API upiUri or the QR payload as a link target", () => {
  const files = listSourceFiles(SRC_DIR).filter((f) => f.endsWith(".tsx"));
  const violations: string[] = [];
  for (const file of files) {
    const code = stripComments(readFileSync(file, "utf8"));
    if (/\bhref\s*=\s*\{[^}]*\b(upiUri|qrPayload|upiLink|deepLink)\b/i.test(code)) violations.push(relative(SRC_DIR, file));
    if (/\b(?:location(?:\.href)?\s*=|location\.(?:assign|replace)\(|window\.open\(|router\.(?:push|replace)\()\s*[^;)]*\b(upiUri|qrPayload)\b/i.test(code)) {
      violations.push(relative(SRC_DIR, file));
    }
  }
  assert.deepEqual(violations, [], `client code navigates to a UPI payload:\n${violations.join("\n")}`);
});

test("the device-lab page returns 404 in production", () => {
  assert.equal(isDeviceLabEnabled({ VERCEL_ENV: "production" }), false);
  assert.equal(isDeviceLabEnabled({ VERCEL_ENV: "production", NIGHTLIFEZ_DEMO_MODE: "true" }), false, "demo mode does not reopen it");
  assert.equal(isDeviceLabEnabled({ VERCEL_ENV: " Production " }), false);
  assert.equal(isDeviceLabEnabled({ VERCEL_ENV: "production", NIGHTLIFEZ_ENV: "preview" }), false);
  assert.equal(isDeviceLabEnabled({ NIGHTLIFEZ_ENV: "production" }), false);
  assert.equal(isDeviceLabEnabled({ NODE_ENV: "production" }), false, "a bare next start counts as production");
  assert.equal(isDeviceLabEnabled({ VERCEL_ENV: "preview", NODE_ENV: "production" }), true);
  assert.equal(isDeviceLabEnabled({ NIGHTLIFEZ_ENV: "preview", NODE_ENV: "production" }), true);
  assert.equal(isDeviceLabEnabled({ NODE_ENV: "development" }), true);

  // The page calls notFound() through that gate before rendering anything.
  const page = stripComments(readFileSync(new URL("../src/app/lab/upi-launch/page.tsx", import.meta.url), "utf8"));
  assert.match(page, /if \(!isDeviceLabEnabled\(process\.env\)\) notFound\(\);\s*return <UpiLaunchLab \/>;/);
});

test("the allowlist is exactly the lab file, which still carries no payment data", () => {
  assert.deepEqual([...ALLOWLIST], ["app/lab/upi-launch/UpiLaunchLab.tsx"]);
  const lab = stripComments(readFileSync(join(SRC_DIR, "app/lab/upi-launch/UpiLaunchLab.tsx"), "utf8"));
  // Not stale: without the allowlist the scanner would flag it.
  assert.ok(findViolations(lab).length > 0, "the lab file is the reason for the allowlist entry");
  assert.doesNotMatch(lab, /[?&;]pa=|[?&;]am=|[?&;]pn=|upi:\/\/pay/i, "no payment parameters in any lab URL");
  assert.doesNotMatch(lab, /[a-z0-9._-]+@[a-z]{2,}/i, "no UPI ID in the lab");
});

test("P2M intent checkout is strictly server-gated and defaults OFF", async () => {
  assert.equal(isUpiP2mIntentCheckoutEnabled({}), false);
  const off = await evaluateOrgP2mIntentCheckout({
    organizationId: "org-nightlifez-originals",
    amountInr: 100,
    referenceCode: "NLZ-GUARD1",
    payable: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36",
    env: {}
  });
  assert.equal(off.enabled, false);
  assert.equal(off.eligible, false);
  assert.equal(off.upiPayUri, null);
});
