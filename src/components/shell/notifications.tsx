"use client";

import { AtSign, Bell, Check, CheckCheck, MessageSquare, Reply, RotateCcw, UserCheck } from "lucide-react";
import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNotifications } from "@/components/providers/notifications";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/misc";
import { useTopBarPopover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { useNow } from "@/lib/hooks";
import { needsFullLoad } from "@/lib/navigate";
import type { AppNotification, NotificationKind } from "@/lib/types";
import { cn, displayName, timeAgo } from "@/lib/utils";

const PANEL_WIDTH = 380;

/** The small mark on each avatar. Approved and changes keep their status colours; the rest are ink. */
const KIND_MARK: Record<NotificationKind, { icon: ReactNode; className: string }> = {
  mention: { icon: <AtSign className="size-2.5" strokeWidth={3} />, className: "bg-ink text-white" },
  reply: { icon: <Reply className="size-2.5" strokeWidth={3} />, className: "bg-ink text-white" },
  comment: { icon: <MessageSquare className="size-2.5" strokeWidth={3} />, className: "bg-ink text-white" },
  assigned: { icon: <UserCheck className="size-2.5" strokeWidth={3} />, className: "bg-ink text-white" },
  approved: { icon: <Check className="size-2.5" strokeWidth={3.5} />, className: "bg-status-approved text-status-approved-on" },
  changes_requested: { icon: <RotateCcw className="size-2.5" strokeWidth={3} />, className: "bg-status-changes text-status-changes-on" },
};

/** Where a notification takes you: the pin, the canvas, or the project's details. */
export function notificationHref(n: AppNotification): string {
  if (n.asset_id) return `/projects/${n.project_id}/creatives/${n.asset_id}${n.pin_id ? `?pin=${n.pin_id}` : ""}`;
  return `/projects?project=${n.project_id}`;
}

function sentence(n: AppNotification): ReactNode {
  const who = <span className="font-semibold">{n.actor ? displayName(n.actor) : "Someone"}</span>;
  const canvas = <span className="font-semibold">{n.asset?.title ?? "a canvas"}</span>;
  const project = <span className="font-semibold">{n.project?.name ?? "a project"}</span>;
  switch (n.kind) {
    case "mention":
      return <>{who} mentioned you on {canvas}</>;
    case "reply":
      return <>{who} replied on {canvas}</>;
    case "comment":
      return <>{who} left feedback on {canvas}</>;
    case "assigned":
      return n.actor ? <>{who} assigned you {project}</> : <>You were assigned {project}</>;
    case "approved":
      return <>{who} approved {canvas}</>;
    case "changes_requested":
      return <>{who} requested changes on {canvas}</>;
  }
}

/** The bell in the top bar, with how many are unread, and its list. Hidden until migration 013 is in. */
export function NotificationsButton({ size }: { size: number }) {
  const { available, items, unread, loading, markRead, markAllRead } = useNotifications();
  const { buttonRef, panelRef, anchor, open, toggle, close } = useTopBarPopover(PANEL_WIDTH);
  const now = useNow();

  if (!available) return null;

  const go = (event: MouseEvent<HTMLAnchorElement>, n: AppNotification) => {
    markRead(n.id);
    close();
    // Already on that canvas (or Projects): load it again so it opens the pin (or project).
    const href = notificationHref(n);
    if (needsFullLoad(href)) {
      event.preventDefault();
      window.location.assign(href);
    }
  };

  return (
    <>
      <Tooltip side="bottom" content="Notifications" disabled={open}>
        <button
          ref={buttonRef}
          type="button"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
          style={{ width: size, height: size }}
          className="relative inline-flex shrink-0 items-center justify-center rounded-full text-muted hl"
        >
          <Bell className="size-[17px]" strokeWidth={2} />
          {unread > 0 && (
            <span className="absolute -top-1 -right-1.5 min-w-4 rounded-full bg-inspired px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums ring-2 ring-canvas">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </Tooltip>
      {anchor &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Notifications"
            style={{ top: anchor.top, right: anchor.right, width: PANEL_WIDTH }}
            className="fixed z-[70] flex max-h-[min(560px,calc(100dvh-5rem))] max-w-[calc(100vw-1.5rem)] origin-top-right animate-pop-in flex-col rounded-xl border border-line bg-surface shadow-pop"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
              <h2 className="text-[14px] font-semibold tracking-tight">
                Notifications
                {unread > 0 && <span className="ml-1.5 text-[12.5px] font-medium text-faint tabular-nums">{unread} unread</span>}
              </h2>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="-mr-1.5 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] font-medium text-muted hl"
                >
                  <CheckCheck className="size-3.5" />
                  Mark all read
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted">
                  <Spinner /> Loading…
                </div>
              ) : items.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <Bell className="mx-auto size-5 text-faint" strokeWidth={1.5} />
                  <p className="mt-2 text-[13px] font-medium">You&rsquo;re all caught up</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    You&rsquo;ll hear here when someone @mentions you, replies to you, leaves feedback on your work, or assigns
                    you a project.
                  </p>
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {items.map((n) => (
                    <li key={n.id}>
                      <Link
                        href={notificationHref(n)}
                        onClick={(event) => go(event, n)}
                        className={cn("flex items-start gap-3 rounded-lg px-2.5 py-2.5 hl", !n.read_at && "bg-canvas-deep")}
                      >
                        <span className="relative mt-0.5 shrink-0">
                          <Avatar profile={n.actor} size={30} />
                          <span
                            className={cn(
                              "absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full ring-2 ring-surface",
                              KIND_MARK[n.kind].className,
                            )}
                          >
                            {KIND_MARK[n.kind].icon}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] leading-snug text-ink">{sentence(n)}</span>
                          {n.excerpt && (
                            <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-muted">
                              {n.kind === "approved" || n.kind === "changes_requested" ? n.excerpt : `“${n.excerpt}”`}
                            </span>
                          )}
                          <span className="mt-1 block truncate text-[12px] text-faint">
                            {n.asset && n.project ? `${n.project.name} · ` : ""}
                            {n.pin_number ? `Pin ${n.pin_number} · ` : ""}
                            {timeAgo(n.created_at, now)}
                          </span>
                        </span>
                        {!n.read_at && <span aria-label="Unread" className="mt-2 size-2 shrink-0 rounded-full bg-inspired" />}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
