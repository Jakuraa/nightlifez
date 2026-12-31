import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getEventDetail } from "@/lib/repository";
import {
  checkEventRoomAccess,
  createEventPoll,
  listEventChatMessages,
  listEventPolls,
  postEventChatMessage,
  voteEventPoll
} from "@/lib/socialStore";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to access the event room." }, { status: 401, headers: NO_STORE });
  }
  const detail = await getEventDetail(slug, { includeNonPublished: true });
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404, headers: NO_STORE });
  }
  const access = await checkEventRoomAccess(
    detail.event.id,
    detail.event.organizationId,
    session.user,
    session.assignments
  );
  if (!access.allowed) {
    return NextResponse.json(
      { error: "Confirm your RSVP or ticket booking to unlock this event room." },
      { status: 403, headers: NO_STORE }
    );
  }
  const [messages, polls] = await Promise.all([
    listEventChatMessages(detail.event.id),
    listEventPolls(detail.event.id, session.user.id)
  ]);
  return NextResponse.json(
    {
      event: {
        id: detail.event.id,
        slug: detail.event.slug,
        title: detail.event.title,
        dateLabel: detail.event.dateLabel,
        venueName: detail.event.venueName,
        venueAddress: detail.venue?.address ?? detail.event.venueName,
        organizerName: detail.event.organizerName
      },
      roleLabel: access.roleLabel,
      messages,
      polls
    },
    { headers: NO_STORE }
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE });
  }
  const detail = await getEventDetail(slug, { includeNonPublished: true });
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404, headers: NO_STORE });
  }
  const access = await checkEventRoomAccess(
    detail.event.id,
    detail.event.organizationId,
    session.user,
    session.assignments
  );
  if (!access.allowed) {
    return NextResponse.json(
      { error: "Confirm your RSVP or ticket booking to participate." },
      { status: 403, headers: NO_STORE }
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "message" | "poll" | "vote";
      text?: string;
      question?: string;
      options?: string[];
      pollId?: string;
      optionIndex?: number;
    };
    const authorName = session.user.fullName || session.user.phone || "Member";

    if (body.action === "poll") {
      if (access.roleLabel !== "host" && access.roleLabel !== "staff") {
        return NextResponse.json({ error: "Only the host or event team can create polls." }, { status: 403, headers: NO_STORE });
      }
      const poll = await createEventPoll({
        eventId: detail.event.id,
        createdBy: session.user.id,
        authorName,
        question: String(body.question ?? ""),
        options: Array.isArray(body.options) ? body.options.map(String) : []
      });
      return NextResponse.json({ poll }, { status: 201, headers: NO_STORE });
    }

    if (body.action === "vote") {
      await voteEventPoll(String(body.pollId ?? ""), session.user.id, Number(body.optionIndex));
      const polls = await listEventPolls(detail.event.id, session.user.id);
      return NextResponse.json({ polls }, { headers: NO_STORE });
    }

    const message = await postEventChatMessage({
      eventId: detail.event.id,
      userId: session.user.id,
      authorName,
      authorRole: access.roleLabel ?? "guest",
      body: String(body.text ?? "")
    });
    return NextResponse.json({ message }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not process request." },
      { status: 400, headers: NO_STORE }
    );
  }
}
