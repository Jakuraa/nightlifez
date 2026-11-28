import test from "node:test";
import assert from "node:assert/strict";
import { Fast2SmsOtpProvider, getSmsOtpProvider } from "../src/lib/smsProvider.ts";

const ENV_KEYS = [
  "VERCEL_ENV",
  "NIGHTLIFEZ_SMS_PROVIDER",
  "FAST2SMS_API_KEY",
  "FAST2SMS_OTP_ID"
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

function configureFast2Sms(): void {
  process.env.VERCEL_ENV = "production";
  process.env.NIGHTLIFEZ_SMS_PROVIDER = "fast2sms";
  process.env.FAST2SMS_API_KEY = "test-api-key-not-a-real-credential";
  process.env.FAST2SMS_OTP_ID = "0f6b92c4e8";
}

test("Fast2SMS adapter sends the existing NIGHTLIFEZ OTP through the SMS Smart OTP template", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;
  let requestUrl = "";
  let requestInit: RequestInit | undefined;

  try {
    configureFast2Sms();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({
        return: true,
        status_code: 200,
        request_id: "req_fast2sms_123",
        message: "OTP sent successfully"
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const provider = new Fast2SmsOtpProvider();
    const result = await provider.sendOtp({
      phone: "+919876500001",
      code: "482913",
      ttlSeconds: 300,
      requestId: "nightlifez_request_123"
    });

    assert.equal(requestUrl, "https://www.fast2sms.com/dev/otp/send");
    assert.equal(requestInit?.method, "POST");
    const headers = new Headers(requestInit?.headers);
    assert.equal(headers.get("authorization"), "test-api-key-not-a-real-credential");
    assert.equal(headers.get("content-type"), "application/json");

    const payload = JSON.parse(String(requestInit?.body)) as Record<string, unknown>;
    assert.deepEqual(payload, {
      mobile: "9876500001",
      otp_id: "0f6b92c4e8",
      otp: "482913",
      otp_length: 6,
      otp_expiry: 5
    });
    assert.equal(result.provider, "fast2sms");
    assert.equal(result.providerMessageId, "req_fast2sms_123");
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("Fast2SMS rejects non-Indian numbers and invalid OTP values before making a network request", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    configureFast2Sms();
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const provider = new Fast2SmsOtpProvider();
    await assert.rejects(
      () => provider.sendOtp({
        phone: "+447700900077",
        code: "482913",
        ttlSeconds: 300,
        requestId: "r1"
      }),
      /Indian \+91 mobile numbers only/
    );
    await assert.rejects(
      () => provider.sendOtp({
        phone: "+919876500001",
        code: "12AB",
        ttlSeconds: 300,
        requestId: "r2"
      }),
      /4 to 10 digits/
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("Fast2SMS treats provider-level rejection as failed delivery even on HTTP 200", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;

  try {
    configureFast2Sms();
    globalThis.fetch = (async () => new Response(JSON.stringify({
      return: false,
      status_code: 997,
      message: "KYC incomplete"
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;

    const provider = new Fast2SmsOtpProvider();
    await assert.rejects(
      () => provider.sendOtp({
        phone: "+919876500001",
        code: "482913",
        ttlSeconds: 300,
        requestId: "r3"
      }),
      /Fast2SMS OTP delivery failed.*provider code 997/
    );
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("production provider selection supports Fast2SMS and refuses incomplete configuration", () => {
  const previousEnv = saveEnv();
  try {
    process.env.VERCEL_ENV = "production";
    process.env.NIGHTLIFEZ_SMS_PROVIDER = "fast2sms";
    delete process.env.FAST2SMS_API_KEY;
    delete process.env.FAST2SMS_OTP_ID;
    assert.throws(() => getSmsOtpProvider(), /FAST2SMS_API_KEY/);

    configureFast2Sms();
    assert.equal(getSmsOtpProvider().name, "fast2sms");
  } finally {
    restoreEnv(previousEnv);
  }
});
