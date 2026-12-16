/**
 * WhatsApp Catalog checkout: pure parsing, policy and copy. No database, no network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as copy from "../src/lib/waCommerce/copy.ts";
import {
  describeCartProblems,
  detectFaq,
  extractInboundMessages,
  extractUtr,
  looksLikePaymentClaimWithoutUtr,
  minimumAgeFromLimit,
  parseAge,
  parseCity,
  parseCommand,
  parseGender,
  validateCartLines
} from "../src/lib/waCommerce/parse.ts";
import { commerceAllowlist, isCommerceAutomationEnabled, isCommerceContactAllowed } from "../src/lib/waCommerce/policy.ts";

const orderPayload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "waba",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { phone_number_id: "100000000000001" },
            contacts: [{ profile: { name: "Asha" }, wa_id: "919800000001", user_id: "IN.111" }],
            messages: [
              {
                from: "919800000001",
                from_user_id: "IN.111",
                id: "wamid.ORDER1",
                timestamp: "1765860000",
                type: "order",
                order: {
                  catalog_id: "cat1",
                  text: "",
                  product_items: [
                    { product_retailer_id: "ga", quantity: 2, item_price: 499, currency: "INR" },
                    { product_retailer_id: "vip", quantity: "1", item_price: "1500", currency: "inr" }
                  ]
                }
              }
            ]
          }
        },
        { field: "account_update", value: { messages: [{ id: "x", from: "1", type: "text", text: { body: "hi" } }] } }
      ]
    }
  ]
};

test("order webhook: cart lines, BSUID contact key and profile name are extracted", () => {
  const [m, ...rest] = extractInboundMessages(orderPayload);
  assert.equal(rest.length, 0, "non-messages fields are ignored");
  assert.equal(m!.id, "wamid.ORDER1");
  assert.equal(m!.contactKey, "IN.111", "BSUID is the stable key");
  assert.equal(m!.fromPhone, "+919800000001");
  assert.equal(m!.profileName, "Asha");
  assert.equal(m!.type, "order");
  assert.equal(m!.order!.catalogId, "cat1");
  assert.deepEqual(m!.order!.items, [
    { retailerId: "ga", quantity: 2, itemPrice: 499, currency: "INR" },
    { retailerId: "vip", quantity: 1, itemPrice: 1500, currency: "INR" }
  ]);
});

test("username users without a phone number are keyed by BSUID", () => {
  const [m] = extractInboundMessages({
    entry: [{ changes: [{ field: "messages", value: { contacts: [{ user_id: "US.9", profile: { name: "U" } }], messages: [{ id: "w1", from_user_id: "US.9", type: "text", text: { body: "hi" }, timestamp: "1" }] } }] }]
  });
  assert.equal(m!.contactKey, "US.9");
  assert.equal(m!.fromPhone, null);
  assert.equal(m!.text, "hi");
});

test("age, gender and city parsing", () => {
  assert.equal(parseAge("24"), 24);
  assert.equal(parseAge("I am 19 years old"), 19);
  assert.equal(parseAge("age: 31"), 31);
  assert.equal(parseAge("twenty"), null);
  assert.equal(parseAge("0"), null);
  assert.equal(parseAge("150"), null);
  assert.equal(parseAge("what is the price"), null);

  assert.equal(parseGender("1"), "WOMAN");
  assert.equal(parseGender("1) Woman"), "WOMAN");
  assert.equal(parseGender("male"), "MAN");
  assert.equal(parseGender("3"), "NON_BINARY");
  assert.equal(parseGender("prefer not to say"), "PREFER_NOT_TO_SAY");
  assert.equal(parseGender("where is the venue?"), null);

  assert.equal(parseCity("Bengaluru"), "Bengaluru");
  assert.equal(parseCity("  new delhi "), "new delhi");
  assert.equal(parseCity("x"), null);
  assert.equal(parseCity("123456789012"), null);
  assert.equal(parseCity("STOP"), null);
});

test("event age limits", () => {
  assert.equal(minimumAgeFromLimit("18+ yrs"), 18);
  assert.equal(minimumAgeFromLimit("21+"), 21);
  assert.equal(minimumAgeFromLimit("All ages"), null);
  assert.equal(minimumAgeFromLimit(undefined), null);
});

test("UTR extraction never treats an age or a vague claim as a payment reference", () => {
  assert.equal(extractUtr("paid, utr 412345678901"), "412345678901");
  assert.equal(extractUtr("UTR: AXIS1234567"), "AXIS1234567");
  assert.equal(extractUtr("24"), null);
  assert.equal(extractUtr("I paid"), null);
  assert.equal(looksLikePaymentClaimWithoutUtr("I have paid"), true);
  assert.equal(looksLikePaymentClaimWithoutUtr("where is the venue"), false);
});

test("commands and questions", () => {
  assert.equal(parseCommand("stop"), "STOP");
  assert.equal(parseCommand("Unsubscribe"), "STOP");
  assert.equal(parseCommand("START"), "START");
  assert.equal(parseCommand("cancel"), "CANCEL");
  assert.equal(parseCommand("NEW"), "NEW");
  assert.equal(parseCommand("stop the music"), null, "only exact commands");

  assert.deepEqual(detectFaq("what is the price?")?.intents, ["PRICE"]);
  assert.ok(detectFaq("where is the venue")?.intents.includes("VENUE"));
  assert.ok(detectFaq("is there VIP?")?.intents.includes("VIP"));
  const unknown = detectFaq("can I bring my dog?");
  assert.ok(unknown?.unknownQuestion, "unknown questions are flagged for a human");
  assert.equal(detectFaq("Bengaluru"), null);
});

test("feature flag defaults OFF; allowlist fails closed outside production", () => {
  assert.equal(isCommerceAutomationEnabled({}), false);
  assert.equal(isCommerceAutomationEnabled({ WHATSAPP_COMMERCE_AUTOMATION_ENABLED: "TRUE" }), true);
  assert.equal(isCommerceAutomationEnabled({ WHATSAPP_COMMERCE_AUTOMATION_ENABLED: "1" }), false);

  const env = { WHATSAPP_COMMERCE_TEST_ALLOWLIST: "+91 98000 00001, 919800000002 ,IN.777" };
  assert.deepEqual([...commerceAllowlist(env)].sort(), ["+919800000001", "+919800000002", "IN.777"]);
  assert.equal(isCommerceContactAllowed({ phone: "+919800000001" }, env), true);
  assert.equal(isCommerceContactAllowed({ userId: "IN.777", phone: null }, env), true);
  assert.equal(isCommerceContactAllowed({ phone: "+919811111111", userId: "IN.1" }, env), false);

  const prev = { NIGHTLIFEZ_ENV: process.env.NIGHTLIFEZ_ENV, VERCEL_ENV: process.env.VERCEL_ENV };
  try {
    process.env.VERCEL_ENV = "preview";
    assert.equal(isCommerceContactAllowed({ phone: "+919811111111" }, {}), false, "empty allowlist = nobody outside production");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("customer copy: consent notice before data, no payment link, no QR data", () => {
  const accepted = copy.cartAccepted("summary");
  assert.match(accepted, /age/);
  assert.match(accepted, /gender/);
  assert.match(accepted, /city/);
  assert.match(accepted, /never printed on the pass or in any link/);
  assert.doesNotMatch(accepted, /name/i, "never asks for the name");
  const pay = copy.paymentInstructions({ totalInr: 1068, payeeName: "Org", upiId: "org@okaxis", referenceCode: "NLZ-AB12", holdMinutes: 5, organiserNote: null });
  assert.match(pay, /₹1,068/);
  assert.match(pay, /NLZ-AB12/);
  assert.match(pay, /UTR/);
  assert.doesNotMatch(pay, /upi:\/\//, "no prefilled UPI intent links");
  assert.doesNotMatch(copy.claimReceived("8901"), /payment (is |has been )?(confirmed|verified)|booking confirmed/i, "a UTR is never called a confirmed payment");
});

test("webhook route verifies the signature on the raw body before parsing or storing", () => {
  const src = readFileSync(new URL("../src/app/api/webhooks/whatsapp/route.ts", import.meta.url), "utf8");
  const post = src.slice(src.indexOf("export async function POST"));
  const verify = post.indexOf("verifyMetaWebhookSignature(rawBody");
  assert.ok(verify > 0);
  assert.ok(post.indexOf("request.text()") < verify, "raw text read first");
  assert.ok(verify < post.indexOf("JSON.parse"), "verified before parsing");
  assert.ok(verify < post.indexOf("ingestCommerceWebhook"), "verified before storing");
  assert.match(post, /status: 401/);
  assert.match(post, /status: 503/, "storage failure asks Meta to retry");
  assert.match(src, /export async function GET/, "GET verification preserved");
});

test("cart lines: nothing is dropped, nothing is defaulted, every bad line is named", () => {
  const [m] = extractInboundMessages({
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              messages: [
                {
                  id: "wamid.MIXED",
                  from: "919800000001",
                  type: "order",
                  timestamp: "1",
                  order: {
                    catalog_id: "cat1",
                    product_items: [
                      { product_retailer_id: "ga", quantity: 2, item_price: 499, currency: "INR" },
                      { product_retailer_id: "  ", quantity: 1, item_price: 499, currency: "INR" },
                      { product_retailer_id: "vip", quantity: "2.5", item_price: 1500, currency: "INR" },
                      { product_retailer_id: "ga", quantity: 1, item_price: "", currency: "INR" },
                      { product_retailer_id: "ga", quantity: 1, item_price: 499 },
                      "not-an-object"
                    ]
                  }
                }
              ]
            }
          }
        ]
      }
    ]
  });
  const items = m!.order!.items;
  assert.equal(items.length, 6, "malformed lines are kept, not silently discarded");
  assert.equal(items[1]!.retailerId, "", "blank retailer ID stays blank");
  assert.ok(Number.isNaN(items[2]!.quantity), "fractional quantity is invalid");
  assert.equal(items[3]!.itemPrice, null, "blank price is missing, not 0");
  assert.equal(items[4]!.currency, null, "missing currency is not assumed INR");

  const problems = validateCartLines(items);
  assert.deepEqual(
    problems.map((p) => [p.line, p.problem]),
    [
      [2, "MISSING_RETAILER_ID"],
      [3, "INVALID_QUANTITY"],
      [4, "MISSING_OR_INVALID_PRICE"],
      [5, "CURRENCY_NOT_INR"],
      [6, "MISSING_RETAILER_ID"],
      [6, "INVALID_QUANTITY"],
      [6, "MISSING_OR_INVALID_PRICE"],
      [6, "CURRENCY_NOT_INR"]
    ]
  );
  assert.match(describeCartProblems(problems), /line 3 \(vip\): INVALID_QUANTITY/);
  assert.deepEqual(validateCartLines([items[0]!]), [], "a clean line passes");

  const odd = validateCartLines([
    { retailerId: "ga", quantity: 0, itemPrice: 499, currency: "INR" },
    { retailerId: "ga", quantity: 11, itemPrice: 499, currency: "INR" },
    { retailerId: "ga", quantity: 1, itemPrice: Number.POSITIVE_INFINITY, currency: "INR" },
    { retailerId: "ga", quantity: 1, itemPrice: 499, currency: "USD" }
  ]);
  assert.deepEqual(odd.map((p) => p.problem), ["INVALID_QUANTITY", "INVALID_QUANTITY", "MISSING_OR_INVALID_PRICE", "CURRENCY_NOT_INR"]);
});

test("delivery outcomes: only an explicit 4xx is a definite rejection", async () => {
  const { classifyProviderResponse } = await import("../src/lib/outboxRecovery.ts");
  assert.equal(classifyProviderResponse(200, { messages: [{ id: "wamid.1" }] }), "ACCEPTED");
  assert.equal(classifyProviderResponse(200, {}), "UNCERTAIN", "2xx without a message ID");
  assert.equal(classifyProviderResponse(400, { error: { code: 131009 } }), "REJECTED");
  assert.equal(classifyProviderResponse(429, { error: { code: 130429 } }), "REJECTED");
  assert.equal(classifyProviderResponse(400, null), "UNCERTAIN", "4xx without Meta's error body");
  assert.equal(classifyProviderResponse(408, { error: {} }), "UNCERTAIN", "request timeout");
  assert.equal(classifyProviderResponse(500, { error: { code: 131000 } }), "UNCERTAIN");
  assert.equal(classifyProviderResponse(null, null), "UNCERTAIN", "no response at all");
});
