// Where a figure comes from: what opens beside the conversation.

export type Row = {
  label: string;
  note?: string;
  value: string;
  /** A brand under /logos, the address of a coin's picture, or "letter:U" for a coin with none. */
  logo?: string;
  /** The source one step deeper. */
  to?: string;
};

export type Event = { day: string; what: string; logo?: string; mark?: "free" | "wait" };

export type Chart = {
  symbol: string;
  /** A price a day, the oldest first: a time in ms, and cents. */
  prices: [at: number, cents: number][];
  /** The ISO days the user bought on. */
  bought: string[];
};

export type Source = {
  title: string;
  figure: string;
  /** One or two sentences, only where the figure needs them. */
  say?: string;
  rows?: Row[];
  total?: Row;
  events?: Event[];
  chart?: Chart;
  link?: { label: string; href: string; logo?: string };
};

export type Sources = Record<string, Source>;
