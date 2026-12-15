import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Clock, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Row, Source } from "../../shared/source.ts";
import { Mark } from "./Mark";
import { PriceChart } from "./PriceChart";

type Props = {
  id: string;
  source: Source;
  /** Whether there is a source one step deeper. */
  has: (id: string) => boolean;
  onBack?: () => void;
  onDeeper: (id: string) => void;
  onClose: () => void;
};

/** Where a figure comes from, and from there one step deeper at a time. */
export function SourcePane({ id, source, has, onBack, onDeeper, onClose }: Props) {
  const pane = useRef<HTMLElement>(null);

  // Over the conversation, on a small screen, the pane takes the focus.
  useEffect(() => {
    if (!matchMedia("(min-width: 1100px)").matches) pane.current?.focus({ preventScroll: true });
  }, [id]);

  return (
    <aside
      ref={pane}
      tabIndex={-1}
      aria-label={source.title}
      className="pane-in absolute inset-0 z-10 flex flex-col bg-surface-raised outline-none sm:left-auto sm:w-96 sm:border-l sm:max-[1100px]:shadow-elevation-3 min-[1100px]:static min-[1100px]:flex-none"
    >
      <header className="flex h-14 flex-none items-center justify-between px-4">
        {onBack ? (
          <button className="icon-btn" aria-label="Back" onClick={onBack}>
            <ArrowLeft className="size-4.5" strokeWidth={1.75} />
          </button>
        ) : (
          <span />
        )}
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <X className="size-4.5" strokeWidth={1.75} />
        </button>
      </header>

      <div key={id} className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-8">
        <h2 className="text-sm text-balance text-content-secondary">{source.title}</h2>
        {!source.chart && <p className={`mt-1 text-2xl tracking-tight text-balance tabular-nums ${/^[A-Z]/.test(source.figure) ? "font-medium" : "font-mono"}`}>{source.figure}</p>}
        {source.say && <p className="mt-4 leading-relaxed">{source.say}</p>}
        {source.chart && <PriceChart chart={source.chart} />}

        {source.rows && source.rows.length > 0 && (
          <ul className="mt-6 divide-y border-y">
            {source.rows.map((row, i) => (
              <li key={i}>
                <SourceRow row={row.to && has(row.to) ? row : { ...row, to: undefined }} onDeeper={onDeeper} />
              </li>
            ))}
          </ul>
        )}
        {source.total && (
          <p className="flex items-baseline justify-between gap-4 py-4 font-medium">
            {source.total.label}
            <span className="pr-6 font-mono text-sm tabular-nums">{source.total.value}</span>
          </p>
        )}

        {source.events && (
          <ol className="mt-7">
            {source.events.map((event, i) => (
              <li key={i} className="relative flex gap-4 pb-7 last:pb-0">
                {i < source.events!.length - 1 && <span className="absolute top-9 bottom-1 left-4 w-px bg-border-strong" />}
                <span
                  className={`grid size-8 flex-none place-items-center rounded-full border ${
                    event.mark === "free" ? "border-accent bg-accent text-surface-raised" : event.mark === "wait" ? "border-dashed border-border-strong text-content-secondary" : ""
                  }`}
                >
                  {event.logo && <Mark name={event.logo} className="size-4.5" />}
                  {event.mark === "free" && <Check className="size-4" strokeWidth={2.5} />}
                  {event.mark === "wait" && <Clock className="size-4" strokeWidth={1.75} />}
                </span>
                <span>
                  <span className="block text-sm text-content-secondary">{event.day}</span>
                  <span className="block">{event.what}</span>
                </span>
              </li>
            ))}
          </ol>
        )}

        {source.link && (
          <a href={source.link.href} target="_blank" rel="noreferrer" className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm text-content-secondary transition-colors hover:text-content-primary">
            {source.link.logo && <Mark name={source.link.logo} className="size-4.5" />}
            {source.link.label}
            <ArrowUpRight className="size-4" strokeWidth={1.75} />
          </a>
        )}
      </div>
    </aside>
  );
}

function SourceRow({ row, onDeeper }: { row: Row; onDeeper: (id: string) => void }) {
  const inside = (
    <>
      {row.logo && <Mark name={row.logo} />}
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{row.label}</span>
        {row.note && <span className="block text-[0.8125rem] text-content-secondary tabular-nums">{row.note}</span>}
      </span>
      <span className="font-mono text-sm whitespace-nowrap tabular-nums">{row.value}</span>
      <ChevronRight className={`-ml-1 size-4 flex-none text-content-tertiary ${row.to ? "" : "invisible"}`} strokeWidth={1.75} />
    </>
  );
  const look = "flex min-h-14 w-full items-center gap-3 py-2.5 text-left";
  if (!row.to) return <div className={look}>{inside}</div>;
  return (
    <button className={`${look} transition-colors hover:text-accent`} onClick={() => onDeeper(row.to!)}>
      {inside}
    </button>
  );
}
