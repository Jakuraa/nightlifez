import type { Metadata } from "next";
import { COMPANY } from "@/lib/marketplace/config";

export const metadata: Metadata = { title: "Contact | nightlifez", description: "Email, WhatsApp and office address of NIGHTLIFEZ.", alternates: { canonical: "https://nightlifez.com/policies/contact" } };
const card = "rounded-3xl border border-[#e4e6f0] bg-white p-5";
export default function ContactPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-extrabold text-[#111319]">Contact</h1>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <section className={card}><h2 className="font-extrabold">WhatsApp</h2><p className="mt-1 text-[#3b4050]">Fastest for bookings, payments and passes.</p><a className="mt-3 inline-flex min-h-11 items-center rounded-full bg-[#147a41] px-5 font-bold text-white" href={COMPANY.whatsappUrl}>{COMPANY.whatsapp}</a></section>
        <section className={card}><h2 className="font-extrabold">Email</h2><p className="mt-1 text-[#3b4050]">For organisers, companies, press and everything longer.</p><a className="mt-3 inline-flex min-h-11 items-center break-all font-bold text-[#a01aa6]" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a></section>
        <section className={card}><h2 className="font-extrabold">Corporate office</h2><address className="mt-1 not-italic leading-relaxed text-[#3b4050]">NIGHTLIFEZ<br />{COMPANY.office}</address><p className="mt-2 text-sm text-[#5e6473]">Please write to us before you come. Tickets are not sold here.</p></section>
        <section className={card}><h2 className="font-extrabold">Complaints</h2><p className="mt-1 text-[#3b4050]">Grievance Officer, NIGHTLIFEZ. Email us with the subject “Grievance” and your order code. We confirm within 48 hours and settle it within one month.</p></section>
      </div>
    </main>
  );
}
