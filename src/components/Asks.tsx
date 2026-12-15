import { CornerDownRight } from "lucide-react";

/** Questions to pick instead of typing. */
export function Asks({ asks, onAsk }: { asks: string[]; onAsk: (text: string) => void }) {
  return (
    <ul className="-mx-3">
      {asks.map((ask) => (
        <li key={ask}>
          <button
            onClick={() => onAsk(ask)}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-content-secondary transition-colors hover:bg-surface-sunken hover:text-content-primary"
          >
            <CornerDownRight className="size-4 flex-none" strokeWidth={1.75} />
            {ask}
          </button>
        </li>
      ))}
    </ul>
  );
}
