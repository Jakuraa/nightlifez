import { NextResponse } from "next/server";
import { allow, failed, noStore } from "@/lib/admin/access";
import { getCustomers } from "@/lib/admin/customers";
import { callBot } from "@/lib/marketplace/bridge";

export const dynamic = "force-dynamic";
/** Customers with their phone numbers and chats: needs the user and the booking powers. */
export async function GET(request: Request) {
  const a = await allow(request, "platform:users:manage", "platform:bookings:support"); if ("response" in a) return a.response;
  try {
    const chat = new URL(request.url).searchParams.get("chat");
    if (chat !== null) { if (!/^\d{8,15}$/.test(chat)) return failed("Unknown customer."); return NextResponse.json({ chat: await callBot("" + chat, "peek") }, { headers: noStore }); }
    return NextResponse.json(await getCustomers(), { headers: noStore });
  } catch (e) { console.error("[customers]", e); return failed("The customers could not be read. Please try again.", 503); }
}
