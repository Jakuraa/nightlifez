# NIGHTLIFEZ production OTP delivery setup

NIGHTLIFEZ generates each six-digit code and verifies it locally. The existing HMAC-backed challenge, five-minute expiry, resend cooldown, attempt limit and replay protection stay in `otpService.ts`. Choose one delivery provider explicitly; there is no automatic SMS/WhatsApp fallback.

## WhatsApp — existing NIGHTLIFEZ authentication template

For the existing Meta WhatsApp Cloud API template, follow [`specs/production-whatsapp-otp.md`](../specs/production-whatsapp-otp.md). Configure `NIGHTLIFEZ_SMS_PROVIDER=whatsapp` and the required `WHATSAPP_*` values as Sensitive variables where appropriate. The screenshot's template is `nightlifez_auth_otp`, English (US), with a Copy code button.

## OTP delivery policy (WhatsApp Cloud API only)

NIGHTLIFEZ uses official Meta WhatsApp Cloud API delivery exclusively for OTP authentication. SMS providers (`twilio`, `fast2sms`, `webhook`, `sms`) are permanently disabled in runtime resolution and are never used as active or fallback transports. Configure `WHATSAPP_ENABLED=true` along with the required `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_OTP_TEMPLATE_NAME=nightlifez_auth_otp`, `WHATSAPP_OTP_TEMPLATE_LANGUAGE=en_US`, and `WHATSAPP_OTP_BUTTON_TYPE=copy_code`. Remove legacy `NIGHTLIFEZ_SMS_PROVIDER` and `SMS_WEBHOOK_TOKEN` environment variables from Vercel.

## Safe enablement checks

1. Configure credentials in the NIGHTLIFEZ Vercel project as server-side environment variables. Never commit them or place them in browser code.
2. Verify the selected provider and template using an owner-controlled test number before enabling Production traffic.
3. Verify invalid, expired, replayed and over-limit OTP attempts are rejected, and check the resend cooldown.
4. Confirm OTP values never appear in logs, analytics, URLs or client responses.
5. Keep preview delivery mocked unless a deliberate, temporary real-delivery test is required.
