import crypto from "node:crypto";
import { isNonProductionEnvironment, isProductionRuntime } from "./runtimeEnv.ts";

export { isNonProductionEnvironment, isProductionRuntime };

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

/**
 * Official Meta WhatsApp Business Cloud API OTP provider only.
 * SMS providers (Twilio, Fast2SMS, SMS webhook) are permanently removed.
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

export function getSmsOtpProvider(): SmsOtpProvider {
  const configured = (process.env.NIGHTLIFEZ_SMS_PROVIDER || "").trim().toLowerCase();
  if (configured === "twilio" || configured === "fast2sms" || configured === "webhook" || configured === "sms") {
    throw new Error(
      "SMS OTP is permanently disabled. NIGHTLIFEZ uses WhatsApp OTP via official Meta WhatsApp Business Cloud API only."
    );
  }

  if (isProductionRuntime()) {
    if (configured === "whatsapp" || process.env.WHATSAPP_ENABLED === "true") {
      return new WhatsAppCloudOtpProvider();
    }
    throw new Error(
      "Production WhatsApp OTP provider is not configured. Set WHATSAPP_ENABLED=true, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_ACCESS_TOKEN."
    );
  }

  // Non-production (local / preview / isolated demo): never send real messages unless explicitly enabled.
  if (
    (configured === "whatsapp" || process.env.WHATSAPP_ENABLED === "true") &&
    process.env.NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW === "true"
  ) {
    return new WhatsAppCloudOtpProvider();
  }
  return new MockSmsOtpProvider();
}

export const getWhatsAppOtpProvider = getSmsOtpProvider;
