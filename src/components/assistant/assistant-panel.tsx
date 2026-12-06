"use client";

import { AlertCircle, ArrowUp, Check, Search, Sparkles, SquarePen, Square, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/providers/workspace";
import { Button, IconButton } from "@/components/ui/button";
import { ASK_CANOPY_ENABLED, ASSISTANT_LIMITS, type AssistantPageContext } from "@/lib/assistant/protocol";
import { cn } from "@/lib/utils";
import { Markdown } from "./markdown";
import { assistant, hasPendingConfirm, useAssistant, type ChatItem } from "./store";

/** Opens the Ask Canopy panel. */
export function openAssistant() {
  assistant.setOpen(true);
}

export { useAssistant };

/** The sparkle button for headers without the sidebar (the full-screen canvas). */
export function AssistantButton() {
  const { open } = useAssistant();
  const shortcut = useAssistantShortcut();
  if (!ASK_CANOPY_ENABLED) return null;
  return (
    <IconButton label={`Ask Canopy (${shortcut})`} active={open} onClick={() => assistant.toggle()}>
      <Sparkles className="size-4" />
    </IconButton>
  );
}

const noSubscribe = () => () => {};
const shortcutLabel = () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘J" : "Ctrl+J");

/** "⌘J" on a Mac, "Ctrl+J" elsewhere (⌘J while the page hydrates). */
export function useAssistantShortcut() {
  return useSyncExternalStore(noSubscribe, shortcutLabel, () => "⌘J");
}

/**
 * Mounts Ask Canopy for a signed-in member: the side panel and its ⌘J / Ctrl+J
 * shortcut. Goes inside the workspace provider, in both app layouts.
 */
export function AssistantProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const chat = useAssistant();
  const workspaceId = ws.workspace?.id ?? null;

  useEffect(() => {
    assistant.setWorkspace(workspaceId);
  }, [workspaceId]);

  useEffect(() => {
    if (!ASK_CANOPY_ENABLED) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "j") {
        event.preventDefault();
        assistant.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      {children}
      {ASK_CANOPY_ENABLED && chat.open && workspaceId && createPortal(<AssistantPanel />, document.body)}
    </>
  );
}

function localDate(now: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function suggestionsFor(path: string): string[] {
  if (/^\/projects\/[^/]+\/creatives\//.test(path)) {
    return ["Summarize the open pins on this canvas", "What did the latest feedback ask for?", "Who has approved this so far?"];
  }
  if (path.startsWith("/projects/")) {
    return ["Where does this project stand?", "What feedback is still open here?", "Push the due date back one week"];
  }
  if (path.startsWith("/requests")) {
    return ["Which requests are still new?", "Which requests are needed soonest?", "Summarize the newest request"];
  }
  return ["What's due this week?", "What's waiting for review?", "What's assigned to me?", "What happened in the last two days?"];
}

function AssistantPanel() {
  const chat = useAssistant();
  const ws = useWorkspace();
  const pathname = usePathname();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const shortcut = useAssistantShortcut();

  const busy = chat.status === "thinking" || chat.status === "streaming";
  const pending = hasPendingConfirm(chat.items);
  const tooLong = draft.length > ASSISTANT_LIMITS.message;
  const canSend = !busy && !pending && !!draft.trim() && !tooLong;
  const last = chat.items[chat.items.length - 1];
  const showDots = busy && !(last?.kind === "reply" && last.streaming && last.text);

  useEffect(() => {
    input.current?.focus();
  }, []);

  // Follow new messages unless the person scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.items, showDots]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const context = (): AssistantPageContext => {
    const now = new Date();
    return {
      path: pathname,
      today: localDate(now),
      todayLabel: now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      team: ws.team,
    };
  };

  const submit = (text = draft) => {
    if (!canSend && text === draft) return;
    stick.current = true;
    if (assistant.send(text, context())) setDraft("");
  };

  return (
    <aside
      role="dialog"
      aria-label="Ask Canopy"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          assistant.setOpen(false);
        }
      }}
      className="fixed top-3 right-3 bottom-3 z-[70] flex w-[min(400px,calc(100vw-1.5rem))] animate-slide-up flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-lift"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line-soft pr-2 pl-4">
        <Sparkles className="size-4 text-inspired" />
        <h2 className="text-[13.5px] font-semibold text-ink">Ask Canopy</h2>
        <div className="ml-auto flex items-center gap-0.5">
          <IconButton
            label="New chat"
            size="sm"
            disabled={!chat.items.length || busy}
            onClick={() => {
              assistant.newChat();
              setDraft("");
              input.current?.focus();
            }}
          >
            <SquarePen className="size-3.5" />
          </IconButton>
          <IconButton label={`Close (${shortcut})`} size="sm" onClick={() => assistant.setOpen(false)}>
            <X className="size-4" />
          </IconButton>
        </div>
      </header>

      <div
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-[13.5px] leading-relaxed text-ink"
        aria-live="polite"
      >
        {!chat.items.length && <Welcome suggestions={suggestionsFor(pathname)} onPick={(text) => submit(text)} disabled={busy} />}
        {chat.items.map((item) => (
          <Item key={item.id} item={item} />
        ))}
        {showDots && <ThinkingDots />}
      </div>

      <form
        className="shrink-0 border-t border-line-soft p-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex items-end gap-2 rounded-xl border border-line bg-canvas py-1.5 pr-1.5 pl-3 transition focus-within:border-faint focus-within:bg-surface">
          <textarea
            ref={input}
            rows={1}
            value={draft}
            disabled={pending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={pending ? "Confirm or cancel the change above first" : "Ask about projects, feedback or requests"}
            aria-label="Message Ask Canopy"
            className="max-h-36 min-h-7 flex-1 resize-none bg-transparent py-1 text-[13.5px] leading-5 text-ink outline-none placeholder:text-faint disabled:cursor-not-allowed"
          />
          {busy ? (
            <IconButton label="Stop" size="sm" onClick={() => assistant.stop()} className="bg-hover text-ink">
              <Square className="size-3 fill-current" />
            </IconButton>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send"
              title="Send (Enter)"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-ink text-white transition disabled:opacity-25"
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
        <p className={cn("mt-1.5 px-1 text-[11px]", tooLong ? "text-danger" : "text-faint")}>
          {tooLong
            ? `${(draft.length - ASSISTANT_LIMITS.message).toLocaleString()} characters over the limit`
            : "Answers come from Claude and can be wrong. Changes always ask you first."}
        </p>
      </form>
    </aside>
  );
}

function Welcome({ suggestions, onPick, disabled }: { suggestions: string[]; onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="animate-fade-in pt-6">
      <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
        <Sparkles className="size-5" />
      </div>
      <p className="mt-3 text-center text-[14px] font-semibold">What do you want to know?</p>
      <p className="mx-auto mt-1 max-w-[290px] text-center text-[12.5px] text-muted">
        Ask about deadlines, feedback, requests or who is on what. It can also update projects and file requests once you confirm.
      </p>
      <div className="mt-5 space-y-1.5">
        {suggestions.map((text) => (
          <button
            key={text}
            type="button"
            disabled={disabled}
            onClick={() => onPick(text)}
            className="block w-full rounded-lg border border-line px-3 py-2 text-left text-[12.5px] text-ink transition hl disabled:opacity-50"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <div className="flex items-center gap-1 py-1" aria-label="Thinking">
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="size-1.5 animate-pulse rounded-full bg-faint" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </div>
  );
}

function Item({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink px-3.5 py-2 break-words whitespace-pre-wrap text-white">{item.text}</div>
        </div>
      );
    case "reply":
      return (
        <div className="break-words text-ink">
          <Markdown text={item.text} />
        </div>
      );
    case "tool":
      return (
        <div className={cn("flex items-center gap-1.5 text-[12px]", item.failed ? "text-danger" : "text-faint")}>
          {item.failed ? <AlertCircle className="size-3" /> : <Search className="size-3" />}
          {item.label}
        </div>
      );
    case "confirm":
      return <ConfirmCard item={item} />;
    case "notice":
      return item.tone === "error" ? (
        <div className="rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          {item.text}
          {(item.code === "budget" || item.code === "expired") && (
            <button type="button" onClick={() => assistant.newChat()} className="ml-1.5 font-semibold underline underline-offset-2">
              Start a new chat
            </button>
          )}
        </div>
      ) : (
        <p className="text-center text-[12px] text-faint">{item.text}</p>
      );
  }
}

function ConfirmCard({ item }: { item: Extract<ChatItem, { kind: "confirm" }> }) {
  return (
    <div className="animate-pop-in rounded-xl border border-line bg-canvas p-3 shadow-soft">
      <p className="text-[12.5px] font-semibold text-ink">{item.title}</p>
      <ul className="mt-1.5 space-y-0.5 text-[12.5px] leading-snug text-muted">
        {item.lines.map((line, i) => (
          <li key={i} className="break-words">
            {line}
          </li>
        ))}
      </ul>
      {item.state === "pending" || item.state === "saving" ? (
        <div className="mt-3 flex gap-1.5">
          <Button size="sm" variant="primary" loading={item.state === "saving"} onClick={() => assistant.decide(item.id, true)}>
            {item.state === "saving" ? "Saving" : "Confirm"}
          </Button>
          <Button size="sm" variant="ghost" disabled={item.state === "saving"} onClick={() => assistant.decide(item.id, false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <p
          className={cn(
            "mt-2 flex items-center gap-1.5 text-[12px]",
            item.state === "done" ? "text-status-approved-ink" : item.state === "failed" ? "text-danger" : "text-faint",
          )}
        >
          {item.state === "done" && <Check className="size-3.5" />}
          {item.state === "failed" && <AlertCircle className="size-3.5" />}
          {item.state === "done" ? "Saved" : item.state === "cancelled" ? "Cancelled. Nothing was changed." : (item.message ?? "Not saved.")}
        </p>
      )}
    </div>
  );
}
