"use client";

export interface ChartDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  meta?: string;
}

export function BarTrendChart({
  title,
  subtitle,
  data,
  formatValue = (v) => String(v),
  color = "#5B3DF5",
  height = 170
}: {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  formatValue?: (v: number) => string;
  color?: string;
  height?: number;
}) {
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#111322]">{title}</h3>
          {subtitle ? <p className="text-[11px] text-[#5e6473]">{subtitle}</p> : null}
        </div>
        <span className="text-[11px] font-semibold text-[#5e6473]">
          Total: {formatValue(data.reduce((s, d) => s + d.value, 0))}
        </span>
      </div>
      {data.length === 0 ? (
        <div className="flex h-36 items-center justify-center rounded-xl bg-[#f7f6fc] text-xs text-[#5e6473]">
          No recorded events for the active filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div
            className="flex min-w-[320px] items-end gap-2 pt-4"
            style={{ height }}
          >
            {data.map((d) => {
              const pct = Math.max(4, Math.round((d.value / maxVal) * 100));
              return (
                <div
                  key={d.label}
                  className="group relative flex flex-1 flex-col items-center justify-end h-full"
                  title={`${d.label}: ${formatValue(d.value)}${d.meta ? ` · ${d.meta}` : ""}`}
                >
                  <div className="pointer-events-none mb-1 hidden whitespace-nowrap rounded bg-[#111322] px-1.5 py-0.5 text-[10px] font-bold text-white group-hover:block">
                    {formatValue(d.value)}
                  </div>
                  <div
                    className="w-full max-w-[32px] rounded-t-md transition-all group-hover:opacity-85"
                    style={{ height: `${pct}%`, backgroundColor: color }}
                  />
                  <span className="mt-1.5 max-w-[54px] truncate text-[10px] font-medium text-[#5e6473]">
                    {d.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function HorizontalBreakdownChart({
  title,
  subtitle,
  items,
  formatValue = (v) => String(v),
  accentColor = "#5B3DF5"
}: {
  title: string;
  subtitle?: string;
  items: ChartDatum[];
  formatValue?: (v: number) => string;
  accentColor?: string;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
      <div className="mb-3">
        <h3 className="text-sm font-extrabold text-[#111322]">{title}</h3>
        {subtitle ? <p className="text-[11px] text-[#5e6473]">{subtitle}</p> : null}
      </div>
      {items.length === 0 ? (
        <div className="flex h-32 items-center justify-center rounded-xl bg-[#f7f6fc] text-xs text-[#5e6473]">
          No recorded rows yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => {
            const widthPct = Math.max(3, Math.round((item.value / maxVal) * 100));
            return (
              <div key={item.label} className="space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-[#111322]">{item.label}</span>
                  <span className="shrink-0 font-mono font-bold text-[#111322]">
                    {formatValue(item.value)}
                    {item.meta ? <span className="ml-1 font-sans text-[11px] text-[#5e6473]">({item.meta})</span> : null}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#efeafe]">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${widthPct}%`, backgroundColor: accentColor }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SvgAreaSeriesChart({
  title,
  subtitle,
  points,
  formatValue = (v) => String(v),
  stroke = "#5B3DF5"
}: {
  title: string;
  subtitle?: string;
  points: ChartDatum[];
  formatValue?: (v: number) => string;
  stroke?: string;
}) {
  if (points.length === 0) {
    return (
      <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
        <h3 className="text-sm font-extrabold text-[#111322]">{title}</h3>
        {subtitle ? <p className="text-[11px] text-[#5e6473]">{subtitle}</p> : null}
        <div className="mt-3 flex h-36 items-center justify-center rounded-xl bg-[#f7f6fc] text-xs text-[#5e6473]">
          No time-series points recorded yet.
        </div>
      </div>
    );
  }

  const width = 460;
  const height = 140;
  const pad = 16;
  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const stepX = points.length > 1 ? (width - pad * 2) / (points.length - 1) : 0;

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? width / 2 : pad + idx * stepX;
    const y = height - pad - (p.value / maxVal) * (height - pad * 2);
    return { x, y, ...p };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x} ${height - pad} L ${coords[0].x} ${height - pad} Z`
      : "";

  return (
    <div className="rounded-2xl border border-[#e4e6f0] bg-white p-4">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#111322]">{title}</h3>
          {subtitle ? <p className="text-[11px] text-[#5e6473]">{subtitle}</p> : null}
        </div>
        <span className="text-xs font-bold text-[#5b3df5]">
          Peak: {formatValue(Math.max(...points.map((p) => p.value)))}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-36 w-full overflow-visible">
        <defs>
          <linearGradient id={`grad-${title.replace(/\W+/g, "")}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {areaPath ? (
          <path d={areaPath} fill={`url(#grad-${title.replace(/\W+/g, "")})`} />
        ) : null}
        {coords.length > 1 ? (
          <path d={linePath} fill="none" stroke={stroke} strokeWidth={2.5} strokeLinecap="round" />
        ) : null}
        {coords.map((c) => (
          <g key={c.label}>
            <circle cx={c.x} cy={c.y} r={4} fill={stroke} stroke="#ffffff" strokeWidth={1.5}>
              <title>{`${c.label}: ${formatValue(c.value)}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] font-medium text-[#5e6473]">
        <span>{points[0]?.label}</span>
        <span>{points[Math.floor(points.length / 2)]?.label}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}
