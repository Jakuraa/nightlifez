import type { Metadata } from "next";
import { EventsListing } from "@/components/events/EventsListing";

// All-city events list, one cached HTML; filters run in the browser. A visitor with a valid
// city cookie is rewritten to /c/<city>/events at the edge; /events?city=X gets a 308.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Live events across India · nightlifez",
  alternates: { canonical: "/events" }
};

export default function EventsPage() {
  return <EventsListing city="all" />;
}
