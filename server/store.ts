import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config.ts";

// Who is connected, in one file only this user can read. The browser holds
// a random session id; the tokens never leave the server.

export type Grant = { access: string; refresh: string; expires: number };
type Pending = { state: string; verifier: string; until: number; demo?: boolean };
export type Session = { grant?: Grant; pending?: Pending };
type Store = {
  /** Our client id at each TaxMaxi, by its address and ours. */
  clients: Record<string, string>;
  sessions: Record<string, Session>;
  /** Dollars Claude cost on the last day it was asked. */
  spent?: { day: string; dollars: number };
};

export function read(): Store {
  try {
    return JSON.parse(readFileSync(config.store, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { clients: {}, sessions: {} };
    throw err;
  }
}

export function change(edit: (store: Store) => void) {
  const store = read();
  edit(store);
  mkdirSync(dirname(config.store), { recursive: true, mode: 0o700 });
  const next = `${config.store}.new`;
  writeFileSync(next, JSON.stringify(store), { mode: 0o600 });
  renameSync(next, config.store);
}
