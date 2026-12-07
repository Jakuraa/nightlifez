import { formatExactInr, formatInr } from "@nightlifez/shared";

interface PriceDisplayProps {
  amountInr: number;
  exact?: boolean;
  suffix?: string;
  size?: "sm" | "md" | "lg";
  testId?: string;
}

export function PriceDisplay({
  amountInr,
  exact = false,
  suffix,
  size = "md",
  testId
}: PriceDisplayProps) {
  const formatted = amountInr === 0 ? "Free" : exact ? formatExactInr(amountInr) : formatInr(amountInr);
  const sizeClass =
    size === "lg"
      ? "text-2xl font-extrabold tracking-tight text-[#111319]"
      : size === "sm"
      ? "text-sm font-bold text-[#111319]"
      : "text-lg font-extrabold tracking-tight text-[#111319]";

  return (
    <span className="inline-flex items-baseline gap-1" data-testid={testId}>
      <span className={sizeClass}>{formatted}</span>
      {suffix ? <span className="text-xs font-medium text-[#555c6e]">{suffix}</span> : null}
    </span>
  );
}
