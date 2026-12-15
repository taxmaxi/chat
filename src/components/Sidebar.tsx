import { SquarePen, Unplug } from "lucide-react";
import type { ChatEntry } from "../App";
import { eur } from "../../shared/format.ts";
import type { WalletCard } from "../../shared/messages.ts";
import { Mark } from "./Mark";

type Props = {
  chats: ChatEntry[];
  wallets: WalletCard[];
  current: ChatEntry;
  open: boolean;
  source?: string;
  onClose: () => void;
  onPick: (chat: ChatEntry) => void;
  onNew: () => void;
  onWallet: (id: string) => void;
  onDisconnect?: () => void;
};

export function Sidebar({ chats, wallets, current, open, source, onClose, onPick, onNew, onWallet, onDisconnect }: Props) {
  return (
    <>
      {open && <div className="fixed inset-0 z-20 bg-black/30 md:hidden" onClick={onClose} />}
      <aside
        data-open={open}
        className="invisible fixed inset-y-0 left-0 z-30 flex w-72 -translate-x-full flex-col bg-surface pb-[env(safe-area-inset-bottom)] transition-[translate,visibility] duration-250 ease-[var(--ease-out-strong)] data-[open=true]:visible data-[open=true]:translate-x-0 data-[open=true]:shadow-elevation-3 motion-reduce:transition-none md:visible md:static md:w-64 md:translate-x-0 md:transition-none"
      >
        <div className="flex h-16 items-center justify-between pr-3 pl-5">
          <span className="flex items-center gap-2.5 font-semibold tracking-tight">
            <Mark name="taxmaxi" className="size-6" />
            TaxMaxi
          </span>
          <span className="flex gap-1">
            {onDisconnect && (
              <button className="icon-btn" aria-label="Disconnect TaxMaxi" title="Disconnect TaxMaxi" onClick={onDisconnect}>
                <Unplug className="size-4.5" strokeWidth={1.75} />
              </button>
            )}
            <button className="icon-btn" aria-label="New chat" title="New chat" onClick={onNew}>
              <SquarePen className="size-4.5" strokeWidth={1.75} />
            </button>
          </span>
        </div>

        <nav aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {chats.map((chat) => (
            <button
              key={chat.id}
              aria-current={chat.id === current.id ? "page" : undefined}
              onClick={() => onPick(chat)}
              className="block h-11 w-full truncate rounded-xl px-3 text-left text-sm text-content-secondary transition-colors hover:bg-surface-sunken aria-[current]:bg-accent-soft aria-[current]:text-content-primary md:h-9"
            >
              {chat.title}
            </button>
          ))}
        </nav>

        <section aria-label="Wallets" className="max-h-1/2 flex-none overflow-y-auto px-3 pt-2 pb-3">
          {wallets.map((wallet, i) => (
            <button
              key={wallet.ref}
              aria-pressed={source === wallet.ref}
              onClick={() => onWallet(wallet.ref)}
              style={{ background: wallet.colour }}
              className="relative flex w-full items-start gap-2.5 rounded-2xl border border-white/15 px-3.5 pt-3 text-left text-white shadow-[0_-4px_12px_-6px_rgb(0_0_0/35%)] transition-[translate] duration-200 ease-[var(--ease-out-strong)] not-first:-mt-4 hover:-translate-y-1 aria-pressed:-translate-y-1 motion-reduce:transition-none"
            >
              <span className={`flex w-full items-center gap-2.5 ${i === wallets.length - 1 ? "pb-3.5" : "pb-7"}`}>
                <img src={`/logos/${wallet.logo}.svg`} alt="" className="size-4.5 flex-none object-contain" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{wallet.name}</span>
                <span className="font-mono text-[0.8125rem] tabular-nums">{eur(wallet.value)}</span>
              </span>
            </button>
          ))}
        </section>
      </aside>
    </>
  );
}
