import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, Mail, Short, type LegalSection } from "@/components/legal/LegalDocument";
import { COMPANY } from "@/lib/marketplace/config";
import { BOOKING_FEE_PERCENT } from "@/lib/marketplace/fee";

export const metadata: Metadata = { title: "Terms for organisers | nightlifez", description: "The agreement between NIGHTLIFEZ and event organisers: listing, fees, settlement, refunds, ads, data and responsibility.", alternates: { canonical: "https://nightlifez.com/organiser-terms" }, robots: { index: true, follow: true } };

const sections: LegalSection[] = [
  { id: "agreement", title: "This agreement", body: <p>These terms are the agreement between you, the organiser, and NIGHTLIFEZ for selling your events on nightlifez.com, partner.nightlifez.com and the NIGHTLIFEZ WhatsApp number. You accept them when you send your details for approval or tap “I agree”. If you sign up for a company, you confirm that you may act for it. The <Link href="/terms">Terms for buyers</Link>, <Link href="/policies/refunds">Refund Policy</Link> and <Link href="/privacy">Privacy Policy</Link> are part of it.</p> },
  { id: "approval", title: "Approval", body: <ul>
    <li>You must be 21 or older, live or have your business in India, and give true details: name, address, ID, PAN and a bank account in the same name.</li>
    <li>We check every organiser and can ask for more papers, refuse, or take back an approval. New bank details need a new check.</li>
    <li>You are responsible for everything your team does with the access you give them.</li><li>With the same number you can also buy tickets as a guest. The Terms for buyers count for that.</li></ul> },
  { id: "events", title: "Your events", body: <>
    <p>You sell only real events that you run or are allowed to sell. You promise that:</p>
    <ul>
      <li>the event page is true: date, place, artists, prices, what is included and all rules;</li>
      <li>you have the place, and all permissions the event needs, for example from the police, the municipality, fire safety, excise for alcohol, food safety, and music licences;</li>
      <li>the event is safe, has enough staff, keeps to the allowed number of people and lets in only people of the right age;</li>
      <li>you own the photos, texts, logos and music you upload, or may use them.</li></ul>
    <p>The same rules count for classes, calls, memberships, guides and recordings. A buyer must get what the page says, for the whole time he paid for.</p>
    <p>You choose a phone number that everybody can see on your event page. Answer it, and send callers to your event link to book. If a caller pays you directly, he has no pass and no refund from us.</p>
    <p>Not allowed: fake or copied events, invented guests or discounts, sexual services, drugs, gambling, weapons, hate, political or religious campaigning, get-rich offers, sale of alcohol through us, and anything against the law. We can change, hide or stop an event that breaks these rules.</p></> },
  { id: "fee", title: "What it costs", body: <ul>
    <li>Listing, tickets, door check, team, analytics and codes are free for you. Free tickets cost nobody anything.</li>
    <li>For paid tickets we add a booking fee of {BOOKING_FEE_PERCENT}% on top of your price. The buyer pays it. It includes GST and belongs to NIGHTLIFEZ.</li>
    <li>You set your ticket price. A discount code lowers your price; our fee is then counted on the lower price.</li>
    <li>If we change our fee, we tell you at least 7 days before. Tickets already sold are not affected.</li></ul> },
  { id: "collection", title: "We collect the money for you", body: <p>You appoint NIGHTLIFEZ as your agent for one job: to collect the ticket price from buyers for you, to pay refunds from it and to pass the rest on to you. When a buyer has paid us, the buyer has paid you, and you must let the buyer in. The ticket money is not our income. It earns no interest.</p> },
  { id: "settlement", title: "When you get your money", body: <>
    <ul>
      <li>Sales open for you on the day after the sale. You ask for the money with one tap: “Request my money”.</li>
      <li>We check the payments with our bank and send your full ticket price to your approved bank account or UPI ID. After we send it, it usually arrives within 2 to 3 hours. Bank holidays, limits or faults of banks can make it later.</li>
      <li>We take off only: refunds, ad budgets you chose to pay from your sales, and taxes the law tells us to deduct or collect. You see each of them in your account.</li>
      <li>Please tell us within 7 days if a settlement looks wrong.</li></ul>
    <p>We can hold a settlement for as long as needed to check it, if there is a real reason: many complaints, signs of fraud, a missing permission, an event that moves or looks like it will not happen, wrong bank details, or an order of an authority. We tell you why, unless the law forbids it. For big or new events we can keep a part until the event is over; we tell you this before.</p></> },
  { id: "refunds", title: "Refunds and cancelled events", body: <>
    <ul>
      <li>You choose the refund rule for each event. It shows on the event page, and you keep to it.</li>
      <li>If you cancel an event, or change the date or the city, buyers get the full amount back. We pay them, and you give us back the ticket money we already sent you. We can take it from your next settlements.</li>
      <li>If there is not enough for that, you pay the rest within 7 days after we ask.</li>
      <li>If a buyer was refused although he kept to all rules, or the event was very different from the page, we can decide on a refund after hearing you.</li></ul>
    <p>For cancelled events we can also charge you our lost booking fee and real bank costs. We do not do this for reasons nobody could control, such as an order of an authority or a natural disaster.</p></> },
  { id: "tax", title: "Tax and invoices", body: <p>You are the seller of the ticket. You are responsible for GST on it, your income tax and your invoices. If you have a GST number, enter it in your account. Where the law tells a platform to collect or deduct tax (such as TCS under GST or TDS on e-commerce sales), we do it and show it to you. We are responsible for GST on our own fee.</p> },
  { id: "tickets", title: "Tickets, codes and the door", body: <ul>
    <li>Tickets sold with us and elsewhere together must never be more than the place allows.</li>
    <li>You honour every valid NIGHTLIFEZ pass and code. Scan each pass; it works once, or once a day for memberships and events over some days.</li>
    <li>If a part of the price is paid at the venue, you collect exactly the amount shown on the page. You give that part back yourself if the event is cancelled.</li>
    <li>Do not cancel cheap tickets to sell them again for more, and do not send our buyers to another payment for the same ticket.</li>
    <li>Free tickets are for real guests. Do not use them to collect phone numbers or to make an event look full.</li></ul> },
  { id: "data", title: "Buyer data", body: <p>You see names, tickets, age groups, answers to your questions and who came. Phone numbers stay with us. Use this data only to run your event, keep it safe, do not sell it, and delete it when you don&apos;t need it any more. If you add your own Meta pixel or Google tag, you are responsible for it under your own agreement with Meta or Google and under the data protection law.</p> },
  { id: "ads", title: "Ads we run for you", body: <ul>
    <li>You choose event, budget, days, area and text. The budget you pay includes 18% GST on advertising. We take nothing for our work.</li>
    <li>Our team checks every ad first. It starts after this approval and after the money is confirmed. It runs from the NIGHTLIFEZ page and ad account. Meta checks every ad and decides if, when and to whom it shows. We have no influence on that.</li>
    <li>We can refuse or stop an ad that breaks these terms or the rules of Meta.</li>
    <li>Nobody can promise views, tickets or sales from ads, and we don&apos;t.</li>
    <li>Budget that Meta did not spend goes back into your next settlement. Budget that was spent is not refunded, also if few tickets were sold.</li>
    <li>You allow us to use your event photos, name and texts for these ads.</li></ul> },
  { id: "content", title: "Using your content", body: <p>You allow NIGHTLIFEZ to show your event name, photos, texts and logo on our website, WhatsApp, social media and in ads for your events, free of charge. Your content stays yours. You may use our name only to say that your tickets are sold with us.</p> },
  { id: "responsible", title: "Who is responsible for what", body: <>
    <p>You are responsible for your event, your team, your promises and everything that happens there. If somebody claims money from NIGHTLIFEZ because of your event, your content, a missing permission, an accident or a broken law on your side, you take over this claim and our reasonable costs, including lawyers.</p>
    <p>NIGHTLIFEZ gives you the software as it is. We work to keep it running, but cannot promise that it never stops. We do not promise a number of buyers. As far as the law allows, we are not liable for lost profit or indirect loss, and our total liability to you is limited to the booking fees we earned from your events in the last 3 months. This limit does not count for ticket money we hold for you, or for our own fraud.</p></> },
  { id: "talk", title: "Fair dealing", body: <p>Please solve questions with us directly first. Both sides keep private information of the other side private, and do not publish false statements about the other. You may say your honest opinion at any time.</p> },
  { id: "end", title: "Pausing and ending", body: <p>You are not bound to us alone and can stop at any time. Events with sold tickets must still take place or be refunded. We can pause or close an account at once for fraud, danger or a serious breach, and in other cases with 7 days notice. Open money is settled after all refunds are clear, at the latest 30 days after your last event, unless a check or a law needs longer.</p> },
  { id: "law", title: "Disputes and law", body: <p>Indian law applies. Write to <Mail /> first; both sides try to find a solution within 30 days. After that the courts in Bengaluru, Karnataka are responsible.</p> },
  { id: "updates", title: "Changes", body: <p>We can change these terms. We tell you in your account at least 7 days before a change that is worse for you. If you don&apos;t agree, you can stop before it starts. If one part is not valid, the rest stays valid.</p> },
  { id: "contact", title: "Contact", body: <p>NIGHTLIFEZ, corporate office: {COMPANY.office}. Email <Mail />, WhatsApp {COMPANY.whatsapp}.</p> }
];
export default function OrganiserTermsPage() {
  return <LegalDocument testId="organiser-terms" title="nightlifez Terms for organisers" effectiveDate="28 December 2026" intro={<Short items={["The software is free. The buyer pays our 10% booking fee.", "Ask for your money from the day after the sale. You get your full ticket price.", "Only real events, with a place and all permissions.", "If you cancel, buyers get everything back and you return the ticket money.", "You run the event and are responsible for it. We are the platform."]} />} sections={sections} />;
}
