import Markdown from "react-markdown";
import { isRead, type Message } from "../../shared/messages.ts";
import { Reads } from "./Reads";
import { SaleCard } from "./SaleCard";

type Props = {
  message: Message;
  busy: boolean;
  source?: string;
  /** Whether a reference leads anywhere: one that doesn’t is shown as plain text. */
  has: (id: string) => boolean;
  onSource: (id: string) => void;
};

/** A link or bold text still being written has no end yet: show it without its marks. */
function closed(text: string) {
  const whole = text.replace(/\[([^\]]*)(\](\([^)]*)?)?$/, "$1");
  return (whole.match(/\*\*/g)?.length ?? 0) % 2 ? `${whole.trimEnd()}**` : whole;
}

export function Answer({ message, busy, source, has, onSource }: Props) {
  const reads = message.parts.filter(isRead);
  const writing = message.parts.at(-1)?.type === "text";
  const sale = reads.flatMap((r) => (r.state === "output-available" && r.output.sale ? [r.output.sale] : [])).at(-1);
  return (
    <article className="flex flex-col gap-4">
      {reads.length > 0 ? <Reads reads={reads} thinking={busy && !writing} /> : busy && !writing && <p className="reading text-sm text-content-secondary">Thinking</p>}
      {message.parts.map((part, i) => {
        switch (part.type) {
          case "text":
            return (
              <div key={i} className="answer leading-7 wrap-anywhere">
                <Markdown
                  // A picture's address is asked for unseen, and could carry a figure with it.
                  disallowedElements={["img"]}
                  components={{
                    a: ({ href = "", children }) =>
                      href.startsWith("#") && has(href.slice(1)) ? (
                        <button className="figure" aria-pressed={source === href.slice(1)} onClick={() => onSource(href.slice(1))}>
                          {children}
                        </button>
                      ) : (
                        // Any other address was made up, or came off the chain.
                        <>{children}</>
                      ),
                  }}
                >
                  {closed(part.text)}
                </Markdown>
              </div>
            );
          default:
            return null;
        }
      })}
      {sale && !busy && <SaleCard key={sale.id} sale={sale} source={source} onSource={onSource} />}
    </article>
  );
}
