interface CategoryTagProps {
  label: string;
  tone?: "neutral" | "violet" | "dark";
}

/**
 * Restrained category tag — avoids excessive colour noise while keeping clear hierarchy.
 */
export function CategoryTag({ label, tone = "neutral" }: CategoryTagProps) {
  const toneClass =
    tone === "violet"
      ? "bg-[#efeafe] text-[#5b3df5] border-[#dfd6fe]"
      : tone === "dark"
      ? "bg-[#111319]/75 text-white border-white/15 backdrop-blur"
      : "bg-[#f3f2fa] text-[#555c6e] border-[#e5e3f1]";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${toneClass}`}
    >
      {label}
    </span>
  );
}
