/**
 * R2 permission matrix and request validation (no database). Spec
 * docs/PHASE2_MASTER_SPEC.md §2 (matrix) and §9.8 (input bounds).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_ROLES, hasPermission, ROLE_PERMISSIONS, type AppRole } from "@nightlifez/shared";
import { csvCell } from "../src/lib/csv.ts";
import { parseCrmFilters } from "../src/lib/crmWorkspaceHttp.ts";
import { phoneSearchDigits } from "../src/lib/crmWorkspaceService.ts";

const ORG = "org-x";
const can = (role: AppRole, perm: Parameters<typeof hasPermission>[1], eventId: string | null = null) =>
  hasPermission([{ role, organizationId: ["platform_super_admin", "platform_operations", "support_agent", "finance_ops"].includes(role) ? null : ORG, venueSlug: null, eventId }], perm, { organizationId: ORG });

test("CRM permission matrix matches the spec", () => {
  const holders = (perm: string) => ALL_ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(perm as never)).sort();
  assert.deepEqual(holders("org:crm:read"), ["event_manager", "organiser_admin", "organiser_owner", "platform_super_admin"]);
  assert.deepEqual(holders("org:crm:export"), ["organiser_admin", "organiser_owner", "platform_super_admin"]);
  assert.deepEqual(holders("org:crm:pii"), ["organiser_admin", "organiser_owner", "platform_super_admin"]);
  for (const r of ["box_office", "checkin_staff", "venue_manager", "promoter_partner", "attendee", "platform_operations", "support_agent", "finance_ops"] as AppRole[]) {
    assert.equal(can(r, "org:crm:read"), false, `${r} has no CRM access`);
  }
  assert.equal(can("event_manager", "org:crm:read"), true);
  assert.equal(can("event_manager", "org:crm:pii"), false);
  assert.equal(can("event_manager", "org:payments:manage"), false, "event managers never see UTRs");
  assert.equal(can("organiser_owner", "org:payments:manage"), true);
  assert.equal(
    hasPermission([{ role: "organiser_owner", organizationId: "org-other", venueSlug: null, eventId: null }], "org:crm:read", { organizationId: ORG }),
    false,
    "another org's owner"
  );
});

test("CRM filter parsing rejects bad input before any query", () => {
  const p = (qs: string) => parseCrmFilters(new URLSearchParams(qs));
  assert.deepEqual(p("q=asha&productKind=PASS&paymentState=VERIFIED&from=2026-01-01&to=2026-01-31"), {
    q: "asha",
    from: "2026-01-01",
    to: "2026-01-31",
    productKind: "PASS",
    paymentState: "VERIFIED"
  });
  for (const bad of [
    "q=a",
    `q=${"x".repeat(101)}`,
    "from=2026-02-30",
    "from=2026-02-01&to=2026-01-01",
    "from=2020-01-01&to=2026-01-01",
    "productKind=CAR",
    "paymentState=PAID",
    "bookingStatus=confirmed;--",
    "eventId=../../x"
  ]) {
    assert.throws(() => p(bad), Error, bad);
  }
});

test("CSV guard neutralises formulas but keeps phone numbers", () => {
  assert.equal(csvCell("=1+1"), `"'=1+1"`);
  assert.equal(csvCell("@SUM(A1)"), `"'@SUM(A1)"`);
  assert.equal(csvCell("+919876500001"), `"+919876500001"`);
  assert.equal(csvCell('a"b'), `"a""b"`);
});

test("search matches phones only for phone-shaped queries", () => {
  assert.equal(phoneSearchDigits("+91 98765-00001"), "919876500001");
  assert.equal(phoneSearchDigits("(0001)"), "0001");
  assert.equal(phoneSearchDigits("123"), null, "under 4 digits");
  assert.equal(phoneSearchDigits("E2E CRM 4f1234 Awaiting"), null, "names with digits are not phone searches");
  assert.equal(phoneSearchDigits("Table 2024 VIP"), null);
});
