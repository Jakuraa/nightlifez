# NIGHTLIFEZ production mobile SMS OTP setup

NIGHTLIFEZ production authentication uses **SMS OTP only**. WhatsApp OTP is not part of this release path.

## Recommended existing adapter: Twilio SMS

Set these environment variables on the NIGHTLIFEZ Vercel project. Store credentials as Sensitive/Encrypted variables; never commit them or paste them into source code.

Required:
- NIGHTLIFEZ_SMS_PROVIDER=twilio
- TWILIO_ACCOUNT_SID
- TWILIO_AUTH_TOKEN
- One of:
  - TWILIO_FROM_NUMBER
  - TWILIO_MESSAGING_SERVICE_SID

Set NIGHTLIFEZ_SMS_PROVIDER as a plain environment value. Set the Twilio credentials and sender configuration as Sensitive/Encrypted. Configure Preview first with a test sender and then Production with the approved production sender. Do not enable Production until the account can send SMS to the intended destination countries.

## Alternative: existing server-to-server SMS webhook adapter

Use only when a real SMS gateway endpoint is already operated and secured:
- NIGHTLIFEZ_SMS_PROVIDER=webhook
- SMS_WEBHOOK_URL
- SMS_WEBHOOK_TOKEN (optional bearer token)

The webhook must accept a JSON POST containing phone (E.164), code, ttlSeconds, and requestId, deliver the code via SMS, and return a 2xx status only after the provider accepts the message. It must use HTTPS, authenticate the caller, avoid logging OTP values, and enforce rate limits. Do not point this to a WhatsApp endpoint.

## Verification before launch

1. Verify that the configured account, sender and country route are approved for authentication SMS.
2. Request an OTP to an owner-controlled test phone from the Preview deployment and verify arrival.
3. Verify incorrect, expired, replayed and over-limit OTP attempts are rejected.
4. Verify resend cooldown and the maximum resend count.
5. Confirm OTP values never appear in application logs, analytics, URLs or client responses.
6. Configure the same tested provider settings in Vercel Production and trigger a fresh Production deployment.
7. Test sign-up, sign-in, sign-out, session renewal and first-admin claim on the public domain.
8. Remove temporary test numbers, test sender settings and any one-time bootstrap environment variable after the real owner account is provisioned.

## India delivery note

For India, sender and route requirements depend on whether traffic is sent through an international or domestic route. Twilio's published India guidance says its international route does not require DLT registration, while domestic traffic requires DLT entity and Sender ID registration; its domestic sender provisioning and template approval must be completed before sending. Verify the exact route and compliance requirements with the account/provider before production use:
- https://www.twilio.com/en-us/guidelines/in/sms
- https://help.twilio.com/articles/21162166457755-Documents-Required-and-Instructions-to-Register-Your-Alphanumeric-Sender-ID-in-India
- https://www.trai.gov.in/advice-to-senders

## Current blocker

Code support exists for Twilio and authenticated SMS webhooks. Actual live delivery cannot be enabled until NIGHTLIFEZ has real provider credentials, an approved sender/route, and successful end-to-end delivery evidence. Never replace this dependency with a mock provider in Production.
