/**
 * "Download PDF pass" for a confirmed booking. A plain same-origin link: the
 * browser sends the session or wallet cookie, the route checks ownership and
 * streams a freshly rendered, uncached PDF. Hidden until the PDF pass flag is on.
 */
export function isPassPdfUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_PASS_PDF_ENABLED === "true";
}

export function PassPdfDownloadLink({
  bookingId,
  referenceCode,
  className
}: {
  bookingId: string;
  referenceCode: string;
  className?: string;
}) {
  if (!isPassPdfUiEnabled()) return null;
  return (
    <a
      href={`/api/bookings/${encodeURIComponent(bookingId)}/passes/pdf`}
      download={`nightlifez-pass-${referenceCode}.pdf`}
      rel="nofollow"
      data-testid={`download-pass-pdf-${referenceCode}`}
      className={
        className ??
        "inline-flex min-h-10 items-center rounded-full border border-[#e4e6f0] px-4 text-xs font-bold text-[#111319] hover:bg-[#f6f7fb]"
      }
    >
      Download PDF pass
    </a>
  );
}
