# NIGHTLIFEZ production OTP delivery setup

NIGHTLIFEZ generates each six-digit code and verifies it locally. The existing HMAC-backed challenge, five-minute expiry, resend cooldown, attempt limit and replay protection stay in `otpService.ts`. Choose one delivery provider explicitly; there is no automatic SMS/WhatsApp fallback.

## WhatsApp — existing NIGHTLIFEZ authentication template

For the existing Meta WhatsApp Cloud API template, follow [`specs/production-whatsapp-otp.md`](../specs/production-whatsapp-otp.md). Configure `NIGHTLIFEZ_SMS_PROVIDER=whatsapp` and the required `WHATSAPP_*` values as Sensitive variables where appropriate. The screenshot's template is `nightlifez_auth_otp`, English (US), with a Copy code button.

## SMS alternatives

- Fast2SMS Smart OTP: [`specs/production-sms-fast2sms.md`](../specs/production-sms-fast2sms.md)
- Twilio SMS: `NIGHTLIFEZ_SMS_PROVIDER=twilio` plus `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and a sender number or messaging service SID.
- Existing SMS webhook: `NIGHTLIFEZ_SMS_PROVIDER=webhook` plus `SMS_WEBHOOK_URL` and optional `SMS_WEBHOOK_TOKEN`. The URL must be an authenticated HTTPS endpoint that sends SMS only.

## Safe enablement checks

1. Configure credentials in the NIGHTLIFEZ Vercel project as server-side environment variables. Never commit them or place them in browser code.
2. Verify the selected provider and template using an owner-controlled test number before enabling Production traffic.
3. Verify invalid, expired, replayed and over-limit OTP attempts are rejected, and check the resend cooldown.
4. Confirm OTP values never appear in logs, analytics, URLs or client responses.
5. Keep preview delivery mocked unless a deliberate, temporary real-delivery test is required.
