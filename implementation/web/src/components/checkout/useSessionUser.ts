"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VerifiedPhoneUser } from "@/components/InlinePhoneOtpGate";
import { getClientSession } from "@/lib/clientSession";

/**
 * The signed-in buyer (with a verified phone), looked up once on mount.
 *
 * `resolveUser()` waits for that lookup, so a "Continue" tapped before `/api/auth/me` has
 * answered does not open the phone OTP gate for a buyer who is already signed in (the gate
 * would vanish again when the lookup landed, swallowing the tap).
 *
 * The lookup is the tab-wide getClientSession(): no request at all without the nlz_si hint
 * (anonymous buyer -> straight to the OTP gate), and one request per tab otherwise.
 */
export function useSessionUser() {
  const [user, setUser] = useState<VerifiedPhoneUser | null>(null);
  const lookup = useRef<Promise<VerifiedPhoneUser | null> | null>(null);

  useEffect(() => {
    let live = true;
    const p = getClientSession().then((d) => (d?.user?.phone ? (d.user as unknown as VerifiedPhoneUser) : null));
    lookup.current = p;
    void p.then((u) => {
      if (live && u) setUser(u);
    });
    return () => {
      live = false;
    };
  }, []);

  const resolveUser = useCallback(
    async (known: VerifiedPhoneUser | null): Promise<VerifiedPhoneUser | null> => {
      if (known?.phone) return known;
      return (await lookup.current) ?? null;
    },
    []
  );

  return { user, setUser, resolveUser };
}
