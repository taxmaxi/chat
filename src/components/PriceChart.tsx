import { useState, type PointerEvent } from "react";
import { day, price } from "../../shared/format.ts";
import type { Chart } from "../../shared/source.ts";

const W = 336;
const H = 168;
const DAY = 86_400_000;

/** A year of the price with the user's purchases on it; point at a day to read it. */
export function PriceChart({ chart }: { chart: Chart }) {
  const { prices, symbol } = chart;
  const [at, setAt] = useState<number | null>(null);
  const end = prices.length - 1;
  const i = at ?? end;
  const [when, cents] = prices[i];

  const all = prices.map(([, c]) => c);
  const low = Math.min(...all) * 0.96;
  const high = Math.max(...all) * 1.02;
  const x = (n: number) => (end ? (n / end) * W : W);
  const y = (c: number) => H - ((c - low) / (high - low)) * H;
  const line = all.map((c, n) => `${n ? "L" : "M"}${x(n).toFixed(1)} ${y(c).toFixed(1)}`).join("");
  const bought = chart.bought.map((d) => prices.findIndex(([t]) => t >= Date.parse(d) && t < Date.parse(d) + DAY)).filter((n) => n >= 0);

  function move(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const near = Math.round(((e.clientX - box.left) / box.width) * end);
    setAt(Math.max(0, Math.min(end, bought.find((b) => Math.abs(b - near) <= 4) ?? near)));
  }

  return (
    <>
      <p className="mt-1 font-mono text-2xl tracking-tight tabular-nums">{price(cents)}</p>
      <p className="mt-1 text-sm text-content-secondary tabular-nums">{at === null || i === end ? "Now" : bought.includes(i) ? `You bought on ${day(new Date(when))}` : day(new Date(when))}</p>
      {end > 0 && (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`The ${symbol} price since ${day(new Date(prices[0][0]))}, now ${price(all[end])}.${bought.length ? ` You bought on ${bought.map((b) => day(new Date(prices[b][0]))).join(" and ")}.` : ""}`}
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={() => setAt(null)}
            className="mt-5 w-full cursor-crosshair touch-pan-y overflow-visible"
          >
            <path d={`${line}L${W} ${H}L0 ${H}Z`} fill="var(--accent-soft)" />
            <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.75" strokeLinejoin="round" />
            {bought.map((b) => (
              <circle key={b} cx={x(b)} cy={y(all[b])} r="5" fill="var(--surface-raised)" stroke="var(--accent)" strokeWidth="2" />
            ))}
            {at !== null && <line x1={x(i)} x2={x(i)} y1="0" y2={H} stroke="var(--border-strong)" />}
            <circle cx={x(i)} cy={y(cents)} r="4" fill="var(--accent)" />
          </svg>
          <div className="mt-2 flex justify-between text-xs text-content-secondary">
            <span>{day(new Date(prices[0][0]))}</span>
            <span>Today</span>
          </div>
        </>
      )}
    </>
  );
}
