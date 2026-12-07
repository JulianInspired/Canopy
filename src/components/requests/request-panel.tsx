"use client";

import { Loader2 } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/providers/workspace";
import { useFocusTrap } from "@/components/ui/focus-trap";
import * as data from "@/lib/data";
import { REQUEST_FRAME_MESSAGE, REQUESTS_CHANGED_EVENT, type RequestFrameMessage } from "@/lib/requests";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { ProjectTeam } from "@/lib/types";
import { cn } from "@/lib/utils";

const RequestPanelContext = createContext<() => void>(() => {});

/** Opens the Request form in its pop-up. */
export function useRequestPanel() {
  return useContext(RequestPanelContext);
}

/**
 * The Request form in a floating glass pop-up over the app. The form runs in
 * an iframe (/request?in=panel), the same page other tools can link to, and
 * tells this window when it closes or sends.
 */
export function RequestPanelProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // The panel puts focus in the form and gives it back itself; this only keeps Tab from leaving it.
  useFocusTrap(dialog, open, { autoFocus: false, restoreFocus: false });

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setLoaded(false);
    setOpen(true);
  }, []);

  const hide = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const message = event.data as RequestFrameMessage | null;
      if (message?.type !== REQUEST_FRAME_MESSAGE) return;
      if (message.event === "close") hide();
      else if (message.event === "submitted") window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, hide]);

  const params = new URLSearchParams({ in: "panel" });
  if (ws.workspace) params.set("workspace", ws.workspace.id);
  if (ws.team) params.set("team", ws.team);

  return (
    <RequestPanelContext.Provider value={show}>
      {children}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <div className="absolute inset-0 animate-fade-in bg-[#1f1f1e]/25 backdrop-blur-[6px]" onClick={hide} />
            <div
              ref={dialog}
              role="dialog"
              aria-modal="true"
              aria-label="New request"
              className="relative h-[min(780px,calc(100dvh-2rem))] w-[min(560px,calc(100vw-2rem))] animate-pop-in overflow-hidden rounded-[36px] shadow-[0_0_0_1px_rgba(255,255,255,0.55),0_40px_120px_-24px_rgba(70,30,8,0.5)]"
            >
              {!loaded && (
                <div className="glass-scene absolute inset-0 flex items-center justify-center">
                  <Loader2 className="size-5 animate-spin text-ink/30" />
                </div>
              )}
              <iframe
                ref={frame}
                src={`/request?${params}`}
                title="New request"
                onLoad={() => {
                  setLoaded(true);
                  // Same origin, so put the cursor straight in the first field.
                  const field = frame.current?.contentDocument?.getElementById("request-title");
                  if (field) field.focus();
                  else frame.current?.contentWindow?.focus();
                }}
                className={cn("size-full border-0 transition-opacity duration-300", loaded ? "opacity-100" : "opacity-0")}
              />
            </div>
          </div>,
          document.body,
        )}
    </RequestPanelContext.Provider>
  );
}

/**
 * New requests waiting in the inbox for this team (and ones with no team yet).
 * Refreshes when a request is sent or changed, when the window regains focus,
 * and every minute.
 */
export function useNewRequestCount(workspaceId: string | undefined, team: ProjectTeam | null) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const load = () => {
      data
        .countNewRequests(getSupabaseBrowser(), workspaceId, team)
        .then((n) => alive && setCount(n))
        .catch(() => alive && setCount(0)); // Before migration 008 there's nothing to count.
    };
    load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener(REQUESTS_CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(REQUESTS_CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, [workspaceId, team]);
  return workspaceId ? count : 0;
}
