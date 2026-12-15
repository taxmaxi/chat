import type { UIMessage } from "ai";
import type { Sale } from "./sale.ts";
import type { Sources } from "./source.ts";

// The shape of the conversation, the same on the server and the screen.

export type ToolInput = { coin?: string; year?: number };

type Tool = { by: string[]; what: (input: ToolInput) => string };

/** Who answers a tool, and what the screen says it looks at. */
export const tools = {
  holdings: { by: ["taxmaxi"], what: (i) => `your ${i.coin ?? "coins"}` },
  what_if_sell: { by: ["taxmaxi", "coingecko"], what: (i) => `what selling ${i.coin ?? "it"} would do` },
  get_under_limit: { by: ["taxmaxi", "coingecko"], what: () => "what selling at a loss would do" },
  tax_year: { by: ["taxmaxi"], what: (i) => (i.year ? `your taxes for ${i.year}` : "your tax years") },
  transactions: { by: ["taxmaxi"], what: (i) => `your ${i.coin ? `${i.coin} ` : ""}transactions` },
  open_questions: { by: ["taxmaxi"], what: (i) => (i.year ? `what’s still open for ${i.year}` : "what’s still open") },
  market: { by: ["coingecko"], what: (i) => `the ${i.coin ? `${i.coin} ` : ""}price` },
  new_activity: { by: ["helius"], what: () => "what moved since the last sync" },
} satisfies Record<string, Tool>;

export type ToolName = keyof typeof tools;

/** What a tool found. The model is given only data; the rest is the screen's. */
export type Found = {
  found: string;
  data?: unknown;
  sources: Sources;
  sale?: Sale;
};

export type Message = UIMessage<never, never, Record<ToolName, { input: ToolInput; output: Found }>>;
export type Part = Message["parts"][number];
export type ReadPart = Extract<Part, { type: `tool-${ToolName}` }>;

export const isRead = (part: Part): part is ReadPart => part.type.startsWith("tool-");
export const nameOf = (read: ReadPart) => read.type.slice("tool-".length) as ToolName;

/** Everything the tools of a conversation found, by its reference. */
export function foundIn(messages: Message[]) {
  const sources: Sources = {};
  const sales: Record<string, Sale> = {};
  for (const part of messages.flatMap((m) => m.parts)) {
    if (!isRead(part) || part.state !== "output-available") continue;
    Object.assign(sources, part.output.sources);
    if (part.output.sale) sales[part.output.sale.id] = part.output.sale;
  }
  return { sources, sales };
}

/** One of the user's wallets or accounts, for the sidebar. */
export type WalletCard = { ref: string; name: string; logo: string; colour: string; value: number };

/** What the screen knows of the user before a question is asked. */
export type Books = { /** The demo's books, not the visitor's. */ demo?: boolean; wallets: WalletCard[]; sources: Sources; starters: string[] };
