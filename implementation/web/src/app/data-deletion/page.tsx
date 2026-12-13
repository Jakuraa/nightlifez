import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, LEGAL_CONTACT_EMAIL, type LegalSection } from "@/components/legal/LegalDocument";

const DATA_DELETION_EFFECTIVE_DATE = "5 December 2026";

export const metadata: Metadata = {
  title: "Data Deletion | nightlifez",
  description:
    "How to request deletion of your nightlifez account and personal data, including data from WhatsApp sign-in, what we must retain and how you are notified.",
  alternates: { canonical: "https://nightlifez.com/data-deletion" },
  robots: { index: true, follow: true }
};

const mail = <a href={`mailto:${LEGAL_CONTACT_EMAIL}?subject=Data%20deletion%20request`}>{LEGAL_CONTACT_EMAIL}</a>;

const sections: LegalSection[] = [
  {
    id: "how-to-request",
    title: "How to request deletion",
    body: (
      <>
        <p>You can ask us to delete your nightlifez account and personal data in either of these ways:</p>
        <ul>
          <li>
            <strong>Signed in:</strong> open your <Link prefetch={false} href="/account">Profile</Link>, raise a support request and write
            &quot;Delete my account and data&quot; in it. Because you are signed in with your verified phone
            number, no further identity check is usually needed.
          </li>
          <li>
            <strong>By email:</strong> write to {mail} with the subject &quot;Data deletion request&quot;, giving the mobile
            number registered with your account.
          </li>
        </ul>
        <p>
          This also covers data connected to signing in with WhatsApp: your phone number, OTP records and the WhatsApp
          messages we sent you through Meta&apos;s WhatsApp Business Cloud API.
        </p>
      </>
    )
  },
  {
    id: "verification",
    title: "Verification",
    body: (
      <p>
        To protect you, we act only once we are satisfied that the request comes from the holder of the registered phone
        number. For email requests we will ask you to sign in at nightlifez.com with that number (which sends a WhatsApp
        one-time password) and confirm the request from your Profile. We never ask for your OTP, UPI PIN or bank details
        by email or phone.
      </p>
    )
  },
  {
    id: "what-is-deleted",
    title: "What we delete",
    body: (
      <ul>
        <li>Your profile: name, email address, preferred city and favourite categories.</li>
        <li>Your sessions and sign-in records, saved items and messaging consent records (after recording your withdrawal).</li>
        <li>Queued WhatsApp communications and personal details in support requests that are no longer needed.</li>
        <li>Your phone number is removed or irreversibly anonymised on your account and on records we are not required to keep.</li>
      </ul>
    )
  },
  {
    id: "what-is-retained",
    title: "What we may keep, and why",
    body: (
      <>
        <p>
          Some records must be kept even after deletion, for as long as the law or a legitimate need (such as a dispute or
          fraud investigation) requires:
        </p>
        <ul>
          <li>bookings, tickets, UPI transaction references, refunds, settlements and promoter commission records needed for tax, accounting and dispute resolution;</li>
          <li>check-in and audit logs needed to investigate fraud or security incidents; and</li>
          <li>a minimal record that you asked for deletion, so we can honour it.</li>
        </ul>
        <p>
          Where we keep such records we remove or anonymise details that are not required, restrict access to them and
          delete them when the retention reason ends. Organisers who received your booking details for an event they ran
          are responsible for their own copies; we will tell you which organisers received your data if you ask.
        </p>
      </>
    )
  },
  {
    id: "confirmation",
    title: "Confirmation",
    body: (
      <p>
        When your request has been completed we will confirm by email (if you wrote to us) or by WhatsApp to your
        registered number, including a summary of any records retained and the reason. We respond within the period
        required by applicable law. If you are not satisfied, see the rights and grievance section of our{" "}
        <Link href="/privacy#rights">Privacy Policy</Link>.
      </p>
    )
  }
];

export default function DataDeletionPage() {
  return (
    <LegalDocument
      testId="data-deletion"
      title="Delete your nightlifez data"
      effectiveDate={DATA_DELETION_EFFECTIVE_DATE}
      intro={
        <p>
          You can ask NIGHTLIFEZ to delete your account and the personal data we hold about you at any time. This page
          explains how, what we delete, what the law requires us to keep and how we confirm completion.
        </p>
      }
      sections={sections}
    />
  );
}
