import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppOtpTemplatePayload,
  getSmsOtpProvider,
  MockSmsOtpProvider,
  WhatsAppCloudOtpProvider
} from "../src/lib/smsProvider.ts";

const ENV_KEYS = [
  "VERCEL_ENV",
  "NIGHTLIFEZ_SMS_PROVIDER",
  "NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW",
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "nightlifezapiadmin",
  "WHATSAPP_API_VERSION",
  "WHATSAPP_OTP_TEMPLATE_NAME",
  "WHATSAPP_OTP_TEMPLATE_LANGUAGE",
  "WHATSAPP_OTP_BUTTON_TYPE"
] as const;

type SavedEnv = Record<string, string | undefined>;

function saveEnv(): SavedEnv {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(previous: SavedEnv): void {
  for (const key of ENV_KEYS) {
    const value = previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function configureWhatsApp(): void {
  process.env.VERCEL_ENV = "production";
  process.env.NIGHTLIFEZ_SMS_PROVIDER = "whatsapp";
  process.env.WHATSAPP_ENABLED = "true";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789012345";
  process.env.WHATSAPP_ACCESS_TOKEN = "test-meta-access-token-not-a-real-credential";
  process.env.WHATSAPP_API_VERSION = "v27.0";
  process.env.WHATSAPP_OTP_TEMPLATE_NAME = "nightlifez_auth_otp";
  process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE = "en_US";
  process.env.WHATSAPP_OTP_BUTTON_TYPE = "copy_code";
}

test("WhatsApp authentication payload matches NIGHTLIFEZ copy-code template", () => {
  const payload = buildWhatsAppOtpTemplatePayload({
    phone: "+919876500001",
    code: "482913"
  }) as {
    messaging_product: string;
    recipient_type: string;
    to: string;
    type: string;
    template: {
      name: string;
      language: { code: string };
      components: Array<Record<string, unknown>>;
    };
  };

  assert.equal(payload.messaging_product, "whatsapp");
  assert.equal(payload.recipient_type, "individual");
  assert.equal(payload.to, "919876500001");
  assert.equal(payload.type, "template");
  assert.equal(payload.template.name, "nightlifez_auth_otp");
  assert.equal(payload.template.language.code, "en_US");
  assert.deepEqual(payload.template.components, [
    { type: "body", parameters: [{ type: "text", text: "482913" }] },
    {
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: "482913" }]
    }
  ]);
});

test("WhatsApp provider sends the OTP through Meta Cloud API and returns its message ID", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;
  let requestUrl = "";
  let requestInit: RequestInit | undefined;

  try {
    configureWhatsApp();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({
        messaging_product: "whatsapp",
        messages: [{ id: "wamid.test_123" }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const provider = new WhatsAppCloudOtpProvider();
    const result = await provider.sendOtp({
      phone: "+919876500001",
      code: "482913",
      ttlSeconds: 300,
      requestId: "nightlifez_request_123"
    });

    assert.equal(requestUrl, "https://graph.facebook.com/v27.0/123456789012345/messages");
    assert.equal(requestInit?.method, "POST");
    const headers = new Headers(requestInit?.headers);
    assert.equal(headers.get("authorization"), "Bearer test-meta-access-token-not-a-real-credential");
    const body = JSON.parse(String(requestInit?.body));
    assert.equal(body.messaging_product, "whatsapp");
    assert.equal(body.to, "919876500001");
    assert.equal(body.template.name, "nightlifez_auth_otp");
    assert.equal(body.template.language.code, "en_US");
    assert.equal(body.template.components[0].parameters[0].text, "482913");
    assert.equal(body.template.components[1].sub_type, "url");
    assert.equal(body.template.components[1].parameters[0].text, "482913");
    assert.deepEqual(result, { provider: "whatsapp", providerMessageId: "wamid.test_123" });
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("WhatsApp delivery rejects provider errors without returning Meta's raw error message", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;

  try {
    configureWhatsApp();
    globalThis.fetch = (async () => new Response(JSON.stringify({
      error: { code: 132000, message: "private provider diagnostic" }
    }), { status: 400 })) as typeof fetch;

    const provider = new WhatsAppCloudOtpProvider();
    await assert.rejects(
      () => provider.sendOtp({
        phone: "+919876500001",
        code: "482913",
        ttlSeconds: 300,
        requestId: "nightlifez_request_123"
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /HTTP 400, code 132000/);
        assert.doesNotMatch(error.message, /private provider diagnostic|access-token/i);
        return true;
      }
    );
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("WhatsApp provider validates configuration and message data before sending", async () => {
  const previousEnv = saveEnv();
  const previousFetch = globalThis.fetch;
  let fetchCalled = false;

  try {
    configureWhatsApp();
    delete process.env.WHATSAPP_ENABLED;
    assert.throws(() => new WhatsAppCloudOtpProvider(), /WHATSAPP_ENABLED=true/);

    configureWhatsApp();
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const provider = new WhatsAppCloudOtpProvider();
    await assert.rejects(() => provider.sendOtp({
      phone: "9876500001",
      code: "482913",
      ttlSeconds: 300,
      requestId: "invalid-phone"
    }), /E.164/);
    await assert.rejects(() => provider.sendOtp({
      phone: "+919876500001",
      code: "not-six-digits",
      ttlSeconds: 300,
      requestId: "invalid-code"
    }), /six digits/);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = previousFetch;
    restoreEnv(previousEnv);
  }
});

test("Production can explicitly select WhatsApp, while Preview remains mock by default", () => {
  const previousEnv = saveEnv();
  try {
    configureWhatsApp();
    assert.ok(getSmsOtpProvider() instanceof WhatsAppCloudOtpProvider);

    process.env.VERCEL_ENV = "preview";
    delete process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW;
    assert.ok(getSmsOtpProvider() instanceof MockSmsOtpProvider);
  } finally {
    restoreEnv(previousEnv);
  }
});
