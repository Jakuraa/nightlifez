import Link from "next/link";
import { prefetchFor } from "@/lib/prefetchPolicy";

interface EmptyStateProps {
  title: string;
  description: string;
  actionHref?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  title,
  description,
  actionHref,
  actionLabel,
  onAction
}: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-[#e5e3f1] bg-white px-6 py-10 text-center shadow-xs">
      <h3 className="text-base font-bold text-[#111319]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#555c6e]">{description}</p>
      {actionHref && actionLabel ? (
        <Link prefetch={prefetchFor(actionHref)}
          href={actionHref}
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-[#5b3df5] px-5 text-sm font-bold text-white transition hover:bg-[#4629d9]"
        >
          {actionLabel}
        </Link>
      ) : onAction && actionLabel ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-[#5b3df5] px-5 text-sm font-bold text-white transition hover:bg-[#4629d9]"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
