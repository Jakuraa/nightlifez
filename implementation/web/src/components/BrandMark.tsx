import Link from "next/link";

interface BrandMarkProps {
  href?: string;
  size?: number;
  subtitle?: string;
  isDemo?: boolean;
}

export function BrandMark({ href = "/", size = 32, subtitle, isDemo = false }: BrandMarkProps) {
  return (
    <Link
      href={href}
      className="flex shrink-0 items-center gap-2 text-base font-extrabold tracking-tight text-[#111319] sm:text-lg"
    >
      <img
        src="/brand/nightlifez-header.png"
        alt="nightlifez logo"
        width={size}
        height={size}
        className="shrink-0 rounded-xl bg-[#0b0d14] p-0.5 object-contain"
        style={{ width: size, height: size }}
      />
      <span className="lowercase">nightlifez</span>
      {subtitle ? (
        <span className="rounded-full bg-[#efeafe] px-2.5 py-0.5 text-[11px] font-bold text-[#5b3df5]">
          {subtitle}
        </span>
      ) : null}
      {isDemo ? (
        <span
          data-testid="demo-mode-badge"
          className="rounded-full border border-[#f59e0b]/40 bg-[#fef3c7] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[#92400e]"
        >
          DEMO DATA
        </span>
      ) : null}
    </Link>
  );
}
