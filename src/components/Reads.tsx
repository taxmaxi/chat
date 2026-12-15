import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { nameOf, tools, type ReadPart } from "../../shared/messages.ts";
import { Mark } from "./Mark";

const names: Record<string, string> = { taxmaxi: "TaxMaxi", helius: "Helius", coingecko: "Coingecko" };
const whatOf = (read: ReadPart) => tools[nameOf(read)].what(read.input ?? {});

/** What the agent looked up: one line, with each lookup a press away. */
export function Reads({ reads, thinking }: { reads: ReadPart[]; thinking: boolean }) {
  const [open, setOpen] = useState(false);
  const now = reads.find((r) => r.state !== "output-available" && r.state !== "output-error");
  const used = [...new Set(reads.flatMap((r) => tools[nameOf(r)].by))];
  const done = `Checked ${used.map((u) => names[u]).join(", ").replace(/, ([^,]*)$/, " and $1")}`;

  return (
    <div className="text-sm text-content-secondary">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="-my-2 flex min-h-11 items-center gap-2.5 text-left transition-colors hover:text-content-primary">
        <span className="flex gap-1.5">
          {used.map((u) => (
            <Mark key={u} name={u} className="size-4.5" />
          ))}
        </span>
        <span className={now || thinking ? "reading" : ""}>{now ? `Checking ${whatOf(now)}` : thinking ? "Thinking" : done}</span>
        <ChevronDown className={`size-4 flex-none transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={1.75} />
      </button>
      {open && (
        <ul className="rise mt-2 divide-y rounded-2xl border">
          {reads.map((read) => (
            <li key={read.toolCallId} className="flex flex-wrap items-center gap-x-3 px-4 py-3">
              <Mark name={tools[nameOf(read)].by.at(-1)!} className="size-4.5" />
              <span className="flex-1 first-letter:uppercase">{whatOf(read)}</span>
              <span className="text-content-primary tabular-nums">{read.state === "output-available" ? read.output.found : read.state === "output-error" ? "No answer" : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
