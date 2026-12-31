"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";

interface RoomMessage {
  id: string;
  userId: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

interface RoomPoll {
  id: string;
  authorName: string;
  question: string;
  options: { label: string; votes: number }[];
  totalVotes: number;
  myVoteIndex: number | null;
}

interface RoomData {
  event: {
    id: string;
    slug: string;
    title: string;
    dateLabel: string;
    venueName: string;
    venueAddress: string;
    organizerName: string;
  };
  roleLabel: "host" | "staff" | "guest";
  messages: RoomMessage[];
  polls: RoomPoll[];
}

export default function EventRoomPage() {
  const { slug } = useParams<{ slug: string }>();
  const [data, setData] = useState<RoomData | null>(null);
  const [statusCode, setStatusCode] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [msgText, setMsgText] = useState("");
  const [sending, setSending] = useState(false);

  // Poll creation (host/staff only)
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOpt1, setPollOpt1] = useState("");
  const [pollOpt2, setPollOpt2] = useState("");

  const loadRoom = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/room`, { cache: "no-store" });
      setStatusCode(res.status);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Unable to open event room.");
        setData(null);
      } else {
        setError(null);
        setData(json as RoomData);
      }
    } catch {
      setError("Network error loading event room.");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadRoom();
    const timer = setInterval(() => void loadRoom(), 10000);
    return () => clearInterval(timer);
  }, [loadRoom]);

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!msgText.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/room`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "message", text: msgText.trim() })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error ?? "Could not send message.");
      } else {
        setMsgText("");
        await loadRoom();
      }
    } finally {
      setSending(false);
    }
  }

  async function createPoll(e: React.FormEvent) {
    e.preventDefault();
    const options = [pollOpt1, pollOpt2].map((o) => o.trim()).filter(Boolean);
    if (pollQuestion.trim().length < 4 || options.length < 2) {
      setError("Enter a poll question and at least 2 options.");
      return;
    }
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/room`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "poll", question: pollQuestion.trim(), options })
    });
    if (res.ok) {
      setPollQuestion("");
      setPollOpt1("");
      setPollOpt2("");
      setPollOpen(false);
      await loadRoom();
    } else {
      const j = await res.json().catch(() => ({}));
      setError(j?.error ?? "Could not create poll.");
    }
  }

  async function vote(pollId: string, optionIndex: number) {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/room`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "vote", pollId, optionIndex })
    });
    if (res.ok) await loadRoom();
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-24">
      <AppHeader cities={SEED_CITIES} />
      <main className="mx-auto max-w-3xl space-y-4 px-3 py-5 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/events/${slug}`} className="text-xs font-bold text-[#5b3df5] hover:underline">
            ← Back to Event
          </Link>
          <Link prefetch={false} href="/inbox" className="text-xs font-bold text-[#5e6473] hover:text-[#111319]">
            All Rooms &amp; Inbox
          </Link>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-[#e4e6f0] bg-white p-8 text-center text-sm text-[#5e6473]">
            Loading event room...
          </div>
        ) : !data ? (
          <div className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-6 text-center">
            <h1 className="text-lg font-extrabold text-[#111319]">
              {statusCode === 401 ? "Sign in to join the room" : "Confirmed Guests Only"}
            </h1>
            <p className="text-sm text-[#5e6473]">{error}</p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {statusCode === 401 ? (
                <Link prefetch={false} href="/account" className="rounded-full bg-[#5b3df5] px-5 py-2.5 text-sm font-bold text-white">
                  Sign in
                </Link>
              ) : (
                <Link href={`/events/${slug}`} className="rounded-full bg-[#111319] px-5 py-2.5 text-sm font-bold text-white">
                  RSVP or Book Tickets
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            <section className="rounded-2xl border border-[#e4e6f0] bg-[#101018] p-5 text-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="rounded-full bg-[#5b3df5] px-2.5 py-0.5 text-[10px] font-bold uppercase">
                    Event Room · {data.roleLabel}
                  </span>
                  <h1 className="mt-2 text-xl font-extrabold">{data.event.title}</h1>
                  <p className="mt-1 text-xs text-white/75">{data.event.dateLabel}</p>
                </div>
                {(data.roleLabel === "host" || data.roleLabel === "staff") ? (
                  <button
                    type="button"
                    onClick={() => setPollOpen((v) => !v)}
                    className="min-h-[38px] rounded-full border border-white/25 px-3.5 text-xs font-bold text-white hover:bg-white/10"
                  >
                    {pollOpen ? "Close Poll Form" : "+ Create Poll"}
                  </button>
                ) : null}
              </div>
              <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-xs text-white/90">
                <span className="font-bold">Unlocked Venue Address:</span> {data.event.venueAddress}
              </div>
            </section>

            {error ? (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {error}
              </p>
            ) : null}

            {pollOpen ? (
              <form onSubmit={createPoll} className="space-y-3 rounded-2xl border border-[#e4e6f0] bg-white p-4">
                <h2 className="text-sm font-extrabold text-[#111319]">Create a live poll</h2>
                <input
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="e.g. What music vibe for midnight?"
                  className="min-h-11 w-full rounded-xl border border-[#d5d8e6] px-3 text-sm"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={pollOpt1}
                    onChange={(e) => setPollOpt1(e.target.value)}
                    placeholder="Option 1"
                    className="min-h-11 rounded-xl border border-[#d5d8e6] px-3 text-sm"
                  />
                  <input
                    value={pollOpt2}
                    onChange={(e) => setPollOpt2(e.target.value)}
                    placeholder="Option 2"
                    className="min-h-11 rounded-xl border border-[#d5d8e6] px-3 text-sm"
                  />
                </div>
                <button type="submit" className="min-h-10 rounded-full bg-[#5b3df5] px-5 text-xs font-bold text-white">
                  Publish Poll
                </button>
              </form>
            ) : null}

            {data.polls.length > 0 ? (
              <section className="space-y-3">
                {data.polls.map((poll) => (
                  <div key={poll.id} className="rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="room-poll-card">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-[#111319]">{poll.question}</h3>
                      <span className="text-[11px] font-semibold text-[#5e6473]">{poll.totalVotes} votes</span>
                    </div>
                    <div className="mt-3 space-y-2">
                      {poll.options.map((opt, idx) => {
                        const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
                        const active = poll.myVoteIndex === idx;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => void vote(poll.id, idx)}
                            className={`relative w-full overflow-hidden rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition ${
                              active ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]" : "border-[#e4e6f0] bg-[#f8f9fc] text-[#111319]"
                            }`}
                          >
                            <div
                              className="absolute inset-y-0 left-0 bg-[#5b3df5]/10"
                              style={{ width: `${pct}%` }}
                              aria-hidden="true"
                            />
                            <div className="relative flex justify-between gap-2">
                              <span>{opt.label}{active ? " ✓" : ""}</span>
                              <span>{pct}%</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            ) : null}

            <section className="rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="room-messages-panel">
              <h2 className="mb-3 text-sm font-extrabold text-[#111319]">
                Group Chat ({data.messages.length})
              </h2>
              {data.messages.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#5e6473]">
                  Say hello to the host and fellow confirmed guests.
                </p>
              ) : (
                <ul className="mb-4 max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
                  {data.messages.map((m) => (
                    <li key={m.id} className="rounded-xl bg-[#f6f7fb] p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#111319]">
                          {m.authorName}{" "}
                          {m.authorRole === "host" ? (
                            <span className="rounded bg-[#5b3df5] px-1.5 py-0.5 text-[9px] uppercase text-white">Host</span>
                          ) : null}
                        </span>
                        <span className="text-[10px] text-[#5e6473]">
                          {new Date(m.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-[#111319]">{m.body}</p>
                    </li>
                  ))}
                </ul>
              )}
              <form onSubmit={sendMessage} className="flex gap-2">
                <input
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  maxLength={600}
                  placeholder="Coordinate arrival, dress code, or carpool..."
                  data-testid="room-message-input"
                  className="min-h-11 flex-1 rounded-xl border border-[#d5d8e6] px-3 text-sm outline-none focus:border-[#5b3df5]"
                />
                <button
                  type="submit"
                  disabled={sending || !msgText.trim()}
                  data-testid="room-send-btn"
                  className="min-h-11 rounded-xl bg-[#5b3df5] px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  Send
                </button>
              </form>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
