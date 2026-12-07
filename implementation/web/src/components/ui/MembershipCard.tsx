"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { MembershipRecord } from "@nightlifez/shared";
import { CategoryTag } from "./CategoryTag";
import { MembershipStatus, normalizeMembershipStatus } from "./MembershipStatus";
import { OrganiserIdentity } from "./OrganiserIdentity";
import { TicketQRCode } from "./TicketQRCode";

export function MembershipCard({
  membership: m,
  secondary = false
}: {
  membership: MembershipRecord;
  secondary?: boolean;
}) {
  const normalized = normalizeMembershipStatus(m.status);
  const isActive = normalized === "ACTIVE";
  const isPending = normalized === "PENDING";
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  const passIdentifier = m.passCode || m.referenceCode;

  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    QRCode.toDataURL(passIdentifier, { width: 240, margin: 2, errorCorrectionLevel: "M" })
      .then((u) => {
        if (!cancelled) setQrUrl(u);
      })
      .catch(() => {
        if (!cancelled) setQrUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isActive, passIdentifier]);

  function downloadPass() {
    if (!qrUrl) return;
    const a = document.createElement("a");
    a.href = qrUrl;
    a.download = `nightlifez-membership-${passIdentifier}.png`;
    a.click();
  }

  // Strictly enforce: never expose private group links for non-active memberships.
  const activeLinks = isActive
    ? m.accessLinks && m.accessLinks.length > 0
      ? m.accessLinks
      : m.privateInviteUrl
      ? [{ id: "primary", label: "Open Community", inviteUrl: m.privateInviteUrl }]
      : []
    : [];

  const validityLabel = m.expiresAt
    ? `${normalized === "EXPIRED" ? "Expired" : "Valid until"} ${new Date(m.expiresAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric"
      })}`
    : m.planDurationDays
    ? `${m.planDurationDays}-day access`
    : null;

  return (
    <article
      data-testid={`membership-pass-${m.id}`}
      className={`rounded-2xl border transition ${
        isActive
          ? "border-[#e5e3f1] bg-white p-4 shadow-sm sm:p-5"
          : secondary
          ? "border-[#e5e3f1]/80 bg-[#faf9fd] p-4 opacity-90"
          : "border-[#e5e3f1] bg-white p-4"
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Identity & metadata */}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {m.planCategory ? <CategoryTag label={m.planCategory} /> : null}
            <div className="sm:hidden">
              <MembershipStatus status={m.status} />
            </div>
          </div>

          <div>
            <h3 className="text-base font-bold text-[#111319] sm:text-lg">
              {m.planName ?? "Exclusive Access Pass"}
            </h3>
            {m.organizationName ? (
              <div className="mt-1">
                <OrganiserIdentity
                  name={m.organizationName}
                  slug={m.organizationSlug}
                  logoUrl={m.organizationLogoUrl}
                  size="sm"
                />
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#555c6e]">
            <span>
              Ref <span className="font-mono font-semibold text-[#111319]">{m.referenceCode}</span>
            </span>
            {validityLabel ? <span>· {validityLabel}</span> : null}
          </div>

          {!isActive ? (
            <p className="text-xs text-[#555c6e]">
              {m.status === "EXPIRED"
                ? "Membership expired — private community links are locked until renewed."
                : m.status === "REJECTED"
                ? `Membership inactive${m.revokedReason || m.paymentRejectionReason ? `: ${m.revokedReason ?? m.paymentRejectionReason}` : "."}`
                : m.status === "PENDING_PAYMENT"
                ? "Complete your UPI payment to activate this membership."
                : "Awaiting organiser payment verification."}
            </p>
          ) : null}
        </div>

        {/* Right: Status, QR preview & actions */}
        <div className="flex flex-col gap-3 sm:items-end">
          <div className="hidden sm:block">
            <MembershipStatus status={m.status} />
          </div>

          {isActive ? (
            <div className="flex flex-wrap items-center gap-3 sm:justify-end">
              <TicketQRCode
                payload={passIdentifier}
                code={passIdentifier}
                alt={`Membership QR for ${m.planName ?? m.referenceCode}`}
                compact
              />
              <div className="flex flex-col gap-2">
                {activeLinks.map((lnk) => (
                  <a
                    key={lnk.id}
                    href={lnk.inviteUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid={`protected-link-${lnk.id}`}
                    className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
                  >
                    {lnk.label} →
                  </a>
                ))}
                {qrUrl ? (
                  <button
                    type="button"
                    onClick={downloadPass}
                    className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-4 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
                  >
                    Download pass
                  </button>
                ) : null}
              </div>
            </div>
          ) : isPending ? (
            <Link
              href={`/checkout/pass/${encodeURIComponent(m.id)}`}
              data-testid={`continue-pass-${m.referenceCode}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
            >
              {m.status === "PENDING_PAYMENT" ? "Continue to pay" : "View payment status"}
            </Link>
          ) : (
            <Link
              href={`/exclusive-access/join/${encodeURIComponent(m.planId)}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-4 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
            >
              Renew access
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}
