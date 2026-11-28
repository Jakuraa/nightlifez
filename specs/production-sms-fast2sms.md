# NIGHTLIFEZ Production SMS OTP — Fast2SMS

NIGHTLIFEZ can use Fast2SMS Smart OTP as its low-cost India SMS transport. The integration does **not** use WhatsApp and does not move OTP verification to the provider: NIGHTLIFEZ generates the code, stores only its HMAC-backed challenge, enforces its existing expiry/resend/attempt rules, and verifies the submitted code locally.

## Vercel Production variables

Set these only on the nightlifez Vercel project, Production target:

| Variable | Value |
| --- | --- |
| NIGHTLIFEZ_SMS_PROVIDER | fast2sms |
| FAST2SMS_API_KEY | API authorization key from Fast2SMS API Key settings |
| FAST2SMS_OTP_ID | 10-character OTP ID created for the SMS channel in Smart OTP |

Keep API key and OTP ID as encrypted/sensitive variables. Never commit them or expose them in browser code.

## Fast2SMS account setup

1. Create/sign in to a Fast2SMS account and complete its account/KYC requirements.
2. In DLT Manager, add the approved business/entity ID, approved sender header and approved transactional OTP content template. The template must include a numeric variable for the OTP. Suggested template text to submit for approval:

   {#numeric#} is your NIGHTLIFEZ verification code. Valid for 5 minutes. Do not share it with anyone. – NIGHTLIFEZ

   Use the exact text and header after telecom/DLT approval; approval is not automatic.
3. Open Smart OTP → OTP Template List → Add OTP Template. Stay on SMS Channel, choose the approved entity, sender and DLT template, select the numeric variable that contains the OTP, and create the OTP ID.
4. Do not select a WhatsApp channel and do not configure a WhatsApp fallback.
5. Copy the 10-character OTP ID and the API authorization key into Vercel Production variables above.
6. Check Fast2SMS API Access is enabled and that the account wallet has balance.

The Smart OTP template is linked to one DLT template and selected OTP variable. If the DLT template or sender is deleted, its OTP ID becomes invalid.

## Integration behavior

- Server endpoint: POST https://www.fast2sms.com/dev/otp/send
- Authorization header contains the API key directly (no Bearer prefix).
- Sends the existing NIGHTLIFEZ OTP and requests a 5-minute expiry.
- Supports Indian +91 mobile numbers only. Non-Indian numbers fail clearly rather than being truncated or misrouted.
- Requires a provider HTTP success and JSON return: true; an HTTP 200 with provider rejection is treated as failure.
- Provider request timeout: 12 seconds.
- Provider API key is only read server-side.
- The API response/request ID is saved as the delivery reference; OTP values are not logged by this adapter.

## Costs and India compliance

There is no Fast2SMS monthly or API setup fee according to its published pricing. Its current entry slab is ₹0.25 per SMS with minimum recharge ₹100; Fast2SMS advertises ₹50 signup credit for new accounts. The free credit is trial credit, not an ongoing free tier. Larger prepaid slabs reduce per-SMS cost but require much higher upfront spend.

Indian application OTP SMS requires an approved DLT entity, header and content template. Fast2SMS currently publishes a ₹5,900/year entity registration figure including GST on its DLT charges page; the actual registration requirements/fee and existing entity status should be confirmed directly with the selected telecom DLT portal before paying. If NIGHTLIFEZ already has an approved entity, header and transactional OTP template, reuse those rather than registering again.

## Safe activation checklist

- [ ] Fast2SMS account KYC completed.
- [ ] NIGHTLIFEZ legal entity registered/approved in DLT.
- [ ] Sender header approved.
- [ ] Transactional OTP message template approved.
- [ ] Smart OTP ID created using SMS Channel only; WhatsApp fallback disabled.
- [ ] NIGHTLIFEZ_SMS_PROVIDER=fast2sms set in Vercel Production.
- [ ] FAST2SMS_API_KEY and FAST2SMS_OTP_ID set as encrypted Production variables.
- [ ] Deploy the reviewed release.
- [ ] Send one authorised live test OTP to the owner-controlled phone.
- [ ] Verify valid, incorrect, expired and replayed OTP behavior.
- [ ] Confirm provider delivery logs and Vercel runtime logs contain no OTP or API key.

Do not remove the Production fail-closed behavior or enable mock OTP to bypass missing provider setup.
