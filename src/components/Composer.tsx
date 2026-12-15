import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Props = { busy: boolean; onAsk: (text: string) => void; onStop: () => void };

export function Composer({ busy, onAsk, onStop }: Props) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

  // A keyboard would cover half a phone's screen, so only a mouse gets focus.
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) field.current?.focus({ preventScroll: true });
  }, []);

  function send() {
    if (busy || !text.trim()) return;
    onAsk(text.trim());
    setText("");
  }

  return (
    <form
      onSubmit={(e) => (e.preventDefault(), send())}
      onClick={(e) => e.target === e.currentTarget && field.current?.focus()}
      className="flex items-end gap-2 rounded-3xl border border-border-strong bg-surface-card p-2 pl-5 shadow-elevation-1 transition-colors focus-within:border-accent"
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        aria-label="Ask about your crypto"
        placeholder="Ask about your crypto"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none bg-transparent py-2 leading-6 outline-none placeholder:text-content-tertiary"
      />
      {busy ? (
        <button type="button" aria-label="Stop" onClick={onStop} className="grid size-10 flex-none place-items-center rounded-full bg-fill-strong text-on-fill-strong">
          <Square className="size-3.5 fill-current" />
        </button>
      ) : (
        <button aria-label="Send" disabled={!text.trim()} className="grid size-10 flex-none place-items-center rounded-full bg-fill-strong text-on-fill-strong transition-opacity disabled:cursor-default disabled:opacity-30">
          <ArrowUp className="size-5" strokeWidth={2} />
        </button>
      )}
    </form>
  );
}
