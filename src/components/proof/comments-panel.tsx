"use client";

import { CircleCheck, ClipboardList, Eye, EyeOff, Link2, MessageSquarePlus, MoreHorizontal, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { IconButton } from "@/components/ui/button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { MentionText, MentionTextarea, type MentionPerson } from "@/components/ui/mention-textarea";
import { useNow } from "@/lib/hooks";
import type { CommentThread } from "@/lib/types";
import { cn, displayName, timeAgo } from "@/lib/utils";

export type CommentFilter = "open" | "resolved";

interface CommentsPanelProps {
  threads: CommentThread[];
  versionNumber: number;
  otherVersionComments: number;
  activeId: string | null;
  onSelect: (id: string) => void;
  filter: CommentFilter;
  onFilter: (filter: CommentFilter) => void;
  showPins: boolean;
  onTogglePins: () => void;
  canComment: boolean;
  canResolve: boolean;
  signedIn: boolean;
  currentUserId: string | null;
  onRequireSignIn: () => void;
  onReply: (parentId: string, body: string) => Promise<void>;
  onResolve: (id: string, resolved: boolean) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onCopyPinLink: (id: string) => void;
  onCopySummary: () => void;
  /** Inside the phone sheet, which draws its own edge: no border, corners or shadow. */
  bare?: boolean;
  /** Teammates whose @Name is picked out in comments. */
  people?: MentionPerson[];
  /** Who the reply box's @ list offers (everyone but you). */
  mentionable?: MentionPerson[];
}

export function CommentsPanel(props: CommentsPanelProps) {
  const { threads, filter, activeId } = props;
  const now = useNow();
  const listRef = useRef<HTMLDivElement>(null);
  const open = threads.filter((t) => !t.root.resolved);
  const resolved = threads.filter((t) => t.root.resolved);
  const visible = filter === "open" ? open : resolved;

  // Bring the selected thread into view when a pin is clicked on the canvas.
  useEffect(() => {
    if (!activeId) return;
    listRef.current?.querySelector(`[data-thread="${activeId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeId]);

  return (
    <aside
      className={cn(
        "flex h-full w-full flex-col overflow-hidden",
        !props.bare && "rounded-2xl border border-line bg-canvas/95 shadow-lift backdrop-blur-md",
      )}
    >
      <div className={cn("flex items-center justify-between gap-2 px-4 pb-3", props.bare ? "pt-1" : "pt-4")}>
        <div className="inline-flex rounded-lg bg-hover p-0.5 text-[12.5px] font-medium">
          {(["open", "resolved"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => props.onFilter(key)}
              className={cn(
                "rounded-md px-2.5 py-1 capitalize transition",
                filter === key ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink",
              )}
            >
              {key} <span className="text-faint tabular-nums">{key === "open" ? open.length : resolved.length}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton label={props.showPins ? "Hide pins (P)" : "Show pins (P)"} size="sm" onClick={props.onTogglePins}>
            {props.showPins ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          </IconButton>
          <IconButton label="Copy feedback summary" size="sm" onClick={props.onCopySummary}>
            <ClipboardList className="size-3.5" />
          </IconButton>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4" data-canvas-scroll>
        {visible.length === 0 && (
          <div className="mx-1 mt-2 rounded-xl border border-dashed border-line px-4 py-8 text-center">
            <MessageSquarePlus className="mx-auto size-5 text-faint" strokeWidth={1.5} />
            <p className="mt-2 text-[13px] font-medium">
              {filter === "open" ? "No open feedback" : "Nothing resolved yet"}
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              {filter === "resolved"
                ? "Resolved pins collect here."
                : !props.canComment
                  ? "This link is view-only."
                  : props.signedIn
                    ? (
                        <>
                          <span className="pointer-coarse:hidden">Pick the comment tool (C), then click any image to drop a pin.</span>
                          <span className="hidden pointer-coarse:inline">Tap Comment, then tap the design to drop a pin.</span>
                        </>
                      )
                    : "Sign in with Google to leave feedback."}
            </p>
            {props.canComment && !props.signedIn && filter === "open" && (
              <button type="button" onClick={props.onRequireSignIn} className="mt-3 text-[12.5px] font-medium underline underline-offset-4">
                Sign in to comment
              </button>
            )}
          </div>
        )}

        {visible.map((thread) => (
          <ThreadCard key={thread.root.id} thread={thread} active={thread.root.id === activeId} now={now} {...props} />
        ))}

        {props.otherVersionComments > 0 && (
          <p className="px-2 pt-2 text-center text-[11.5px] text-faint">
            {props.otherVersionComments} comment{props.otherVersionComments === 1 ? "" : "s"} on other versions
          </p>
        )}
      </div>
    </aside>
  );
}

function ThreadCard({
  thread,
  active,
  now,
  onSelect,
  canComment,
  canResolve,
  signedIn,
  currentUserId,
  onRequireSignIn,
  onReply,
  onResolve,
  onDelete,
  onCopyPinLink,
  people,
  mentionable,
}: CommentsPanelProps & { thread: CommentThread; active: boolean; now: number }) {
  const { root, replies } = thread;
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const body = reply.trim();
    if (!body) return;
    setBusy(true);
    try {
      await onReply(root.id, body);
      setReply("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      data-thread={root.id}
      onClick={() => onSelect(root.id)}
      className={cn(
        "group cursor-pointer rounded-xl border bg-surface p-3 shadow-soft transition",
        active ? "border-accent/60 ring-2 ring-accent-soft" : "border-line hover:border-[#dcd8cf]",
        root.resolved && !active && "opacity-75",
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-0.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-[11px_11px_11px_3px] px-1 text-[11px] font-semibold tabular-nums",
            active ? "bg-accent text-white" : root.resolved ? "bg-status-approved-soft text-status-approved-ink" : "bg-ink text-white",
          )}
        >
          {root.pin_number}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Avatar profile={root.author} size={18} />
            <span className="truncate text-[12.5px] font-medium">{displayName(root.author)}</span>
            <span className="shrink-0 text-[11px] text-faint">{timeAgo(root.created_at, now)}</span>
            <div className="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
              {canResolve && signedIn && (
                <IconButton
                  label={root.resolved ? "Reopen" : "Resolve"}
                  size="sm"
                  className="size-6"
                  onClick={(event) => {
                    event.stopPropagation();
                    void onResolve(root.id, !root.resolved);
                  }}
                >
                  {root.resolved ? <RotateCcw className="size-3.5" /> : <CircleCheck className="size-3.5" />}
                </IconButton>
              )}
              <Menu
                trigger={(p) => (
                  <IconButton {...p} label="Comment options" size="sm" className="size-6">
                    <MoreHorizontal className="size-3.5" />
                  </IconButton>
                )}
              >
                <MenuItem icon={<Link2 className="size-3.5" />} onSelect={() => onCopyPinLink(root.id)}>
                  Copy link to pin
                </MenuItem>
                {onDelete && root.author_id === currentUserId && (
                  <>
                    <MenuSeparator />
                    <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => void onDelete(root.id)}>
                      Delete thread
                    </MenuItem>
                  </>
                )}
              </Menu>
            </div>
          </div>
          <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-wrap text-ink">
            <MentionText body={root.body} people={people} />
          </p>

          {replies.length > 0 && !active && (
            <p className="mt-2 text-[11.5px] font-medium text-muted">
              {replies.length} repl{replies.length === 1 ? "y" : "ies"}
            </p>
          )}

          {active && (
            <div className="mt-3 space-y-3 border-t border-line-soft pt-3" onClick={(e) => e.stopPropagation()}>
              {replies.map((r) => (
                <div key={r.id} className="group/reply">
                  <div className="flex items-center gap-1.5">
                    <Avatar profile={r.author} size={16} />
                    <span className="text-[12px] font-medium">{displayName(r.author)}</span>
                    <span className="text-[11px] text-faint">{timeAgo(r.created_at, now)}</span>
                    {onDelete && r.author_id === currentUserId && (
                      <button
                        type="button"
                        aria-label="Delete reply"
                        onClick={() => void onDelete(r.id)}
                        className="ml-auto rounded p-0.5 text-faint opacity-0 group-hover/reply:opacity-100 pointer-coarse:opacity-100 hover:text-danger"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 pl-[22px] text-[12.5px] leading-relaxed whitespace-pre-wrap">
                    <MentionText body={r.body} people={people} />
                  </p>
                </div>
              ))}
              {canComment && signedIn ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                  className="flex items-end gap-2"
                >
                  <MentionTextarea
                    value={reply}
                    onChange={setReply}
                    people={mentionable}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    rows={1}
                    placeholder="Reply…"
                    className="field-sizing-content max-h-32 min-h-8 flex-1 resize-none rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[12.5px] outline-none placeholder:text-faint focus:border-[#cfcac0] focus:bg-surface"
                  />
                  <button
                    type="submit"
                    disabled={!reply.trim() || busy}
                    className="h-8 rounded-lg bg-ink px-3 text-[12px] font-medium text-white disabled:opacity-30"
                  >
                    Send
                  </button>
                </form>
              ) : canComment ? (
                <button type="button" onClick={onRequireSignIn} className="text-[12px] font-medium text-muted underline underline-offset-4 hover:text-ink">
                  Sign in with Google to reply
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
