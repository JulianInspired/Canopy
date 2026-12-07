"use client";

import { Download, LogOut, UserPlus, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/providers/workspace";
import { People, peopleCopy } from "@/components/shell/people-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useInstall } from "./install";

/**
 * Top right of every page: the Collab button, then your Google photo.
 * Hover the photo for your name and email; click it to install Canopy as an app or sign out.
 * On phones the shell's top bar shows it instead, so page copies hide below 768px
 * unless `showOnPhone` (the top bar itself, and full-screen pages without the shell).
 */
export function AccountMenu({ size = 28, showOnPhone = false }: { size?: number; showOnPhone?: boolean }) {
  const { me } = useWorkspace();
  const install = useInstall();
  return (
    <div className={cn("flex items-center gap-2.5", !showOnPhone && "max-md:hidden")}>
      <CollabButton size={size} />
      <Menu
        align="end"
        trigger={(props) => (
          <Tooltip
            side="bottom-end"
            content={
              <>
                <span className="block font-medium">{me.full_name ?? "You"}</span>
                {me.email && <span className="block text-white/60">{me.email}</span>}
              </>
            }
          >
            <button
              type="button"
              {...props}
              aria-label={`Account: ${me.full_name ?? me.email ?? "you"}`}
              className="rounded-full ring-offset-2 ring-offset-canvas transition hover:ring-2 hover:ring-accent aria-expanded:ring-2 aria-expanded:ring-accent"
            >
              <Avatar profile={me} size={size} />
            </button>
          </Tooltip>
        )}
      >
        {install.available && (
          <MenuItem icon={<Download className="size-3.5" />} onSelect={() => void install.start()}>
            Install Canopy
          </MenuItem>
        )}
        <form action="/auth/signout" method="post">
          <button type="submit" className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] hl">
            <LogOut className="size-3.5 text-muted" />
            Sign out
          </button>
        </form>
      </Menu>
      {install.dialog}
    </div>
  );
}

/** Where the popover sits: just under the button, right edges lined up. */
type Anchor = { top: number; right: number };

/** The popover's width: 400px, or the screen less a 12px margin each side on phones. */
const PANEL_WIDTH = 400;
const EDGE = 12;

const anchorOf = (button: HTMLElement | null): Anchor | null => {
  const rect = button?.getBoundingClientRect();
  if (!rect) return null;
  const width = Math.min(PANEL_WIDTH, window.innerWidth - EDGE * 2);
  const right = Math.max(EDGE, window.innerWidth - rect.right);
  // Lined up with the button it would run off the left edge (phones), so keep it on screen.
  return { top: rect.bottom + 8, right: Math.min(right, window.innerWidth - width - EDGE) };
};

/** True while a dialog (e.g. Remove member?) is open over the popover, so clicks and Escape go to it. */
const modalOpen = () => !!document.querySelector('[aria-modal="true"]');

/**
 * Invite to Collab (owners) or People (members): a dark rounded square, drawn like the Canopy mark,
 * that opens the workspace's people (invite form, pending invites, members) in a popover.
 */
function CollabButton({ size }: { size: number }) {
  const { workspace } = useWorkspace();
  const owner = workspace?.role === "owner";
  const copy = peopleCopy(workspace, owner);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const open = !!anchor;

  useEffect(() => {
    if (!open) return;
    const close = () => setAnchor(null);
    const follow = () => setAnchor(anchorOf(buttonRef.current));
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target) || modalOpen()) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || modalOpen()) return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open]);

  if (!workspace) return null;

  return (
    <>
      <Tooltip side="bottom" content={copy.title} disabled={open}>
        <button
          ref={buttonRef}
          type="button"
          aria-label={copy.title}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setAnchor(open ? null : anchorOf(buttonRef.current))}
          // The Canopy mark's corner is about 31% of its side.
          style={{ width: size, height: size, borderRadius: Math.round(size * 0.31) }}
          className="inline-flex shrink-0 items-center justify-center bg-ink text-canvas shadow-soft hl-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {owner ? <UserPlus className="size-4" strokeWidth={2.2} /> : <Users className="size-4" strokeWidth={2.2} />}
        </button>
      </Tooltip>
      {anchor &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={copy.title}
            style={{ top: anchor.top, right: anchor.right }}
            className="fixed z-[70] flex max-h-[calc(100dvh-5rem)] w-[400px] max-w-[calc(100vw-1.5rem)] origin-top-right animate-pop-in flex-col rounded-xl border border-line bg-surface shadow-pop"
          >
            <div className="px-4 pt-4 pb-3">
              <h2 className="text-[14px] font-semibold tracking-tight">{copy.title}</h2>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{copy.description}</p>
            </div>
            {/* Mounted only while open, so it always starts from fresh data. */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <People workspace={workspace} owner={owner} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
