import Link from "next/link";

export interface OrganiserIdentityProps {
  name: string;
  slug?: string | null;
  logoUrl?: string | null;
  size?: "sm" | "md";
  subtleLabel?: string;
}

/**
 * Small, consistent organiser identity row.
 * Uses a clean monogram fallback when no logo URL is available.
 */
export function OrganiserIdentity({
  name,
  slug,
  logoUrl,
  size = "sm",
  subtleLabel
}: OrganiserIdentityProps) {
  const initial = name.trim().charAt(0).toUpperCase() || "N";
  const avatarSize = size === "md" ? "h-8 w-8 text-xs" : "h-6 w-6 text-[11px]";
  const textSize = size === "md" ? "text-sm" : "text-xs";

  const content = (
    <span className="inline-flex min-w-0 items-center gap-2">
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={name}
          className={`${avatarSize} shrink-0 rounded-full border border-[#e5e3f1] object-cover`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${avatarSize} inline-flex shrink-0 items-center justify-center rounded-full bg-[#efeafe] font-bold text-[#5b3df5]`}
        >
          {initial}
        </span>
      )}
      <span className="min-w-0 truncate">
        {subtleLabel ? (
          <span className="mr-1 font-normal text-[#555c6e]">{subtleLabel}</span>
        ) : null}
        <span className={`${textSize} font-semibold text-[#111319]`}>{name}</span>
      </span>
    </span>
  );

  if (slug) {
    return (
      <Link
        href={`/o/${encodeURIComponent(slug)}`}
        className="inline-flex min-h-11 min-w-0 max-w-full items-center rounded-full transition hover:text-[#5b3df5]"
      >
        {content}
      </Link>
    );
  }

  return <span className="inline-flex min-w-0 max-w-full items-center">{content}</span>;
}
