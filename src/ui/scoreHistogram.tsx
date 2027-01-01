import { useState } from "react";
import { useWidth } from "./width";

/** How someone scores, 1 to 10. Their most common score is the one drawn in white. */
export function ScoreHistogram({ hist, height = 150, label = "Your scores" }: { hist: number[]; height?: number; label?: string }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...hist);
  const mode = hist.indexOf(max);
  const plot = height - 40, bw = width / 10;
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={`${label}: ${hist.map((n, i) => `${n} scored ${i + 1}`).join(", ")}.`}>
        {hist.map((n, i) => {
          const h = Math.max(2, (n / max) * plot);
          return <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={i * bw + 4} y={18 + plot - h} width={bw - 8} height={h} rx={3} fill={i === mode ? "var(--color-fg)" : "oklch(1 0 0 / 0.22)"} opacity={hover === null || hover === i ? 1 : 0.5} />
            {(i === mode || hover === i) && <text x={(i + 0.5) * bw} y={12 + plot - h} textAnchor="middle" className="fill-fg text-[12px] font-semibold tabular-nums">{n}</text>}
            <text x={(i + 0.5) * bw} y={height - 6} textAnchor="middle" className="fill-fg-faint text-caption tabular-nums">{i + 1}</text>
            <rect x={i * bw} y={0} width={bw} height={height} fill="transparent" />
          </g>;
        })}
      </svg>}
    </div>
  );
}
