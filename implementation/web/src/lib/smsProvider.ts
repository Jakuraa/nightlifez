import crypto from "node:crypto";

export interface SmsOtpDeliveryParams {
  phone: string;
  code: string;
  ttlSeconds: number;
  requestId: string;
}

export interface SmsOtpDeliveryResult {
  provider: string;
  providerMessageId: string;
}

export interface SmsOtpProvider {
  readonly name: string;
  sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult>;
}

export function isProductionRuntime(): boolean {
  return process.env.VERCEL_ENV === "production";
}

export function isNonProductionEnvironment(): boolean {
  return !isProductionRuntime();
}

export interface SentMockOtpRecord {
  phone: string;
  code: string;
  requestId: string;
  sentAt: string;
}

declare global {
  var __nightlifezMockSmsLog: SentMockOtpRecord[] | undefined;
}

export function getMockSmsLog(): SentMockOtpRecord[] {
  if (!globalThis.__nightlifezMockSmsLog) {
    globalThis.__nightlifezMockSmsLog = [];
  }
  return globalThis.__nightlifezMockSmsLog;
}

export class MockSmsOtpProvider implements SmsOtpProvider {
  readonly name = "mock";

  async sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult> {
    if (isProductionRuntime()) {
      throw new Error("MockSmsOtpProvider cannot be used in production.");
    }
    const log = getMockSmsLog();
    log.unshift({
      phone: params.phone,
      code: params.code,
      requestId: params.requestId,
      sentAt: new Date().toISOString()
    });
    if (log.length > 50) {
      log.length = 50;
    }
    return {
      provider: this.name,
      providerMessageId: `mock_${crypto.randomUUID().slice(0, 12)}`
    };
  }
}

export class TwilioSmsOtpProvider implements SmsOtpProvider {
  readonly name = "twilio";
  private accountSid: string;
  private authToken: string;
  private fromNumber: string | undefined;
  private messagingServiceSid: string | undefined;

  constructor() {
    this.accountSid = process.env.TWILIO_ACCOUNT_SID ?? "";
    this.authToken = process.env.TWILIO_AUTH_TOKEN ?? "";
    this.fromNumber = process.env.TWILIO_FROM_NUMBER;
    this.messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;

    if (!this.accountSid || !this.authToken || (!this.fromNumber && !this.messagingServiceSid)) {
      throw new Error(
        "Twilio SMS provider requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID."
      );
    }
  }

  async sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult> {
    const minutes = Math.max(1, Math.round(params.ttlSeconds / 60));
    const body = new URLSearchParams({
      To: params.phone,
      Body: `Your NIGHTLIFEZ verification code is ${params.code}. Valid for ${minutes} minutes. Do not share this code.`
    });
    if (this.messagingServiceSid) {
      body.set("MessagingServiceSid", this.messagingServiceSid);
    } else if (this.fromNumber) {
      body.set("From", this.fromNumber);
    }

    const auth = Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64");
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "Twilio error");
      throw new Error(`SMS delivery failed (${res.status}): ${errText.slice(0, 120)}`);
    }
    const json = (await res.json()) as { sid?: string };
    return {
      provider: this.name,
      providerMessageId: json.sid ?? `twilio_${params.requestId}`
    };
  }
}


/**
 * Fast2SMS Smart OTP adapter.
 *
 * Provider adapters share the same NIGHTLIFEZ-generated OTP. Challenge hashing,
 * expiry, resend cooldown and attempt limits are enforced by otpService.ts.
 * WhatsApp and SMS are explicit choices; no cross-channel fallback is automatic.
 */
export interface WhatsAppOtpTemplatePayloadInput {
  phone: string;
  code: string;
  templateName?: string;
  language?: string;
  buttonType?: "copy_code" | "none";
}

/** Build the Meta Cloud API payload used by the earlier NIGHTLIFEZ site. */
export function buildWhatsAppOtpTemplatePayload({
  phone,
  code,
  templateName = "nightlifez_auth_otp",
  language = "en_US",
  buttonType = "copy_code"
}: WhatsAppOtpTemplatePayloadInput): Record<string, unknown> {
  const components: Array<Record<string, unknown>> = [
    {
      type: "body",
      parameters: [{ type: "text", text: code }]
    }
  ];

  // Meta represents the authentication COPY_CODE button as a URL button when sending.
  if (buttonType === "copy_code") {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: code }]
    });
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: phone.replace(/^\+/, ""),
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      components
    }
  };
}

/**
 * Official Meta WhatsApp Business Cloud API adapter. OTP generation, HMAC
 * verification, expiry, cooldown and attempt limits remain in otpService.ts.
 */
export class WhatsAppCloudOtpProvider implements SmsOtpProvider {
  readonly name = "whatsapp";
  private phoneNumberId: string;
  private accessToken: string;
  private apiVersion: string;
  private templateName: string;
  private templateLanguage: string;
  private buttonType: "copy_code" | "none";

  constructor() {
    if (process.env.WHATSAPP_ENABLED !== "true") {
      throw new Error("WhatsApp OTP is disabled. Set WHATSAPP_ENABLED=true to enable it.");
    }

    this.phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "";
    // Keep the legacy variable as a migration fallback; new deployments should use WHATSAPP_ACCESS_TOKEN.
    this.accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim()
      || process.env.nightlifezapiadmin?.trim()
      || "";
    this.apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || "v27.0";
    this.templateName = process.env.WHATSAPP_OTP_TEMPLATE_NAME?.trim() || "nightlifez_auth_otp";
    this.templateLanguage = process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE?.trim() || "en_US";
    const buttonType = process.env.WHATSAPP_OTP_BUTTON_TYPE?.trim().toLowerCase() || "copy_code";

    if (!this.phoneNumberId || !this.accessToken) {
      throw new Error("WhatsApp OTP requires WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.");
    }
    if (!/^v\d+\.\d+$/.test(this.apiVersion)) {
      throw new Error("WHATSAPP_API_VERSION must use the Meta Graph API version format, for example v27.0.");
    }
    if (!/^[a-z0-9_]{1,128}$/.test(this.templateName)) {
      throw new Error("WHATSAPP_OTP_TEMPLATE_NAME must be a valid WhatsApp template name.");
    }
    if (!/^[a-z]{2,3}(?:_[A-Z]{2,3})?$/.test(this.templateLanguage)) {
      throw new Error("WHATSAPP_OTP_TEMPLATE_LANGUAGE must be a valid language code such as en_US.");
    }
    if (buttonType !== "copy_code" && buttonType !== "none") {
      throw new Error("WHATSAPP_OTP_BUTTON_TYPE must be copy_code or none.");
    }
    this.buttonType = buttonType;
  }

  async sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult> {
    if (!/^\+[1-9]\d{7,14}$/.test(params.phone)) {
      throw new Error("WhatsApp OTP requires a valid international E.164 phone number.");
    }
    if (!/^\d{6}$/.test(params.code)) {
      throw new Error("WhatsApp OTP must contain exactly six digits.");
    }

    const url = `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`;
    const body = buildWhatsAppOtpTemplatePayload({
      phone: params.phone,
      code: params.code,
      templateName: this.templateName,
      language: this.templateLanguage,
      buttonType: this.buttonType
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000)
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError"
        ? "request timed out"
        : "network request failed";
      throw new Error(`Meta WhatsApp OTP delivery ${reason}.`);
    }

    const payload = await response.json().catch(() => null) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number };
    } | null;

    if (!response.ok) {
      const providerCode = typeof payload?.error?.code === "number" ? `, code ${payload.error.code}` : "";
      throw new Error(`Meta WhatsApp OTP delivery failed (HTTP ${response.status}${providerCode}).`);
    }

    const messageId = payload?.messages?.[0]?.id;
    if (!messageId) {
      throw new Error("Meta WhatsApp did not return a message ID for the OTP delivery.");
    }

    return { provider: this.name, providerMessageId: messageId };
  }
}

export class Fast2SmsOtpProvider implements SmsOtpProvider {
  readonly name = "fast2sms";
  private apiKey: string;
  private otpId: string;

  constructor() {
    this.apiKey = process.env.FAST2SMS_API_KEY ?? "";
    this.otpId = process.env.FAST2SMS_OTP_ID ?? "";
    if (!this.apiKey.trim() || !/^[a-f0-9]{10}$/i.test(this.otpId.trim())) {
      throw new Error(
        "Fast2SMS requires FAST2SMS_API_KEY and a valid 10-character FAST2SMS_OTP_ID for an approved SMS-only Smart OTP template."
      );
    }
    this.otpId = this.otpId.trim();
  }

  async sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult> {
    // Fast2SMS Smart OTP accepts Indian 10-digit mobile numbers only.
    // Do not silently strip country codes from non-Indian numbers.
    if (!/^\+91[6-9]\d{9}$/.test(params.phone)) {
      throw new Error("Fast2SMS Smart OTP currently supports Indian +91 mobile numbers only.");
    }
    if (!/^\d{4,10}$/.test(params.code)) {
      throw new Error("Fast2SMS OTP must contain 4 to 10 digits.");
    }

    const body = {
      mobile: params.phone.slice(3),
      otp_id: this.otpId,
      otp: params.code,
      otp_length: params.code.length,
      otp_expiry: Math.max(1, Math.min(10080, Math.ceil(params.ttlSeconds / 60)))
    };

    let response: Response;
    try {
      response = await fetch("https://www.fast2sms.com/dev/otp/send", {
        method: "POST",
        headers: {
          Authorization: this.apiKey,
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000)
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError"
        ? "request timed out"
        : "network request failed";
      throw new Error(`Fast2SMS OTP delivery ${reason}.`);
    }

    let payload: {
      return?: boolean;
      status_code?: number | string;
      request_id?: string;
    };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      throw new Error(`Fast2SMS returned an invalid response (HTTP ${response.status}).`);
    }

    if (!response.ok || payload.return !== true) {
      const providerCode = payload.status_code ? `, provider code ${String(payload.status_code).slice(0, 24)}` : "";
      throw new Error(`Fast2SMS OTP delivery failed (HTTP ${response.status}${providerCode}).`);
    }

    return {
      provider: this.name,
      providerMessageId: payload.request_id || `fast2sms_${params.requestId}`
    };
  }
}

export class WebhookSmsOtpProvider implements SmsOtpProvider {
  readonly name = "webhook";
  private webhookUrl: string;
  private webhookToken: string | undefined;

  constructor() {
    this.webhookUrl = process.env.SMS_WEBHOOK_URL ?? "";
    this.webhookToken = process.env.SMS_WEBHOOK_TOKEN;
    if (!this.webhookUrl) {
      throw new Error("Webhook SMS provider requires SMS_WEBHOOK_URL.");
    }
  }

  async sendOtp(params: SmsOtpDeliveryParams): Promise<SmsOtpDeliveryResult> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.webhookToken) {
      headers.Authorization = `Bearer ${this.webhookToken}`;
    }
    const res = await fetch(this.webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        phone: params.phone,
        code: params.code,
        ttlSeconds: params.ttlSeconds,
        requestId: params.requestId
      })
    });
    if (!res.ok) {
      throw new Error(`SMS webhook delivery failed (${res.status}).`);
    }
    return {
      provider: this.name,
      providerMessageId: `webhook_${params.requestId}`
    };
  }
}

export function getSmsOtpProvider(): SmsOtpProvider {
  const configured = (process.env.NIGHTLIFEZ_SMS_PROVIDER || "").trim().toLowerCase();

  if (isProductionRuntime()) {
    if (configured === "twilio") return new TwilioSmsOtpProvider();
    if (configured === "webhook") return new WebhookSmsOtpProvider();
    if (configured === "fast2sms") return new Fast2SmsOtpProvider();
    if (configured === "whatsapp") return new WhatsAppCloudOtpProvider();
    throw new Error(
      "Production OTP provider is not configured. Set NIGHTLIFEZ_SMS_PROVIDER=whatsapp, fast2sms, twilio, or webhook."
    );
  }

  // Non-production (local / Vercel preview): never send real messages unless explicitly forced.
  if (configured === "whatsapp" && process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW === "true") {
    return new WhatsAppCloudOtpProvider();
  }
  if (configured === "twilio" && process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW === "true") {
    return new TwilioSmsOtpProvider();
  }
  if (configured === "webhook" && process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW === "true") {
    return new WebhookSmsOtpProvider();
  }
  if (configured === "fast2sms" && process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW === "true") {
    return new Fast2SmsOtpProvider();
  }
  return new MockSmsOtpProvider();
}
