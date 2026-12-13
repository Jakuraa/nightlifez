#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCanonicalUpiCheckoutPayloads,
  buildUpiPaymentRequest,
  parseUpiPaymentUri
} from "../../shared/src/upi.ts";
import { buildP2mAndroidIntentUrl } from "../src/lib/upiLaunch.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const outPath = resolve(repoRoot, "local-artifacts/upi-intent-comparison-matrix.json");

const TEST_INPUT = {
  upiId: "biz.falcorco354@fbl",
  payeeName: "FALCOR COMMERCIAL PRIVATE LIMITED",
  amountInr: 1,
  referenceCode: "MEM-AFE91A"
};

const FALLBACK_URL = "https://nightlifez.com/checkout/pass/test-only#upi-app-unavailable";

const canonical = buildCanonicalUpiCheckoutPayloads(TEST_INPUT, {
  omitIntentTransactionNote: true
});

const variantA = buildUpiPaymentRequest(TEST_INPUT, { omitTransactionNote: false });
const variantB = canonical.intentRequest;

const matrix = {
  generatedAt: new Date().toISOString(),
  testOnly: true,
  noTransactionsInitiated: true,
  input: TEST_INPUT,
  variants: {
    A_EXISTING_BASELINE: {
      label: "Existing baseline (pa + pn + am + cu + tn)",
      flagState: {
        UPI_ONE_TAP_INTENT_ENABLED: true,
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: false,
        UPI_P2M_INTENT_CHECKOUT_ENABLED: false
      },
      upiUri: variantA.uri,
      androidIntentUri: buildP2mAndroidIntentUrl(variantA.uri, FALLBACK_URL),
      qrPayload: canonical.qrRequest.uri,
      qrMatchesIntentUpiUri: canonical.qrRequest.uri === variantA.uri,
      params: parseUpiPaymentUri(variantA.uri),
      includedKeys: Object.keys(parseUpiPaymentUri(variantA.uri)),
      missingKeys: ["tr", "tid", "mc", "mode", "orgid", "sign", "url", "mam", "purpose"]
    },
    B_DESCRIPTION_REMOVED: {
      label: "Description removed (pa + pn + am + cu; tn completely omitted)",
      flagState: {
        UPI_ONE_TAP_INTENT_ENABLED: true,
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: true,
        UPI_P2M_INTENT_CHECKOUT_ENABLED: false
      },
      upiUri: variantB.uri,
      androidIntentUri: buildP2mAndroidIntentUrl(variantB.uri, FALLBACK_URL),
      qrPayload: canonical.qrRequest.uri,
      qrRetainsNoteForFallback: true,
      params: parseUpiPaymentUri(variantB.uri),
      includedKeys: Object.keys(parseUpiPaymentUri(variantB.uri)),
      missingKeys: ["tn", "tr", "tid", "mc", "mode", "orgid", "sign", "url", "mam", "purpose"]
    },
    C_DESCRIPTION_REMOVED_WITH_TR: {
      label: "Description removed with unique transaction reference (tr)",
      supportedInStandardUpi: false,
      status: "DEFERRED_SEPARATE_BANK_APPROVED_EXPERIMENT",
      reason:
        "Standard one-tap builder (buildUpiPaymentRequest) intentionally excludes `tr`. In NIGHTLIFEZ, `tr` is only emitted by `buildUpiP2mIntentRequest` alongside `mc`, `mode=04`, and `purpose=00`, which requires acquiring-bank/PSP merchant onboarding and confirmed MCC. Not emitted without bank/PSP approval."
    }
  }
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(matrix, null, 2)}\n`, "utf8");
console.log(`Wrote ${outPath}`);
