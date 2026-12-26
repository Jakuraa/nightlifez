import Link from "next/link";

export function SiteFooter() {
  return (
    <footer
      data-testid="site-footer"
      className="hidden border-t border-[#e5e3f1] bg-white py-6 text-xs text-[#555c6e] md:block"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6">
        <div className="flex items-center gap-2.5">
          <img
            src="/brand/nightlifez-header.png"
            alt="nightlifez"
            width={22}
            height={22}
            className="h-5 w-5 rounded-md bg-[#0b0d14] p-0.5 object-contain"
          />
          <span className="text-sm font-extrabold tracking-tight text-[#111319] lowercase">
            nightlifez
          </span>
          <span className="font-semibold text-[#5b3df5]">
            discover. connect. experience.
          </span>
        </div>
        <nav aria-label="Footer legal and support" className="flex flex-wrap items-center gap-5 font-semibold">
          <a href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener" className="hover:text-[#111319]">
            Instagram
          </a>
          <Link href="/policies/support" className="hover:text-[#111319]">
            Help / Support
          </Link>
          <Link href="/policies/contact" className="hover:text-[#111319]">
            Contact
          </Link>
          <Link href="/privacy" className="hover:text-[#111319]">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-[#111319]">
            Terms
          </Link>
          <Link href="/data-deletion" className="hover:text-[#111319]">
            Data Deletion
          </Link>
          <Link href="/policies/refunds" className="hover:text-[#111319]">
            Refund and Cancellation Policy
          </Link>
        </nav>
      </div>
    </footer>
  );
}
