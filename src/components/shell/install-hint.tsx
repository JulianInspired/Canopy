"use client";

import { Share, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "./logo";

const DISMISSED_KEY = "canopy.installHint.dismissed";

/** Chrome's install prompt event (Android, desktop Chrome and Edge); not in TypeScript's DOM types yet. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Hint = { kind: "ios" } | { kind: "prompt"; event: InstallPromptEvent };

const installed = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const dismissed = () => {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * On phones, until it's installed or waved away: how to put Canopy on the home screen.
 * iPhone has no install button for websites, so it says where Safari keeps it (Share →
 * Add to Home Screen). Android Chrome offers its own prompt, which the Install button opens.
 */
export function InstallHint() {
  const [hint, setHint] = useState<Hint | null>(null);

  useEffect(() => {
    if (installed() || dismissed()) return;
    // iPhone never fires an install event, so decide after mounting (the server can't know).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isIos()) setHint({ kind: "ios" });
    const onPrompt = (event: Event) => {
      event.preventDefault(); // Keep Chrome's mini bar away; our Install button shows the prompt.
      setHint({ kind: "prompt", event: event as InstallPromptEvent });
    };
    const onInstalled = () => setHint(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!hint) return null;

  const dismiss = () => {
    setHint(null);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
  };

  return (
    <div role="region" aria-label="Install Canopy" className="mx-3 mb-2 flex shrink-0 animate-slide-up items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-lift md:hidden">
      <LogoMark className="size-9 shrink-0" />
      <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
        <p className="font-semibold text-ink">{hint.kind === "ios" ? "Add Canopy to your Home Screen" : "Install Canopy"}</p>
        {hint.kind === "ios" ? (
          <p className="text-muted">
            Tap <Share className="mb-0.5 inline size-3.5" aria-label="Share" /> in Safari, then <span className="font-medium text-ink">Add to Home Screen</span>.
          </p>
        ) : (
          <p className="text-muted">It opens full screen, like an app.</p>
        )}
      </div>
      {hint.kind === "prompt" && (
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            await hint.event.prompt();
            const { outcome } = await hint.event.userChoice;
            if (outcome === "accepted") setHint(null);
          }}
        >
          Install
        </Button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Don't show again"
        className="-mr-1 flex size-8 shrink-0 items-center justify-center rounded-lg text-faint active:bg-press"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
