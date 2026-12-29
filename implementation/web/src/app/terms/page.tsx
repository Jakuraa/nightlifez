import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, Mail, Short, type LegalSection } from "@/components/legal/LegalDocument";
import { COMPANY } from "@/lib/marketplace/config";

export const metadata: Metadata = { title: "Terms for buyers | nightlifez", description: "The rules when you book events on nightlifez: tickets, payment, age, refunds, entry and complaints.", alternates: { canonical: "https://nightlifez.com/terms" }, robots: { index: true, follow: true } };

const sections: LegalSection[] = [
  { id: "service", title: "What NIGHTLIFEZ does", body: <>
    <p>NIGHTLIFEZ runs nightlifez.com, partner.nightlifez.com and the NIGHTLIFEZ WhatsApp number {COMPANY.whatsapp} (together “the Service”). You find events there, book tickets and get your pass. By booking or using the Service you agree to these terms and to our <Link href="/privacy">Privacy Policy</Link> and <Link href="/policies/refunds">Refund Policy</Link>.</p>
    <p>Most events belong to other organisers. The name after “By” on the event page tells you who runs the event. If it says NIGHTLIFEZ, we run it ourselves.</p></> },
  { id: "organisers", title: "Who is responsible for the event", body: <>
    <p>When an organiser runs the event, your contract for the event is with that organiser. The organiser is responsible for the event itself: what happens there, the place, the artists, permissions, safety, entry rules and the truth of the event page.</p>
    <p>NIGHTLIFEZ is the platform between you and the organiser. We check organisers before they may sell, show their events, collect the ticket money for them, send your pass and help when something goes wrong. We do not control the event. Paying us counts as paying the organiser.</p></> },
  { id: "age", title: "Age and ID", body: <ul>
    <li>You must be 21 or older to book or enter an event, unless the event page says something else that the law allows.</li>
    <li>Bring a valid photo ID. Without it, the door can refuse you, and there is no refund for that.</li>
    <li>Alcohol, if a place serves it, is sold by the place under its own licence and the age limit of the state. NIGHTLIFEZ does not sell alcohol.</li></ul> },
  { id: "booking", title: "Your booking", body: <ul>
    <li>Give your real name, age, gender and WhatsApp number. They are needed for your pass and for entry.</li>
    <li>A booking is complete only when we confirm it and send your pass on WhatsApp. Until then your place can go to somebody else.</li>
    <li>Early prices, ticket phases and codes end at the time or number shown. An early price is kept for a short time while you pay.</li>
    <li>A booking you did not pay ends by itself, at the latest when the event starts. Nothing is charged for it.</li>
    <li>Your tickets and your guest profile are at nightlifez.com/bookings, after you log in with the same WhatsApp number. With one number you can be a guest and an organiser.</li>
    <li>An automatic assistant answers in our WhatsApp chat, and our team reads it too. If an answer there differs from the event page, the event page counts.</li>
    <li>Free tickets: one booking for one WhatsApp number. Please cancel by message if you can&apos;t come, so somebody else can.</li>
    <li>If a price or a detail is clearly a mistake, we can cancel the booking and pay back the full amount.</li></ul> },
  { id: "payment", title: "Price and payment", body: <ul>
    <li>The price you see is the full price. For events of other organisers it includes their ticket price and our booking fee of 10% with GST.</li>
    <li>You pay by UPI in our WhatsApp chat. Pay only the exact amount, only to the UPI ID shown in our chat.</li>
    <li>We never ask for your UPI PIN, a one-time password or a card number. Nobody from NIGHTLIFEZ will ask you to pay to another account.</li>
    <li>An organiser&apos;s phone number on the page is for questions. Money you send to an organiser directly is not a NIGHTLIFEZ booking: there is no pass and no refund from us.</li>
    <li>For some tickets you pay a part now and the rest at the venue. The page shows both amounts. Our booking fee is counted on the part you pay now.</li>
    <li>We compare every payment with our bank. A false, changed or reused payment proof makes the pass invalid, and we can report it to the police.</li></ul> },
  { id: "pass", title: "Your pass and entry", body: <ul>
    <li>Your pass is personal. Its QR code works once for each person on it, or once a day for a membership or an event over some days. Do not post it in public.</li>
    <li>You may not sell a pass for more than you paid, and not copy or change it.</li>
    <li>The place and the organiser decide about entry under their house rules, for example for dress, drunkenness, behaviour, safety or a full house. If you break a rule shown on the event page or the law, there is no refund.</li>
    <li>If you followed all shown rules and were still refused, write to us the same night. We check it with the organiser. If you are right, you get your money back.</li></ul> },
  { id: "changes", title: "If an event changes or is cancelled", body: <>
    <p>Line-up, times and small details can change. If the date or the city changes, or the event is cancelled, you can get the full amount back, including our fee. Details are in the <Link href="/policies/refunds">Refund Policy</Link>.</p>
    <p>If your own plan changes, the refund rule on the event page counts.</p></> },
  { id: "behaviour", title: "How we treat each other", body: <>
    <p>Our events are for meeting people in a friendly, public place. Respect is a condition for entry:</p>
    <ul>
      <li>No means no. No touching, filming or following anybody without their clear consent.</li>
      <li>No harassment, hate, violence, drugs, weapons or paid sexual services. We report crimes to the police.</li>
      <li>At Speed Meets and other social events nobody can promise you a match, a date or a friendship, and we never do. We keep places for women and men in equal numbers; who really comes can differ.</li>
      <li>We share your number with another guest only if you both chose each other.</li>
      <li>Meet new people in public places first and take care of yourself. We do not check the past of guests.</li></ul>
    <p>Who breaks these rules must leave without a refund and can be blocked.</p></> },
  { id: "mates", title: "Mates: meeting other guests", body: <ul>
    <li>Mates is for people from 21 up. You use your own number and tell the truth about your name, age and gender.</li>
    <li>Maya and Kabir are automatic helpers (bots) of NIGHTLIFEZ. They answer with ready-made texts, they are not guests and do not come to events. All other people in Mates are guests like you.</li>
    <li>We do not check who somebody is beyond the phone number, and we are not there when you meet. Meet at the event, watch your drink, and leave when something feels wrong.</li>
    <li>Keep phone numbers, links and payments out of chats and comments. Circles and comments can be read by everybody.</li>
    <li>Not allowed: offering or asking for company for money, insults, pressure, sexual messages, asking for money, selling things, or using a photo of somebody else. We can hide a comment and put a person on hold after reports.</li>
    <li><strong>One pays for both:</strong> a ticket from a companion is a gift. It gives no right to anything in return, and the companion keeps it whatever happens later. Tickets are paid only on NIGHTLIFEZ, never to each other. If a ticket is refunded, the money goes to the person who paid, and the pass of the companion ends too. The entry rules of the event count for both.</li>
    <li>“I&apos;m going” is not a ticket. Tickets are bought here under these terms, also when somebody you wanted to meet does not come.</li>
  </ul> },
  { id: "risk", title: "Your safety and your things", body: <p>You come to an event by your own choice. Please take care of your health, your way home and your belongings. Do not drink and drive. The organiser and the place are responsible for safety at the event.</p> },
  { id: "photos", title: "Photos at events", body: <p>Organisers often take photos and videos. If you don&apos;t want to be in them, tell the team at the door or write to us, and we ask the organiser to remove them.</p> },
  { id: "misuse", title: "What is not allowed", body: <p>Fake bookings, fake payments, false complaints to get money, copying our site, automatic reading of our pages, attacks on our systems, or using our name or pictures without permission. We can cancel such bookings, block the person and claim our real damage.</p> },
  { id: "liability", title: "What we are liable for", body: <>
    <p>We do our own work with care: showing the event as the organiser gave it to us, collecting your money safely, sending your pass and paying refunds that are due.</p>
    <p>As far as the law allows, NIGHTLIFEZ is not liable for what an organiser, a place, an artist or another guest does or fails to do, for reasons outside our control (such as weather, power, strikes, orders of authorities, or faults of WhatsApp, UPI or the internet), or for indirect loss such as travel and hotel costs. For everything else, our liability for one booking is limited to the amount you paid for it.</p>
    <p>Nothing here limits rights that the law does not allow to be limited, for example under the Consumer Protection Act, 2019, or for our own fraud or gross negligence.</p></> },
  { id: "complaints", title: "Complaints", body: <>
    <p>Write to <Mail /> or on WhatsApp {COMPANY.whatsapp}, with your order code and what happened. Please do it within 7 days after the event, so we can still check it well.</p>
    <ul>
      <li>We confirm your complaint within 48 hours and settle it within one month.</li>
      <li>Grievance Officer, NIGHTLIFEZ, {COMPANY.office}. Email: <Mail />, subject “Grievance”.</li>
      <li>We answer every matter fully once. We can stop replying to insults, threats or the same matter again and again. Your legal rights stay the same.</li></ul>
    <p>You can also call the National Consumer Helpline on 1915.</p></> },
  { id: "law", title: "Law and courts", body: <p>Indian law applies. Let us first try to solve a dispute by talking for 30 days. After that the courts in Bengaluru, Karnataka are responsible. As a consumer you can also go to the consumer commission of your own place.</p> },
  { id: "updates", title: "Changes to these terms", body: <p>We can change these terms and show the new date here. For a booking, the terms of the day you booked count. If one part is not valid, the rest stays valid.</p> },
  { id: "contact", title: "Contact", body: <p>NIGHTLIFEZ, corporate office: {COMPANY.office}. Email <Mail />, WhatsApp {COMPANY.whatsapp}.</p> }
];
export default function TermsPage() {
  return <LegalDocument testId="terms-of-service" title="nightlifez Terms for buyers" effectiveDate="28 December 2026" intro={<Short items={["We are the platform. The organiser named on the page runs the event.", "21+ with a valid ID. Your pass comes on WhatsApp after you pay.", "Event cancelled? You get the full amount back.", "Respect everybody. No means no.", "A problem? Write to us. We confirm it within 48 hours."]} />} sections={sections} />;
}
