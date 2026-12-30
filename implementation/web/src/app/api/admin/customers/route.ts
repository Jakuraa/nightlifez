import { NextResponse } from "next/server";
import { failed, gate, noStore } from "@/lib/admin/access";
import { getCustomers } from "@/lib/admin/customers";
import { callBot } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
/** Customers with their phone numbers and chats: chats only for people who may see phone numbers. */
export async function GET(request: Request) {
  const chat = new URL(request.url).searchParams.get("chat"), a = await gate(request, chat !== null ? { on: ["customers", "whatsapp"], phones: true } : { on: ["customers", "orders", "whatsapp"] }); if ("response" in a) return a.response;
  try {
    if (chat !== null) { if (!/^\d{8,15}$/.test(chat)) return failed("Unknown customer."); return NextResponse.json({ chat: await callBot("" + chat, "peek") }, { headers: noStore }); }
    const p = await getCustomers(), can = a.access.can;
    const list = !(can.customers || can.whatsapp) ? [] : a.access.phones ? p.customers : p.customers.map((c, i) => ({ ...c, id: `x${i}`, last: "" })); // the id is the phone number
    return NextResponse.json(a.show({ ...p, customers: list }), { headers: noStore });
  } catch (e) { console.error("[customers]", e); return failed("The customers could not be read. Please try again.", 503); }
}
