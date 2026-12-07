import type { MembershipRecord } from "@nightlifez/shared";

export type NormalizedMembershipStatus = "ACTIVE" | "PENDING" | "EXPIRED" | "REJECTED";

export function normalizeMembershipStatus(status: MembershipRecord["status"]): NormalizedMembershipStatus {
  if (status === "ACTIVE") return "ACTIVE";
  if (status === "PENDING_PAYMENT" || status === "AWAITING_VERIFICATION") return "PENDING";
  if (status === "EXPIRED") return "EXPIRED";
  return "REJECTED";
}

const STATUS_STYLES: Record<
  NormalizedMembershipStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  ACTIVE: {
    label: "Active",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500"
  },
  PENDING: {
    label: "Pending",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500"
  },
  EXPIRED: {
    label: "Expired",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    dotClass: "bg-slate-400"
  },
  REJECTED: {
    label: "Rejected",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    dotClass: "bg-rose-500"
  }
};

export function MembershipStatus({
  status,
  rawStatus
}: {
  status: MembershipRecord["status"];
  rawStatus?: string;
}) {
  const normalized = normalizeMembershipStatus(status);
  const style = STATUS_STYLES[normalized];
  const label =
    status === "PENDING_PAYMENT"
      ? "Payment due"
      : status === "AWAITING_VERIFICATION"
      ? "Pending approval"
      : rawStatus ?? style.label;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${style.badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dotClass}`} aria-hidden="true" />
      {label}
    </span>
  );
}
