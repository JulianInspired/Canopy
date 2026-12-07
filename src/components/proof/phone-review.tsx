"use client";

import { MessageSquare, MessageSquarePlus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { MentionTextarea, type MentionPerson } from "@/components/ui/mention-textarea";
import { useToast } from "@/components/ui/toast";
import { cn, errorMessage } from "@/lib/utils";

/**
 * Reviewing on a phone (below 768px): the comments card and the pin composer can't float
 * beside the design, so they rise from the bottom of the canvas instead, and the review
 * actions sit in a bar under it. Pinch zoom and double-tap zoom live in PageCanvas.
 */

/** An element's height, kept current (0 while it's empty or hidden). */
export function useHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setHeight(Math.round(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/** The comments list as a sheet over the lower half of the canvas. Tap or pull down the handle to close it. */
export function PhoneSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const [pull, setPull] = useState(0);
  const start = useRef<number | null>(null);

  return (
    <div
      className="flex h-full animate-slide-up flex-col rounded-t-2xl border border-b-0 border-line bg-canvas shadow-pop"
      style={pull ? { transform: `translateY(${pull}px)` } : undefined}
    >
      <button
        type="button"
        aria-label="Close comments"
        onClick={(event) => event.detail === 0 && onClose() /* keyboard; taps close on pointer up */}
        onPointerDown={(event) => {
          start.current = event.clientY;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (start.current !== null) setPull(Math.max(0, event.clientY - start.current));
        }}
        onPointerUp={(event) => {
          const moved = start.current === null ? 0 : event.clientY - start.current;
          start.current = null;
          setPull(0);
          if (moved > 60 || Math.abs(moved) < 6) onClose();
        }}
        onPointerCancel={() => {
          start.current = null;
          setPull(0);
        }}
        className="flex h-6 w-full shrink-0 touch-none items-center justify-center"
      >
        <span className="h-1 w-9 rounded-full bg-line-strong" />
      </button>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

/** Writing a new pinned comment, docked at the bottom so the keyboard doesn't cover the spot. */
export function PhoneComposer({
  number,
  people,
  onSubmit,
  onCancel,
}: {
  number: number;
  people?: MentionPerson[];
  onSubmit: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const submit = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await onSubmit(text);
    } catch (error) {
      toast(errorMessage(error), "error");
      setBusy(false);
    }
  };

  return (
    <div className="animate-slide-up rounded-t-2xl border border-b-0 border-line bg-surface px-3 pt-3 pb-3 shadow-pop">
      <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-muted">
        <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-[11px_11px_11px_3px] bg-accent px-1 text-[11px] font-semibold text-white tabular-nums">
          {number}
        </span>
        New comment on this spot
      </div>
      <MentionTextarea
        autoFocus
        value={body}
        onChange={setBody}
        people={people}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
        rows={3}
        placeholder={people?.length ? "Leave feedback… @ to mention" : "Leave feedback on this spot…"}
        className="block w-full resize-none rounded-lg bg-canvas px-3 py-2 text-base leading-relaxed outline-none placeholder:text-faint focus:bg-[#f7f6f2]"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" loading={busy} disabled={!body.trim()} onClick={() => void submit()}>
          Post
        </Button>
      </div>
    </div>
  );
}

/** Under the canvas on phones: the comments sheet, the comment (tap-to-pin) mode, and the review decision. */
export function PhoneReviewBar({
  openCount,
  sheetOpen,
  onToggleSheet,
  canComment,
  pinning,
  onTogglePinning,
  approve,
}: {
  openCount: number;
  sheetOpen: boolean;
  onToggleSheet: () => void;
  canComment: boolean;
  pinning: boolean;
  onTogglePinning: () => void;
  approve?: ReactNode;
}) {
  return (
    <div className="z-30 flex shrink-0 items-center gap-1.5 border-t border-line bg-canvas px-3 pt-2 pb-[max(env(safe-area-inset-bottom),8px)] md:hidden">
      <BarButton
        active={sheetOpen}
        onClick={onToggleSheet}
        label={sheetOpen ? "Hide comments" : `Show comments (${openCount} open)`}
      >
        <MessageSquare className="size-4" />
        <span className="tabular-nums">{openCount}</span>
      </BarButton>
      {canComment && (
        <BarButton active={pinning} onClick={onTogglePinning} label={pinning ? "Stop commenting" : "Comment: tap the design to pin"}>
          <MessageSquarePlus className="size-4" />
          Comment
        </BarButton>
      )}
      {approve && <div className="ml-auto">{approve}</div>}
    </div>
  );
}

function BarButton({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors",
        active ? "bg-ink text-white" : "text-muted active:bg-press",
      )}
    >
      {children}
    </button>
  );
}
