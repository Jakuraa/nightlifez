import { GaOff } from "@/components/GaOff";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, LEGAL_CONTACT_EMAIL, type LegalSection } from "@/components/legal/LegalDocument";

const PRIVACY_EFFECTIVE_DATE = "29 December 2026";

export const metadata: Metadata = {
  title: "Privacy Policy | nightlifez",
  description:
    "How NIGHTLIFEZ collects, uses, shares, retains and protects personal data, and how to exercise your rights under India's Digital Personal Data Protection Act, 2023.",
  alternates: { canonical: "https://nightlifez.com/privacy" },
  robots: { index: true, follow: true }
};

const mail = <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;

const sections: LegalSection[] = [
  {
    id: "who-we-are",
    title: "Who we are",
    body: (
      <>
        <p>
          NIGHTLIFEZ (&quot;nightlifez&quot;, &quot;we&quot;, &quot;us&quot;) operates the event discovery, RSVP, ticketing and
          organiser platform available at nightlifez.com, partner.nightlifez.com and admin.nightlifez.com (the
          &quot;Service&quot;). For personal data processed to run the Service, NIGHTLIFEZ is the Data Fiduciary under the
          Digital Personal Data Protection Act, 2023 (&quot;DPDP Act&quot;).
        </p>
        <p>
          Event organisers who list events on the Service decide how they run their events. For booking and attendee information they receive to run their events, organisers
          are responsible for their own use of that information.
        </p>
        <p>Privacy and grievance contact: Grievance Officer, NIGHTLIFEZ, Prestige Atlanta, 80 Feet Road, Koramangala 1A Block, Bengaluru, Karnataka 560034. Email: {mail}.</p>
      </>
    )
  },
  {
    id: "data-we-collect",
    title: "Personal data we collect",
    body: (
      <>
        <p>
          <strong>Attendees and all account holders.</strong> Your mobile phone number (stored in international E.164
          format) and the time it was verified. Optionally, your name, email address, preferred city and favourite event
          categories.
        </p>
        <p>
          <strong>Your guest profile.</strong> When you log in with your WhatsApp number we show the tickets bought with
          that number: coming, past and refunded. You can add your name, age, gender and city. We keep the year you were
          born, not the date, and use these details to fill in your next booking. Your phone keeps a copy of your
          tickets so that they open without internet at the door. Logging out removes that copy.
        </p>
        <p>
          <strong>Bookings, RSVPs and tickets.</strong> Events you RSVP to, join a waitlist for or book; ticket tier,
          quantity and amounts; attendee names, email addresses and phone numbers you enter for each ticket; answers to
          any booking questions set by the organiser; ticket codes and QR tokens; check-in time and the staff account and
          device identifier that scanned the ticket.
        </p>
        <p>
          <strong>Reports and faults.</strong> When you report a problem we keep your words, your photo of the screen if you
          add one, the page, your phone type and, when you are logged in, your number, so that we can answer. When a page
          breaks we get the error text, the page and the phone type, without your name. If you switch on notifications we
          keep the address your browser gives us for them until you switch them off. What organisers write is checked for
          forbidden offers before it is saved, and refused texts are kept for our team.
        </p>
        <p>
          <strong>Payment references.</strong> You pay by UPI inside our WhatsApp chat. We never see your UPI PIN or your
          bank account. We record the amount, the payment proof you send and the UPI reference, and we compare them with
          our own bank statement.
        </p>
        <p>
          <strong>Organisers, venues and staff.</strong> Organisation name and legal name, contact email, address, the
          organiser&apos;s PAN, ID photo, bank account and UPI ID (stored encrypted), pages opened and actions in the organiser account, names, phone numbers and roles of team members and invitations, the phone number and Instagram name the organiser chooses to show in public on his pages, and records of actions taken
          in the partner and admin consoles (audit logs).
        </p>
        <p>
          <strong>Promoters and creators.</strong> Name, phone number, email address, referral code, commission
          settings, payout amounts and payment references, and — if you apply as a creator — your display name, social
          media profile links, follower and view counts, niche and bio.
        </p>
        <p>
          <strong>Communications and support.</strong> Your messaging consent choices (channel, purpose, notice
          version, time given and time withdrawn), WhatsApp messages queued or sent to you with their delivery status,
          and support requests you raise.
        </p>
        <p>
          <strong>Technical data.</strong> Session identifiers, the IP address associated with one-time-password (OTP)
          requests, a one-way hash of your IP address and a random visitor token when you arrive through a promoter link,
          UTM campaign parameters, rate-limiting counters, and standard request logs kept by our hosting provider. If you
          choose &quot;use my location&quot;, your browser&apos;s coordinates are sent once to find the nearest city; we do not
          store them in your profile.
        </p>
      </>
    )
  },
  {
    id: "otp",
    title: "Phone verification with WhatsApp OTP",
    body: (
      <p>
        We verify accounts with a six-digit one-time password delivered through the official WhatsApp Business Cloud API
        operated by Meta. We do not send OTPs by SMS. OTPs are stored only as cryptographic hashes, expire after 5
        minutes, allow at most 5 attempts and 3 resends, and are rate-limited per phone number and network. A signed-in
        session lasts 7 days unless you sign out earlier.
      </p>
    )
  },
  {
    id: "purposes",
    title: "Why we use your data",
    body: (
      <ul>
        <li>To create and secure your account and sign you in.</li>
        <li>To process RSVPs, waitlists, bookings and tickets, and to let organisers check you in at the door.</li>
        <li>To check your payment, issue your pass, and settle the ticket price to the organiser.</li>
        <li>To show organisers how their own event pages are used and which ad or link brought buyers. They see numbers, not your phone number.</li>
        <li>To attribute bookings to promoter links and calculate, pay or reverse promoter commissions.</li>
        <li>To send transactional WhatsApp messages about your account, bookings, tickets and events.</li>
        <li>To send promotional messages only where you have given separate, specific consent.</li>
        <li>To provide support, handle refunds and disputes, prevent fraud and abuse, and keep records required by law.</li>
      </ul>
    )
  },
  {
    id: "legal-basis",
    title: "Consent and legitimate uses",
    body: (
      <p>
        We process personal data on the basis of your consent, given when you verify your phone number, make a booking or
        opt in to messages, and for the legitimate uses permitted by Section 7 of the DPDP Act — for example, to complete
        a booking you requested or to comply with a legal obligation. You may withdraw consent at any time; withdrawal
        does not affect processing already carried out, and we may be unable to continue providing parts of the Service
        that depend on it.
      </p>
    )
  },
  {
    id: "mates",
    title: "Mates: what others see and what we keep",
    body: (
      <>
        <p><strong>Your phone number is never shown to other guests.</strong> There is no button to share it, and our chats stop messages that contain a phone number, a link or a payment ID.</p>
        <p>Mates is optional. When you join, we keep your first name, birth year, gender, city, what you like, your budget, whom you follow, your likes and comments, the nights you say you go to, your chats, and, only if you add them, a small photo, one line about you and your Instagram name.</p>
        <ul>
          <li><strong>You choose who sees your profile:</strong> everybody in Mates, only women, or only your mates (you both said yes to a chat). They see your first name, gender, age group, city, photo, what you like, your line, how many people like and follow you, and the nights you go to or like, with a mark if you have a ticket.</li>
          <li><strong>More switches in your profile:</strong> who may say hi, the green dot “here now”, your nights, comments on your profile, and the reminder. You can change them at any time.</li>
          <li><strong>Looking for a companion:</strong> your open plan (the night, whom you look for, who pays) is seen by the people it is for. Whom you want to meet in general is a private setting: it only decides who is shown to whom.</li>
          <li><strong>Tickets between companions:</strong> when one pays for both, the companion gets the pass with its code. The companion does not see what was paid, a phone number or the payment. The organiser sees both first names at the door.</li>
          <li><strong>Only mates</strong> see your Instagram name. <strong>Nobody</strong> sees your budget: we use it to suggest nights. A no to a hello is never told to anybody.</li>
          <li><strong>Circles</strong> are open group chats. What you write there, and your comments under a night, can be read by everybody, with your first name, also when you hide your profile. Visitors without a login see only the first letter of a name.</li>
          <li><strong>Comments on your profile</strong> are shown to others only after you say yes to each one.</li>
          <li>The organiser of a night sees how many people like it or go, and the comments with first names.</li>
          <li>What you write to Maya or Kabir, our bots, is answered on your own phone and not sent to us or to any AI company. We only count that somebody wrote.</li>
          <li><strong>Notifications</strong> come only if you switch them on, also without a login. Your browser gives us an address for that phone, and you can switch it off in the browser or in your profile. If you wrote to us on WhatsApp, we may invite you to Mates once. Reply STOP and nothing more comes.</li>
          <li>Lines in circles are deleted after 14 days, chats 90 days after the last message, a photo after 90 days without a visit. If somebody reported a chat, our team can read it, and we keep it for up to 14 days after the report.</li>
          <li>You can delete everything yourself: Mates, your photo at the top, “Leave Mates and delete my data”. If your place is on hold after reports, we keep only that fact.</li>
        </ul>
      </>
    )
  },
  {
    id: "whatsapp",
    title: "WhatsApp transactional and marketing communications",
    body: (
      <p>
        Transactional messages (OTPs, booking and ticket updates) are sent through Meta&apos;s WhatsApp Business Cloud API.
        Marketing or promotional messages from NIGHTLIFEZ or from an organiser are sent only if you have given separate
        consent for that purpose, which is recorded with the notice version and time. Consent to marketing is never a
        condition of booking. You can withdraw marketing consent at any time by contacting {mail}.
      </p>
    )
  },
  {
    id: "sharing",
    title: "Who we share data with",
    body: (
      <>
        <p>
          <strong>Organisers</strong> of events you RSVP to or book see your name, ticket type, order code and check-in
          status, your answers to the organiser&apos;s own booking questions, and age and gender as group numbers. If you ask to join an event where the organiser approves every guest, he sees the name, age, gender, Instagram name and note you typed. They do not get your phone number from us; if you call an organiser, he sees your number like in any call. <strong>Promoters</strong> see
          aggregated attribution and commission data, not your contact details.
        </p>
        <p>We use the following service providers (Data Processors) to run the Service:</p>
        <ul>
          <li>Meta Platforms — WhatsApp Business Cloud API for OTPs and messages.</li>
                    <li>Neon Inc. — managed PostgreSQL database hosted on Amazon Web Services in Singapore (ap-southeast-1).</li>
          <li>Cloudflare, Inc. — application hosting, storage, request logs and domain name (DNS) services.</li>
          <li>Resend — email delivery, used only when email-based ticket wallet recovery is enabled.</li>
        </ul>
        <p>
          We do not sell personal data. We may disclose data where required by law, court order or a competent authority.
        </p>
      </>
    )
  },
  {
    id: "transfers",
    title: "Processing outside India",
    body: (
      <p>
        Our database is hosted in Singapore and our application runs on Cloudflare&apos;s worldwide network, so your
        personal data is processed outside India. We transfer data only as permitted under Section 16 of the DPDP Act and
        will comply with any restriction notified by the Government of India.
      </p>
    )
  },
  {
    id: "cookies",
    title: "Cookies and similar technologies",
    body: (
      <>
        <p>NIGHTLIFEZ uses what is needed to run the Service and to count visits, without advertising cookies of its own.</p>
        <p>On our public pages we use Google Analytics to see which pages and steps work and where people stop. Google gets the page, the taps on booking steps, the rough place, the kind of phone and a random number for your browser (cookies <code>_ga</code>, up to 2 years), and for a paid booking its code, event and amount. We never send your name, age or phone number, and we switched off advertising signals and the collecting of contact details. Google Analytics does not run on your account, your tickets or in the organiser and team pages.</p>
        <GaOff />
        <p>An organiser can add its own Meta pixel or Google tag to its own event pages, to measure its ads. The page then says so. They learn that the page was opened, that a booking was started and that it was sent to WhatsApp, never your name, age or phone number. You can turn them off with one tap on that page.</p>
        <ul>
          <li><code>nlz_session</code> — keeps you signed in (up to 7 days).</li>
          <li><code>nlz_wallet</code> — lets you open your ticket wallet on this device (up to 7 days).</li>
          <li><code>nlz_ref_visitor</code> — random visitor token for promoter-link attribution (30 days).</li>
          <li><code>nlz_ref_code</code> — the promoter referral code you arrived with (14 days).</li>
        </ul>
      </>
    )
  },
  {
    id: "retention",
    title: "How long we keep data",
    body: (
      <>
        <p>
          OTP challenges expire after 5 minutes and sessions after 7 days; expired sessions are removed. Account, booking,
          ticket, payment-reference, commission and audit records are kept while your account is active and afterwards
          for as long as needed to resolve disputes and refunds and to meet tax, accounting and other legal obligations.
        </p>
        <p>
          When the purpose for which data was collected is no longer served and no law requires us to keep it, we erase
          it or irreversibly anonymise it. You can ask us to erase your data at any time — see{" "}
          <Link href="/data-deletion">Data Deletion</Link>.
        </p>
      </>
    )
  },
  {
    id: "security",
    title: "Security safeguards",
    body: (
      <ul>
        <li>HTTPS for all traffic; session tokens and OTPs are stored only as cryptographic hashes.</li>
        <li>Role-based access control with organisation-level isolation, so organisers and staff only see their own events.</li>
        <li>Rate limiting on sign-in, one-time UTR use per organisation, and signed QR tickets with duplicate check-in protection.</li>
        <li>Audit logs of administrative and organiser actions, and signature verification on incoming webhooks.</li>
        <li>Separate databases and credentials for production and the public demo environment.</li>
      </ul>
    )
  },
  {
    id: "rights",
    title: "Your rights",
    body: (
      <>
        <p>Under the DPDP Act you have the right to:</p>
        <ul>
          <li>obtain a summary of the personal data we process about you and of whom we have shared it with (Section 11);</li>
          <li>have inaccurate or incomplete data corrected, completed or updated, and have data erased (Section 12);</li>
          <li>withdraw consent at any time (Section 6);</li>
          <li>have your grievances redressed by us (Section 13); and</li>
          <li>nominate another person to exercise your rights in the event of death or incapacity (Section 14).</li>
        </ul>
        <p>
          To exercise a right, email {mail} from, or quoting, the phone number registered with your account. We will
          verify your identity before acting and respond within the period required by applicable law. If you are not
          satisfied with our response, you may complain to the Data Protection Board of India.
        </p>
      </>
    )
  },
  {
    id: "children",
    title: "Children",
    body: (
      <p>
        The Service is intended for adults aged 18 or over. We do not knowingly process personal data of children. If you
        believe a child has created an account, contact {mail} and we will delete it.
      </p>
    )
  },
  {
    id: "contact",
    title: "Grievances and contact",
    body: (
      <p>
        For questions, complaints or requests about your personal data, contact NIGHTLIFEZ at {mail}. Please include
        your registered phone number and a description of your request.
      </p>
    )
  },
  {
    id: "changes",
    title: "Changes to this policy",
    body: (
      <p>
        We will update this policy when our processing changes and show the new effective date at the top of this page.
        Where a change materially affects how we use data you have consented to, we will notify you through the Service
        or by WhatsApp before it takes effect.
      </p>
    )
  }
];

export default function PrivacyPolicyPage() {
  return (
    <LegalDocument
      testId="privacy-policy"
      title="nightlifez Privacy Policy"
      effectiveDate={PRIVACY_EFFECTIVE_DATE}
      intro={
        <p>
          This policy explains what personal data NIGHTLIFEZ collects when you use nightlifez.com, why we use it, who we
          share it with, how long we keep it and how you can exercise your rights under India&apos;s Digital Personal Data
          Protection Act, 2023.
        </p>
      }
      sections={sections}
    />
  );
}
