# NIGHTLIFEZ Production WhatsApp OTP — Meta Cloud API

This ports the earlier NIGHTLIFEZ WhatsApp authentication sender into the current Next.js application. It uses the existing Meta WhatsApp Cloud API template and the current app's OTP challenge service. NIGHTLIFEZ still generates and verifies the six-digit code locally; Meta only delivers the message.

## Existing Meta template shown in WhatsApp Manager

- Template: `nightlifez_auth_otp`
- Language: `en_US` (English (US))
- Category: Authentication
- Button: Copy code
- Screenshot status: Active — Quality pending

The send payload passes the same OTP as both the body variable and the Copy code button variable. This is the documented Meta format for copy-code authentication templates. See [Meta's WhatsApp Business Platform collection](https://www.postman.com/meta/whatsapp-business-platform/request/6vkv46u/create-authentication-template-w-otp-copy-code-button) and [Graph API WhatsApp message-template reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-hsm/).

## Vercel Production variables

Set these on the `nightlifez` project, Production environment:

| Variable | Value | Storage |
| --- | --- | --- |
| `NIGHTLIFEZ_SMS_PROVIDER` | `whatsapp` | Plain value |
| `WHATSAPP_ENABLED` | `true` | Plain value |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone Number ID from Meta WhatsApp API Setup | Plain value or Sensitive |
| `WHATSAPP_ACCESS_TOKEN` | Meta system-user/permanent access token with WhatsApp messaging permission | Sensitive |
| `WHATSAPP_API_VERSION` | `v27.0` | Plain value; optional, defaults to `v27.0` |
| `WHATSAPP_OTP_TEMPLATE_NAME` | `nightlifez_auth_otp` | Plain value; optional |
| `WHATSAPP_OTP_TEMPLATE_LANGUAGE` | `en_US` | Plain value; optional |
| `WHATSAPP_OTP_BUTTON_TYPE` | `copy_code` | Plain value; optional |

The legacy `nightlifezapiadmin` token variable is accepted only as a migration fallback. Prefer `WHATSAPP_ACCESS_TOKEN` and do not expose either token to the client.

## Runtime behaviour

- `NIGHTLIFEZ_SMS_PROVIDER=whatsapp` explicitly selects Meta WhatsApp Cloud API in Production.
- `WHATSAPP_ENABLED=true`, a Phone Number ID and an access token are required. Missing configuration fails closed.
- Preview and local environments continue to use the mock provider unless `NIGHTLIFEZ_ALLOW_REAL_SMS_IN_PREVIEW=true` is deliberately enabled.
- WhatsApp is not an automatic fallback for Fast2SMS, Twilio or the SMS webhook. Select exactly one provider.
- No inbound WhatsApp webhook is required for this OTP send-and-verify flow; delivery receipts are not used by the current authentication implementation.
- The existing OTP expiry, resend cooldown, attempt limit and local HMAC verification stay unchanged.

## Before enabling Production

1. Confirm the Meta template is still Active for the intended recipient locale and that its current Quality status allows sending.
2. Add the Phone Number ID and token securely to Vercel Production; do not paste secrets into chat or source code.
3. Verify the configured language code exactly matches the template in WhatsApp Manager (`en_US` for the screenshot shown).
4. Test a single OTP to an owner-controlled WhatsApp number and confirm the Copy code button appears.
5. Complete login with the delivered code; then verify resend limits, expiry, wrong-code rejection and rate limits.
6. Deploy only after the account credentials and template pass the controlled test. Do not send bulk or marketing messages through the OTP template.
