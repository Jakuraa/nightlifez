interface EventMetadataProps {
  dateLabel?: string | null;
  entryWindow?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  compact?: boolean;
}

export function EventMetadata({
  dateLabel,
  entryWindow,
  venueName,
  venueAddress,
  compact = false
}: EventMetadataProps) {
  if (!dateLabel && !venueName && !venueAddress && !entryWindow) return null;

  return (
    <dl className={`grid gap-2.5 ${compact ? "text-xs" : "text-sm"}`}>
      {dateLabel ? (
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 text-[#5b3df5]" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <path d="M16 2v4M8 2v4M3 10h18" />
            </svg>
          </span>
          <div className="min-w-0">
            <dt className="sr-only">Date and time</dt>
            <dd className="font-semibold text-[#111319]">{dateLabel}</dd>
            {entryWindow ? (
              <dd className="text-xs text-[#555c6e]">Entry window: {entryWindow}</dd>
            ) : null}
          </div>
        </div>
      ) : null}

      {venueName || venueAddress ? (
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 text-[#5b3df5]" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
          </span>
          <div className="min-w-0">
            <dt className="sr-only">Venue</dt>
            {venueName ? <dd className="font-semibold text-[#111319]">{venueName}</dd> : null}
            {venueAddress ? <dd className="text-xs text-[#555c6e]">{venueAddress}</dd> : null}
          </div>
        </div>
      ) : null}
    </dl>
  );
}
