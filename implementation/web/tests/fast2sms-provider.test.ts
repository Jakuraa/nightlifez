import test from "node:test";
import assert from "node:assert/strict";
import { getSmsOtpProvider, getWhatsAppOtpProvider } from "../src/lib/smsProvider.ts";

const ENV_KEYS = [
  "VERCEL_ENV",
  "NIGHTLIFEZ_SMS_PROVIDER",
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN"
] as const;

function saveEnv(): Record<string, string | undefined> {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(previous: Record<string, string | undefined>): void {
  for (const key of ENV_KEYS) {
    const value = previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test("SMS OTP providers (fast2sms, twilio, webhook, sms) are permanently rejected in both production and preview", () => {
  const previousEnv = saveEnv();
  try {
    for (const envMode of ["production", "preview"]) {
      process.env.VERCEL_ENV = envMode;
      for (const legacySms of ["fast2sms", "twilio", "webhook", "sms"]) {
        process.env.NIGHTLIFEZ_SMS_PROVIDER = legacySms;
        assert.throws(
          () => getSmsOtpProvider(),
          /SMS OTP is permanently disabled/i,
          `Expected ${legacySms} to be rejected in ${envMode}`
        );
        assert.throws(() => getWhatsAppOtpProvider(), /SMS OTP is permanently disabled/i);
      }
    }
  } finally {
    restoreEnv(previousEnv);
  }
});

test("Production uses WhatsApp Cloud API explicitly and never falls back to SMS", () => {
  const previousEnv = saveEnv();
  try {
    process.env.VERCEL_ENV = "production";
    delete process.env.NIGHTLIFEZ_SMS_PROVIDER;
    process.env.WHATSAPP_ENABLED = "true";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "1029384756";
    process.env.WHATSAPP_ACCESS_TOKEN = "meta-test-token";

    const provider = getWhatsAppOtpProvider();
    assert.equal(provider.name, "whatsapp");
  } finally {
    restoreEnv(previousEnv);
  }
});
