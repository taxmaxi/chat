import { useChat } from "@ai-sdk/react";
import { Menu } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { ChatEntry } from "../App";
import type { Shown } from "../books";
import { Answer } from "./Answer";
import { Asks } from "./Asks";
import { Composer } from "./Composer";
import { Mark } from "./Mark";

type Props = {
  entry: ChatEntry;
  shown: Shown;
  source?: string;
  onSource: (id: string) => void;
  onMenu: () => void;
  onAsked: (text: string) => void;
};

/** TaxMaxi, or the user there, said no. */
const declined = new URLSearchParams(location.search).get("connect") === "failed";

export function Conversation({ entry, shown, source, onSource, onMenu, onAsked }: Props) {
  const { messages, sendMessage, regenerate, status, error, stop } = useChat({ chat: entry.chat });
  const busy = status === "submitted" || status === "streaming";
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  // Follow the answer as it grows, unless the reader scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  function ask(text: string) {
    if (busy) return;
    atEnd.current = true;
    onAsked(text);
    void sendMessage({ text });
  }

  const empty = messages.length === 0;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 flex-none items-center gap-2 px-4 md:px-6">
        <button className="icon-btn md:hidden" aria-label="Open menu" onClick={onMenu}>
          <Menu className="size-5" strokeWidth={1.75} />
        </button>
        <h1 className={`min-w-0 flex-1 truncate text-sm font-medium ${shown.demo ? "max-sm:invisible" : ""}`}>{entry.title}</h1>
        {shown.demo && (
          <>
            <span className="flex-none rounded-full border px-2.5 py-1 text-xs text-content-secondary">{declined ? "TaxMaxi wasn’t connected" : "Demo wallet"}</span>
            <a href="/api/connect" className="btn btn-secondary h-9!">
              <Mark name="taxmaxi" className="size-4.5" />
              Connect TaxMaxi
            </a>
          </>
        )}
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 md:px-6 ${empty ? "flex flex-col justify-end" : ""}`}
      >
        {empty ? (
          <div className="mx-auto w-full max-w-2xl pb-6">
            <h2 className="mb-5 text-2xl font-semibold tracking-tight text-balance md:text-3xl">What do you want to know about your crypto?</h2>
            <Asks asks={shown.starters} onAsk={ask} />
          </div>
        ) : (
          <div role="log" aria-label="Conversation" className="mx-auto flex max-w-2xl flex-col gap-8 pt-4 pb-10">
            {messages.map((message, i) =>
              message.role === "user" ? (
                <p key={message.id} className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-accent-soft px-4 py-2.5 leading-relaxed wrap-anywhere whitespace-pre-wrap">
                  {message.parts.map((p) => (p.type === "text" ? p.text : ""))}
                </p>
              ) : (
                <Answer
                  key={message.id}
                  message={message}
                  busy={busy && i === messages.length - 1}
                  source={source}
                  has={(id) => Boolean(shown.source(id, messages))}
                  onSource={onSource}
                />
              ),
            )}
            {status === "submitted" && <p className="reading text-sm text-content-secondary">Thinking</p>}
            {error && <Trouble said={error.message} demo={shown.demo} onAgain={() => void regenerate()} />}
          </div>
        )}
      </div>

      <div className="relative flex-none px-4 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-8 before:bg-linear-to-t before:from-surface-raised before:to-transparent pb-[max(1rem,env(safe-area-inset-bottom))] md:px-6 md:pb-5">
        <div className="mx-auto max-w-2xl">
          <Composer busy={busy} onAsk={ask} onStop={stop} />
          <p className="mt-2.5 text-center text-xs leading-5 text-balance text-content-secondary">
            Answers are written by Claude. Anthropic gets your question and the figures it needs.
          </p>
          <ul className="flex flex-wrap justify-center gap-x-4 text-xs text-content-secondary">
            {links.map(([label, href]) => (
              <li key={label}>
                <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center underline-offset-2 transition-colors hover:text-content-primary hover:underline">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

const links = [
  ["Powered by Coingecko API", "https://www.coingecko.com/en/api?utm_source=taxmaxi&utm_medium=referral"],
  ["Imprint", "https://www.taxmaxi.com/imprint"],
  ["Privacy", "https://www.taxmaxi.com/privacy"],
];

const connect = (label: string) => (
  <a href="/api/connect" className="btn btn-secondary">
    {label}
  </a>
);

/** Why there is no answer, and what to do about it. */
function Trouble({ said, demo, onAgain }: { said: string; demo: boolean; onAgain: () => void }) {
  const again = (
    <button className="btn btn-secondary" onClick={onAgain}>
      Try again
    </button>
  );
  const [what, next] = said.includes("limit_visitor")
    ? demo
      ? ["That’s all the demo answers in a day. Connect TaxMaxi to ask about your own coins.", connect("Connect TaxMaxi")]
      : ["That’s all for today. Come back tomorrow.", null]
    : said.includes("limit_day")
      ? ["Too many questions came in today. Come back tomorrow.", null]
      : said.includes("too_long")
        ? ["This chat got too long. Start a new one.", null]
        : said.includes("not_connected")
          ? demo
            ? ["The demo wallet isn’t connected right now.", connect("Connect TaxMaxi")]
            : ["TaxMaxi isn’t connected any more.", connect("Connect again")]
          : ["I couldn’t finish that answer.", again];
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4">
      {what}
      {next}
    </div>
  );
}
