import { useRef, useState } from "react";
import { amount, eur } from "../../shared/format.ts";
import { gainRef, most, sell, yearRef, type Sale, type SaleLot } from "../../shared/sale.ts";

type Cell = { units: number; state: SaleLot["state"] };

/** The coins in the order a sale takes them: one by one when they are few, else by what they are for tax. */
function cellsOf(sale: Sale): Cell[] {
  const few = sale.held <= 24 && sale.lots.every((l) => Number.isInteger(l.units));
  if (few) return sale.lots.flatMap((l) => Array.from({ length: l.units }, () => ({ units: 1, state: l.state })));
  const cells: Cell[] = [];
  for (const lot of sale.lots) {
    const last = cells.at(-1);
    if (last?.state === lot.state) last.units += lot.units;
    else cells.push({ units: lot.units, state: lot.state });
  }
  return cells;
}

const looks = {
  free: { box: "border-accent/40 bg-accent-soft", fill: "bg-accent", said: "tax-free" },
  taxed: { box: "border-attention/40 bg-attention-soft", fill: "bg-attention", said: "held under a year" },
  unsure: { box: "border-dashed border-border-strong bg-surface-sunken", fill: "bg-content-tertiary", said: "with an open question" },
};

type Props = { sale: Sale; source?: string; onSource: (id: string) => void };

/** The coins held as a bar: drag across it to sell more or fewer. */
export function SaleCard({ sale, source, onSource }: Props) {
  const [units, setUnits] = useState(sale.units);
  const dragging = useRef(false);
  const top = most(sale);
  const now = sell(sale, units);
  const id = yearRef(sale, units);
  const own = gainRef(sale, units);
  const cells = cellsOf(sale);

  // A drag settles on the figures worth stopping at; the arrow keys don't.
  function move(to: number) {
    const stops = [0, sale.held, ...(top === null ? [] : [top])];
    const stop = dragging.current && sale.step < 1 + sale.held / 100 ? stops.find((s) => Math.abs(s - to) < sale.held * 0.015) : undefined;
    setUnits(stop ?? (to > sale.held - sale.step ? sale.held : Number(to.toFixed(9))));
  }

  const scale = Math.max(sale.limit, sale.soFar, now.year, sell(sale, sale.held).year, top === null ? 0 : sell(sale, top).year) * 1.08;
  const share = (cents: number) => Math.max(0, Math.min(100, (cents / scale) * 100));
  const [soFar, limit] = [share(sale.soFar), share(sale.limit)];
  const wasOver = Math.round(sale.soFar) >= sale.limit;
  const verdict = !now.over ? "No tax" : wasOver && now.gain <= 0 ? "No extra tax" : "All gains taxable";

  let start = 0;
  return (
    <div className="rise rounded-2xl border bg-surface-card p-4 shadow-elevation-1 sm:p-5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-2xl font-medium tracking-tight tabular-nums">
          Sell {amount(units)} {sale.symbol}
        </span>
        <span className={`flex-none text-right text-sm font-medium ${now.over && verdict !== "No extra tax" ? "text-attention" : "text-accent"}`}>{verdict}</span>
      </div>

      <div className="relative mt-4 rounded-lg has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-accent">
        <div className="flex gap-1" aria-hidden="true">
          {cells.map((cell, i) => {
            const sold = Math.max(0, Math.min(1, (units - start) / cell.units));
            start += cell.units;
            const look = looks[cell.state];
            const turns = i > 0 && cells[i - 1].state !== cell.state && cells.length > 8;
            return (
              <span key={i} style={{ flexGrow: cell.units }} className={`relative h-11 min-w-1 basis-0 overflow-hidden rounded-md border ${look.box} ${turns ? "ml-2" : ""}`}>
                <span className={`absolute -inset-px ${look.fill}`} style={{ clipPath: `inset(0 ${(1 - sold) * 100}% 0 0)` }} />
              </span>
            );
          })}
        </div>
        <input
          type="range"
          min={0}
          max={sale.held}
          step={sale.step === 1 ? 1 : "any"}
          value={units}
          aria-label={`${sale.symbol} to sell`}
          aria-valuetext={`${amount(units)} ${sale.symbol}, gains in ${sale.year} ${eur(now.year)}`}
          onPointerDown={() => (dragging.current = true)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onKeyDown={(e) => {
            const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
            if (!way) return;
            e.preventDefault();
            const by = sale.step === 1 && sale.held <= 24 ? 1 : sale.held / 100;
            move(Math.max(0, Math.min(sale.held, Math.round((units + way * by) / sale.step) * sale.step)));
          }}
          onChange={(e) => {
            const to = Number(e.target.value);
            move(to >= sale.held ? sale.held : Math.round(to / sale.step) * sale.step);
          }}
          className="absolute inset-0 m-0 size-full cursor-ew-resize touch-pan-y opacity-0"
        />
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-content-secondary tabular-nums">
        {(["free", "taxed", "unsure"] as const).map((state) => {
          const of = sale.lots.filter((l) => l.state === state).reduce((sum, l) => sum + l.units, 0);
          return (
            of > 0 && (
              <li key={state} className="flex items-center gap-1.5">
                <span className={`size-2.5 rounded-[3px] ${looks[state].fill}`} aria-hidden="true" />
                {amount(of)} {looks[state].said}
              </li>
            )
          );
        })}
      </ul>

      <div className="mt-5 border-t pt-4">
        <div className="mb-2 flex items-baseline justify-between gap-4 text-sm">
          <span className="text-content-secondary">This sale</span>
          <button className="figure font-mono" aria-pressed={source === own} onClick={() => onSource(own)}>
            {Math.round(now.gain) > 0 && "+"}
            {eur(now.gain)}
          </button>
        </div>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <span className="text-content-secondary">Gains in {sale.year}</span>
          <button className="figure font-mono" aria-pressed={source === id} onClick={() => onSource(id)}>
            {eur(now.year)}
          </button>
        </div>
        <div className="relative mt-3 h-2 rounded-full bg-surface-sunken" aria-hidden="true">
          <span
            className={`absolute inset-y-0 left-0 w-full rounded-full transition-[clip-path,background-color] duration-200 ease-[var(--ease-out-strong)] motion-reduce:transition-none ${now.over ? "bg-attention" : "bg-accent"}`}
            style={{ clipPath: `inset(0 ${100 - share(now.year)}% 0 0 round 99px)` }}
          />
          {soFar > 0 && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-surface-card" style={{ left: `${soFar}%` }} />}
          <span className="absolute -inset-y-1.5 w-0.5 rounded-full bg-content-primary" style={{ left: `${limit}%` }} />
        </div>
        <div className="relative mt-2.5 h-4 text-xs whitespace-nowrap text-content-secondary">
          {soFar > 4 && Math.abs(limit - soFar) > 20 && (
            <span className={`absolute ${soFar > 90 ? "right-0" : "-translate-x-1/2"}`} style={soFar > 90 ? undefined : { left: `${soFar}%` }}>
              So far
            </span>
          )}
          <span className={`absolute ${limit > 85 ? "right-0" : "-translate-x-1/2"}`} style={limit > 85 ? undefined : { left: `${limit}%` }}>
            {eur(sale.limit).replace(".00", "")} limit
          </span>
        </div>
      </div>
    </div>
  );
}
