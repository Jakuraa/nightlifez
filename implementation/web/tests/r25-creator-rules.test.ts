/** R2.5 creator programme: pure rules (no database). */
import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateOfferDiscount,
  computeCreatorCommissionInr,
  computeCreatorPayableAt,
  creatorCommissionState,
  indianFinancialYear,
  maskCreatorBuyer,
  resolveCreatorCommissionTerms,
  tdsWarningFor,
  upsertCampaignSchema,
  validateCreatorHandle
} from "@nightlifez/shared";

test("handles: a-z 0-9 _ -, 3 to 30 characters, reserved words blocked, normalised to lower case", () => {
  for (const ok of ["abc", "priya_k", "dj-nova", "a1b2c3", "x".repeat(30), "Priya_K", "  nova  "]) {
    assert.equal(validateCreatorHandle(ok).ok, true, ok);
  }
  assert.deepEqual(validateCreatorHandle("Priya_K"), { ok: true, handle: "priya_k" });
  for (const bad of ["ab", "x".repeat(31), "priya k", "priya.k", "prïya", "../etc", "a/b", "", "admin", "Support", "nightlifez", "r", 42, null]) {
    assert.equal(validateCreatorHandle(bad).ok, false, String(bad));
  }
  assert.match((validateCreatorHandle("admin") as { error: string }).error, /reserved/);
});

test("commission terms: the creator override beats the campaign; no campaign rate means the legacy rule", () => {
  const campaign = { commissionMode: "PERCENTAGE" as const, commissionValue: 10 };
  assert.deepEqual(resolveCreatorCommissionTerms({ campaign, creatorOverride: null }), { mode: "PERCENTAGE", value: 10, source: "CAMPAIGN" });
  assert.deepEqual(
    resolveCreatorCommissionTerms({ campaign, creatorOverride: { commissionMode: "FLAT", commissionValue: 75 } }),
    { mode: "FLAT", value: 75, source: "CREATOR_OVERRIDE" }
  );
  assert.deepEqual(
    resolveCreatorCommissionTerms({ campaign, creatorOverride: { commissionMode: null, commissionValue: null } }),
    { mode: "PERCENTAGE", value: 10, source: "CAMPAIGN" }
  );
  assert.equal(resolveCreatorCommissionTerms({ campaign: { commissionMode: null, commissionValue: null }, creatorOverride: { commissionMode: "FLAT", commissionValue: 5 } }), null);
  assert.equal(resolveCreatorCommissionTerms({ campaign: null, creatorOverride: null }), null);
  assert.equal(computeCreatorCommissionInr({ mode: "PERCENTAGE", value: 10 }, 900), 90);
  assert.equal(computeCreatorCommissionInr({ mode: "PERCENTAGE", value: 15 }, 333), 50);
  assert.equal(computeCreatorCommissionInr({ mode: "FLAT", value: 75 }, 900), 75);
  assert.equal(computeCreatorCommissionInr({ mode: "PERCENTAGE", value: 10 }, -5), 0);
});

test("held -> payable: 48h after the event ends, or after verification if that is later or there is no event", () => {
  const verifiedAt = new Date("2026-12-10T10:00:00.000Z");
  const eventEndsAt = new Date("2026-12-12T21:00:00.000Z");
  assert.equal(computeCreatorPayableAt({ verifiedAt, eventEndsAt }).toISOString(), "2026-12-14T21:00:00.000Z");
  assert.equal(computeCreatorPayableAt({ verifiedAt, eventEndsAt, holdHours: 0 }).toISOString(), "2026-12-12T21:00:00.000Z");
  assert.equal(
    computeCreatorPayableAt({ verifiedAt: new Date("2026-12-20T00:00:00.000Z"), eventEndsAt }).toISOString(),
    "2026-12-22T00:00:00.000Z",
    "verified after the event: the window runs from verification"
  );
  assert.equal(computeCreatorPayableAt({ verifiedAt, eventEndsAt: null }).toISOString(), "2026-12-12T10:00:00.000Z", "a pass");
});

test("commission state machine as the creator sees it", () => {
  const at = new Date("2026-12-13T12:00:00.000Z");
  const anchor = "2026-12-12T21:00:00.000Z";
  const eligible = "2026-12-14T21:00:00.000Z";
  assert.equal(creatorCommissionState({ status: "ON_HOLD", eligibleAt: eligible, holdAnchorAt: anchor }, new Date("2026-12-11T00:00:00Z")), "earned");
  assert.equal(creatorCommissionState({ status: "ON_HOLD", eligibleAt: eligible, holdAnchorAt: anchor }, at), "held");
  assert.equal(creatorCommissionState({ status: "ON_HOLD", eligibleAt: eligible, holdAnchorAt: anchor }, new Date("2026-12-15T00:00:00Z")), "payable");
  assert.equal(creatorCommissionState({ status: "ELIGIBLE", eligibleAt: eligible, holdAnchorAt: anchor }, at), "payable");
  assert.equal(creatorCommissionState({ status: "PAID", eligibleAt: eligible }, at), "paid");
  assert.equal(creatorCommissionState({ status: "REVERSED", eligibleAt: null }, at), "reversed");
  assert.equal(creatorCommissionState({ status: "NON_PAYABLE_DEMO", eligibleAt: null }, at), "reversed");
  assert.equal(creatorCommissionState({ status: "HELD_REVIEW", eligibleAt: eligible }, at), "review");
  assert.equal(creatorCommissionState({ status: "PENDING_PAYMENT", eligibleAt: null }, at), "pending");
  assert.equal(creatorCommissionState({ status: "ON_HOLD", eligibleAt: eligible, holdAnchorAt: null }, at), "held", "legacy rows");
});

test("buyer discount is capped at the ticket price and validated per campaign", () => {
  const base = { id: "o", eventId: "e", code: "C", title: "t", description: "d", maxDiscountInr: null, minOrderInr: 0, minQty: 1, expiresAt: "2099-01-01T00:00:00.000Z", isActive: true };
  assert.equal(evaluateOfferDiscount({ ...base, kind: "FLAT", discountValue: 5000 } as never, 500, 1, 500).discountInr, 500);
  assert.equal(evaluateOfferDiscount({ ...base, kind: "PERCENT_CAP", discountValue: 100 } as never, 800, 2, 400).discountInr, 800);
  assert.equal(evaluateOfferDiscount({ ...base, kind: "FLAT", discountValue: 0 } as never, 800, 2, 400).discountInr, 0);
  const camp = { organizationId: "o", name: "Camp", eventIds: ["e"], startsAt: "2026-12-01", endsAt: "2026-12-31" };
  assert.equal(upsertCampaignSchema.safeParse({ ...camp, discountMode: "PERCENT", discountValue: 101 }).success, false);
  assert.equal(upsertCampaignSchema.safeParse({ ...camp, commissionMode: "PERCENTAGE", commissionValue: 101 }).success, false);
  assert.equal(upsertCampaignSchema.safeParse({ ...camp, commissionMode: "FLAT" }).success, false, "a mode needs a value");
  assert.equal(upsertCampaignSchema.safeParse({ ...camp, slug: "Bad Slug" }).success, false);
  const parsed = upsertCampaignSchema.parse(camp);
  assert.equal(parsed.attributionWindowDays, 30);
  assert.equal(parsed.refundHoldHours, 48);
  assert.equal(parsed.discountMode, "NONE");
});

test("financial year (IST) and the TDS u/s 194H warning", () => {
  assert.equal(indianFinancialYear(new Date("2026-12-08T00:00:00Z")).label, "FY 2026-27");
  assert.equal(indianFinancialYear(new Date("2027-03-31T18:00:00Z")).label, "FY 2026-27", "23:30 IST on 31 March");
  assert.equal(indianFinancialYear(new Date("2027-03-31T18:30:00Z")).label, "FY 2027-28", "midnight IST on 1 April");
  assert.equal(indianFinancialYear(new Date("2026-12-08T00:00:00Z")).startsAt.toISOString(), "2026-03-31T18:30:00.000Z");
  assert.equal(tdsWarningFor(20000), null);
  assert.equal(tdsWarningFor(20001), "TDS u/s 194H may apply; check with your CA.");
});

test("buyer masking: first name and the last 2 phone digits only", () => {
  assert.equal(maskCreatorBuyer("Ravi Kumar Sharma", "+919876543242"), "Ravi ••42");
  assert.equal(maskCreatorBuyer("", "+919876543242"), "Buyer ••42");
  assert.equal(maskCreatorBuyer("<script>alert(1)</script>", null), "scriptalertscript", "markup stripped to letters");
  assert.equal(maskCreatorBuyer("Asha", null), "Asha");
});
