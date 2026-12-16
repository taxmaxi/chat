import { DefaultChatTransport } from "ai";
import { foundIn, isRead, type Books, type Message } from "../shared/messages.ts";
import { saleSource } from "../shared/sale.ts";
import type { Source } from "../shared/source.ts";

/** A chat as it is sent: the sources and sales behind the figures stay on the screen. */
const slim = (messages: Message[]) =>
  messages.map((m) => ({ ...m, parts: m.parts.map((p) => (isRead(p) && p.state === "output-available" ? { ...p, output: { data: p.output.data } } : p)) }));

// Whose books the screen shows: the user's once TaxMaxi is connected, the
// demo wallet's until then.

export type Shown = Pick<Books, "wallets" | "starters"> & {
  demo: boolean;
  transport: () => DefaultChatTransport<Message>;
  /** Where a figure comes from; undefined for a reference nothing gave. */
  source: (id: string, messages: Message[]) => Source | undefined;
};

const shownOf = (books: Books): Shown => ({
  demo: Boolean(books.demo),
  wallets: books.wallets,
  starters: books.starters,
  transport: () =>
    new DefaultChatTransport<Message>({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages }) => ({ body: { messages: slim(messages), demo: Boolean(books.demo) } }),
    }),
  source: (id, messages) => {
    const { sources, sales } = foundIn(messages);
    return sources[id] ?? books.sources[id] ?? saleSource(sales, id);
  },
});

/** The books to open with, null for none, or why they could not be read. */
export async function load(): Promise<Shown | null> {
  let res = await fetch("/api/books");
  // A sign-in that just ended is like none: ask again for the demo's.
  if (res.status === 401) res = await fetch("/api/books");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`The books answered ${res.status}`);
  const books: Books | null = await res.json();
  return books && shownOf(books);
}
