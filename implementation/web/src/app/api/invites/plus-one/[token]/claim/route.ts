import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getPool } from "@/lib/db";
import { getMemoryStore } from "@/lib/memoryStore";
import { getEventDetail } from "@/lib/repository";
import { createEventRsvp } from "@/lib/rsvpService";
import { ensureSocialTables, getPlusOneInviteByToken } from "@/lib/socialStore";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const invite = await getPlusOneInviteByToken(token);
  if (!invite) {
    return NextResponse.json({ error: "Invite link not found." }, { status: 404, headers: NO_STORE });
  }
  const detail = await getEventDetail(invite.eventSlug, { includeNonPublished: true });
  return NextResponse.json(
    {
      invite: {
        token: invite.token,
        eventSlug: invite.eventSlug,
        inviterName: invite.inviterName,
        guestNote: invite.guestNote,
        status: invite.status,
        expiresAt: invite.expiresAt
      },
      event: detail
        ? {
            title: detail.event.title,
            dateLabel: detail.event.dateLabel,
            citySlug: detail.event.citySlug,
            category: detail.event.category,
            organizerName: detail.event.organizerName,
            artworkUrl: detail.event.artworkUrl ?? null,
            // Never expose exact street address before claiming an invite-only pass.
            venuePreview:
              detail.event.visibility === "INVITE_ONLY"
                ? `Private location in ${detail.event.citySlug} (revealed after claiming)`
                : detail.event.venueName
          }
        : null
    },
    { headers: NO_STORE }
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to claim this +1 pass." }, { status: 401, headers: NO_STORE });
  }
  const invite = await getPlusOneInviteByToken(token);
  if (!invite) {
    return NextResponse.json({ error: "Invite link not found." }, { status: 404, headers: NO_STORE });
  }
  if (invite.status !== "OPEN") {
    return NextResponse.json({ error: `This +1 invite is already ${invite.status.toLowerCase()}.` }, { status: 409, headers: NO_STORE });
  }
  if (new Date(invite.expiresAt).getTime() < Date.now()) {
    return NextResponse.json({ error: "This +1 invite has expired." }, { status: 410, headers: NO_STORE });
  }

  try {
    const phone = session.user.phone || `+9190000${String(Date.now()).slice(-5)}`;
    const rsvp = await createEventRsvp(
      {
        eventSlug: invite.eventSlug,
        guestCount: 1,
        guestName: session.user.fullName || undefined,
        guestEmail: session.user.email || undefined
      },
      { userId: session.user.id, phone }
    );

    const now = new Date().toISOString();
    const pool = getPool();
    if (!pool) {
      const item = getMemoryStore().plusOneInvites.find((i) => i.token === invite.token);
      if (item) {
        item.status = "CLAIMED";
        item.claimedByUserId = session.user.id;
        item.claimedAt = now;
      }
    } else {
      await ensureSocialTables();
      await pool.query(
        "UPDATE plus_one_invites SET status = 'CLAIMED', claimed_by_user_id = $2, claimed_at = $3 WHERE token = $1 AND status = 'OPEN'",
        [invite.token, session.user.id, now]
      );
    }

    return NextResponse.json({ claimed: true, rsvp }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not claim +1 pass." },
      { status: 400, headers: NO_STORE }
    );
  }
}
