import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, LEGAL_CONTACT_EMAIL, type LegalSection } from "@/components/legal/LegalDocument";

const TERMS_EFFECTIVE_DATE = "27 December 2026";

export const metadata: Metadata = {
  title: "Terms of Service | nightlifez",
  description: "The terms that apply when you use nightlifez to discover events, RSVP, book tickets, organise or promote events.",
  alternates: { canonical: "https://nightlifez.com/terms" },
  robots: { index: true, follow: true }
};

const mail = <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;

const sections: LegalSection[] = [
  {
    id: "service",
    title: "The Service",
    body: (
      <p>
        nightlifez.com is operated by NIGHTLIFEZ. It lets you discover events, RSVP to free events, join waitlists, book
        tickets, buy Exclusive Access memberships, and lets organisers, venues, staff and promoters run and promote their
        events. By using the Service you agree to these Terms and to our <Link href="/privacy">Privacy Policy</Link>.
      </p>
    )
  },
  {
    id: "accounts",
    title: "Accounts",
    body: (
      <ul>
        <li>You sign in with your mobile number, verified by a one-time password sent over WhatsApp.</li>
        <li>You must be 18 or older and must provide accurate information. Keep access to your phone secure; you are responsible for activity on your account.</li>
        <li>We may suspend accounts used for fraud, abuse, ticket touting or breach of these Terms.</li>
      </ul>
    )
  },
  {
    id: "organisers",
    title: "Events are run by organisers",
    body: (
      <p>
        Each event is organised by the organiser named on its page, not by NIGHTLIFEZ unless stated. The organiser is
        responsible for the event, its content, venue, age and entry rules, pricing, cancellation and refund terms, and
        compliance with laws that apply to the event. Entry may be refused under the organiser&apos;s or venue&apos;s rules.
      </p>
    )
  },
  {
    id: "payments",
    title: "Prices and payments",
    body: (
      <>
        <p>
          The price you see includes the organiser&apos;s ticket price and the NIGHTLIFEZ booking fee. You pay the full
          amount to NIGHTLIFEZ by UPI inside our WhatsApp chat. NIGHTLIFEZ keeps the booking fee and passes the ticket
          price on to the organiser. Your pass comes in the same chat after the payment.
        </p>
        <ul>
          <li>Pay only the exact amount shown, and only in our WhatsApp chat or on our website.</li>
          <li>A booking that is not paid within the time shown can expire, and its place is sold to somebody else.</li>
          <li>We check payments with our bank. A pass without a real payment is not valid.</li>
        </ul>
      </>
    )
  },
  {
    id: "tickets",
    title: "RSVPs, tickets and check-in",
    body: (
      <ul>
        <li>Tickets and RSVPs are personal QR passes shown in your ticket wallet and are valid for one entry each.</li>
        <li>Duplicating, reselling or altering tickets is not allowed; a scanned ticket cannot be used again.</li>
        <li>Free RSVPs may be cancelled from your wallet to release the place to waitlisted guests.</li>
      </ul>
    )
  },
  {
    id: "refunds",
    title: "Cancellations and refunds",
    body: (
      <p>
        Refunds follow the organiser&apos;s published cancellation window and our{" "}
        <Link href="/policies/refunds">Refund and Cancellation Policy</Link>. If an event is cancelled,
        you get the full amount back, and NIGHTLIFEZ pays the refund. When a refund is approved, the related tickets and access links are
        cancelled.
      </p>
    )
  },
  {
    id: "partners",
    title: "Organisers, venues, staff and promoters",
    body: (
      <ul>
        <li>Organisers must give true details about themselves, their bank account and their events, and may sell only events they really run.</li>
        <li>NIGHTLIFEZ settles the ticket price to the organiser&apos;s bank account the day after the sale, once the payment shows in our bank. If an event is cancelled, the organiser gives back the ticket money, and we may take it from the next settlement.</li>
        <li>Organisers are responsible for the staff logins they create.</li>
        <li>Partners may use attendee data only to run the relevant event and must respect attendees&apos; marketing consent choices.</li>
        <li>Promoter commissions are earned only on genuine, verified bookings attributed to the promoter&apos;s link and may be reversed if a booking is refunded or found fraudulent.</li>
        <li>Access to partner and admin consoles is limited to the roles granted; do not attempt to access other organisations&apos; data.</li>
      </ul>
    )
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <p>
        Do not misuse the Service: no fake bookings or payment references, automated scraping, attempts to bypass
        security or rate limits, impersonation, harassment, or unlawful, misleading or infringing content.
      </p>
    )
  },
  {
    id: "liability",
    title: "Disclaimers and liability",
    body: (
      <p>
        The Service is provided on an &quot;as is&quot; and &quot;as available&quot; basis. To the extent permitted by law,
        NIGHTLIFEZ is not liable for events run by organisers, or for indirect or
        consequential losses. Nothing in these Terms limits rights you have under applicable consumer protection law.
      </p>
    )
  },
  {
    id: "changes",
    title: "Changes and governing law",
    body: (
      <p>
        We may update these Terms and will show the new effective date on this page. These Terms are governed by the laws
        of India.
      </p>
    )
  },
  {
    id: "contact",
    title: "Contact",
    body: <p>Questions about these Terms: {mail}.</p>
  }
];

export default function TermsPage() {
  return (
    <LegalDocument
      testId="terms-of-service"
      title="nightlifez Terms of Service"
      effectiveDate={TERMS_EFFECTIVE_DATE}
      intro={<p>Please read these Terms before using nightlifez. They explain how bookings, payments and accounts work.</p>}
      sections={sections}
    />
  );
}
