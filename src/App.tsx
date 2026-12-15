import { Chat } from "@ai-sdk/react";
import { useEffect, useRef, useState } from "react";
import type { Message } from "../shared/messages.ts";
import { load, type Shown } from "./books";
import { Conversation } from "./components/Conversation";
import { Mark } from "./components/Mark";
import { Sidebar } from "./components/Sidebar";
import { SourcePane } from "./components/SourcePane";

export type ChatEntry = { id: string; title: string; chat: Chat<Message> };

const fresh = (shown: Shown): ChatEntry => {
  const id = crypto.randomUUID();
  return { id, title: "New chat", chat: new Chat<Message>({ id, transport: shown.transport() }) };
};

/** Reads whose books to show, then shows them. */
export function App() {
  const [shown, setShown] = useState<Shown | null>();
  const [failed, setFailed] = useState(false);

  function start() {
    setFailed(false);
    load().then(setShown, (err) => {
      console.error(err);
      setFailed(true);
    });
  }
  useEffect(start, []);

  if (shown) return <Desk shown={shown} />;
  if (shown === null) return <Connect />;
  return (
    <div className="grid h-dvh place-items-center">
      <div role="status" className="flex flex-col items-center gap-4 text-sm text-content-secondary">
        <Mark name="taxmaxi" className={`size-8 ${failed ? "" : "reading"}`} />
        {failed ? "TaxMaxi didn’t answer." : "Opening your books"}
        {failed && (
          <button className="btn btn-primary" onClick={start}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

/** No demo here, and nobody's books yet. */
function Connect() {
  return (
    <main className="grid h-dvh place-items-center px-6">
      <div className="flex max-w-sm flex-col items-center gap-6 text-center">
        <Mark name="taxmaxi" className="size-10" />
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Ask what selling your crypto does to your German tax</h1>
        <a href="/api/connect" className="btn btn-primary">
          Connect TaxMaxi
        </a>
      </div>
    </main>
  );
}

function Desk({ shown }: { shown: Shown }) {
  const [chats, setChats] = useState<ChatEntry[]>([]);
  const [current, setCurrent] = useState(() => fresh(shown));
  // The sources opened one from another; the last is on show.
  const [trail, setTrail] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  const listed = chats.includes(current);
  const sourceOf = (id: string) => shown.source(id, current.chat.messages);
  const source = trail.length ? sourceOf(trail.at(-1)!) : undefined;

  function open(id: string) {
    opener.current = document.activeElement as HTMLElement | null;
    setMenu(false);
    setTrail(trail.length === 1 && trail[0] === id ? [] : [id]);
  }

  function close() {
    setTrail([]);
    opener.current?.focus({ preventScroll: true });
  }

  function pick(next: ChatEntry) {
    setCurrent(next);
    setTrail([]);
    setMenu(false);
  }

  // A new chat joins the list with its first question, which names it.
  function asked(text: string) {
    if (listed) return;
    const named = { ...current, title: text };
    setChats([named, ...chats]);
    setCurrent(named);
  }

  async function disconnect() {
    await fetch("/api/disconnect", { method: "POST" });
    location.assign("/");
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (menu) setMenu(false);
      else if (trail.length) close();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-dvh">
      <Sidebar
        chats={chats}
        wallets={shown.wallets}
        current={current}
        open={menu}
        source={trail[0]}
        onClose={() => setMenu(false)}
        onPick={pick}
        onNew={() => pick(fresh(shown))}
        onWallet={open}
        onDisconnect={shown.demo ? undefined : disconnect}
      />
      <main className="relative flex min-w-0 flex-1 overflow-hidden bg-surface-raised md:my-2 md:mr-2 md:rounded-2xl md:border md:shadow-elevation-1">
        <Conversation
          key={current.id}
          entry={current}
          shown={shown}
          source={trail[0]}
          onSource={open}
          onMenu={() => setMenu(true)}
          onAsked={asked}
        />
        {source && (
          <SourcePane
            id={trail.at(-1)!}
            source={source}
            has={(id) => Boolean(sourceOf(id))}
            onBack={trail.length > 1 ? () => setTrail(trail.slice(0, -1)) : undefined}
            onDeeper={(id) => setTrail([...trail, id])}
            onClose={close}
          />
        )}
      </main>
    </div>
  );
}
