"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { formatInr, type MembershipRecord } from "@nightlifez/shared";
import { CategoryTag } from "./CategoryTag";
import { MembershipStatus, normalizeMembershipStatus } from "./MembershipStatus";
import { OrganiserIdentity } from "./OrganiserIdentity";
import { TicketQRCode } from "./TicketQRCode";

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

export function MembershipCard({
  membership: m,
  secondary = false,
  canRenew = true
}: {
  membership: MembershipRecord;
  secondary?: boolean;
  canRenew?: boolean;
}) {
  const normalized = normalizeMembershipStatus(m.status);
  const isActive = normalized === "ACTIVE";
  const isPending = normalized === "PENDING";
  const isExpired = normalized === "EXPIRED";
  const isRejected = normalized === "REJECTED";
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);

  const passIdentifier = m.passCode || m.referenceCode;

  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    QRCode.toDataURL(passIdentifier, { width: 260, margin: 2, errorCorrectionLevel: "M" })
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

  const validityLabel =
    m.startsAt && m.expiresAt
      ? `${formatShortDate(m.startsAt)} – ${formatShortDate(m.expiresAt)}`
      : m.expiresAt
      ? `${isExpired ? "Expired" : "Valid until"} ${formatShortDate(m.expiresAt)}`
      : m.planDurationDays
      ? `${m.planDurationDays}-day access`
      : null;

  const amountLabel =
    typeof m.amountInr === "number" ? (m.amountInr === 0 ? "Free" : formatInr(m.amountInr)) : null;

  const rejectionReason = m.revokedReason || m.paymentRejectionReason;

  return (
    <article
      data-testid={`membership-pass-${m.id}`}
      className={`rounded-2xl border transition ${
        isActive
          ? "border-[#e5e3f1] bg-white p-4 shadow-sm sm:p-5"
          : secondary
          ? "border-[#e5e3f1]/80 bg-[#faf9fd] p-4"
          : "border-[#e5e3f1] bg-white p-4 sm:p-5"
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        {/* Left: Identity & metadata */}
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {m.planCategory ? <CategoryTag label={m.planCategory} /> : null}
            <MembershipStatus status={m.status} />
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

          <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#555c6e]">
            <div>
              <dt className="sr-only">Reference</dt>
              <dd>
                Ref <span className="font-mono font-semibold text-[#111319]">{m.referenceCode}</span>
              </dd>
            </div>
            {amountLabel ? (
              <div>
                <dt className="sr-only">Amount</dt>
                <dd className="font-semibold text-[#111319]">{amountLabel}</dd>
              </div>
            ) : null}
            {validityLabel ? (
              <div>
                <dt className="sr-only">Validity</dt>
                <dd>{validityLabel}</dd>
              </div>
            ) : null}
          </dl>

          {!isActive ? (
            <p className="text-xs leading-relaxed text-[#555c6e]">
              {isExpired
                ? "This membership has expired. Protected community links remain locked unless renewed."
                : isRejected
                ? rejectionReason
                  ? `Reason: ${rejectionReason}`
                  : "This membership request was rejected or revoked by the organiser."
                : m.status === "PENDING_PAYMENT"
                ? "Complete your UPI payment before the hold expires to activate this pass."
                : "Payment claimed — awaiting organiser verification."}
            </p>
          ) : null}
        </div>

        {/* Right: QR preview & status-specific actions */}
        <div className="flex flex-col gap-3 sm:items-end">
          {isActive ? (
            <div className="flex flex-wrap items-center gap-3 sm:justify-end">
              <button
                type="button"
                onClick={() => setShowQrModal((v) => !v)}
                aria-label={`View pass QR for ${m.planName ?? m.referenceCode}`}
                className="rounded-2xl transition hover:opacity-90"
              >
                <TicketQRCode
                  payload={passIdentifier}
                  code={passIdentifier}
                  alt={`Membership QR for ${m.planName ?? m.referenceCode}`}
                  compact
                  testId={`membership-qr-${m.referenceCode}`}
                />
              </button>
              <div className="flex flex-col gap-2">
                <Link prefetch={false}
                  href={`/checkout/pass/${encodeURIComponent(m.id)}`}
                  data-testid={`view-pass-${m.referenceCode}`}
                  className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
                >
                  View Pass
                </Link>
                {activeLinks.map((lnk) => (
                  <a
                    key={lnk.id}
                    href={lnk.inviteUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid={`protected-link-${lnk.id}`}
                    className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#5b3df5] bg-[#efeafe] px-4 text-xs font-bold text-[#5b3df5] transition hover:bg-[#e3dbfd]"
                  >
                    {lnk.label} →
                  </a>
                ))}
                {qrUrl ? (
                  <button
                    type="button"
                    onClick={downloadPass}
                    data-testid={`download-membership-${m.referenceCode}`}
                    className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-4 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
                  >
                    Download Pass
                  </button>
                ) : null}
              </div>
            </div>
          ) : isPending ? (
            <Link prefetch={false}
              href={`/checkout/pass/${encodeURIComponent(m.id)}`}
              data-testid={`continue-pass-${m.referenceCode}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#5b3df5] px-4 text-xs font-bold text-white transition hover:bg-[#4629d9]"
            >
              {m.status === "PENDING_PAYMENT" ? "Continue to pay" : "View status"}
            </Link>
          ) : isExpired && canRenew ? (
            <Link prefetch={false}
              href={`/exclusive-access/join/${encodeURIComponent(m.planId)}`}
              data-testid={`renew-pass-${m.referenceCode}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e5e3f1] bg-white px-4 text-xs font-semibold text-[#111319] transition hover:border-[#5b3df5] hover:text-[#5b3df5]"
            >
              Renew access
            </Link>
          ) : isRejected ? (
            <Link prefetch={false}
              href={`/checkout/pass/${encodeURIComponent(m.id)}`}
              data-testid={`rejected-details-${m.referenceCode}`}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-rose-200 bg-rose-50 px-4 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              View details
            </Link>
          ) : null}
        </div>
      </div>

      {/* Expandable large QR preview */}
      {isActive && showQrModal ? (
        <div className="mt-4 flex flex-col items-center gap-2 border-t border-[#e5e3f1] pt-4">
          <TicketQRCode
            payload={passIdentifier}
            code={passIdentifier}
            alt={`Full size QR for ${m.planName ?? m.referenceCode}`}
            size={200}
            downloadFileName={`nightlifez-membership-${passIdentifier}.png`}
            instructions="Present this QR at member-only rooms and entry gates."
          />
          <button
            type="button"
            onClick={() => setShowQrModal(false)}
            className="text-xs font-semibold text-[#555c6e] hover:text-[#111319]"
          >
            Hide large QR
          </button>
        </div>
      ) : null}
    </article>
  );
}
