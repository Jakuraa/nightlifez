import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { guestPass } from "@/lib/marketplace/door";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your guest pass · nightlifez", robots: { index: false, follow: false } };

/** The pass of a guest on the free list. The organiser sends the link; the door scans the code. */
export default async function GuestPassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, g = await guestPass(id);
  if (!g) notFound();
  // SVG: no canvas on the server
  const qr = await QRCode.toString(id, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return (
    <main className="grid min-h-screen place-items-center bg-[#0b0d14] p-4 text-[#111319]">
      <section className="w-full max-w-sm overflow-hidden rounded-3xl bg-white">
        {g.photo ? <img src={g.photo} alt="" className="aspect-[2/1] w-full object-cover" /> : null}
        <div className="p-6 text-center">
          <h1 className="break-words text-xl font-extrabold leading-tight">{g.event}</h1>
          <p className="mt-1 font-bold text-[#1f4fe0]">{g.when}</p>
          <p className="mt-1 text-sm text-[#5e6473]">{g.place}{g.address ? <><br />{g.address}</> : null}</p>
          <div role="img" aria-label="QR code for the door" className="mx-auto mt-5 w-56" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="mt-4 text-lg font-extrabold">{g.name}</p>
          <p className="text-[#5e6473]">Guest list, {g.people} {g.people === 1 ? "person" : "people"}</p>
          <p className="mt-5 text-sm text-[#5e6473]">Show this code at the door. Bring your ID, 21 and above. By {g.organiser}.</p>
        </div>
      </section>
    </main>
  );
}
