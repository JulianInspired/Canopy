"use client";

import { Share, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { promptInstall, useInstallKind } from "./install";
import { LogoMark } from "./logo";

const DISMISSED_KEY = "canopy.installHint.dismissed";

const wasDismissed = () => {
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
 * Waved away, Install Canopy stays in the account menu.
 */
export function InstallHint() {
  const kind = useInstallKind();
  // Hidden until storage is read after mounting (the server can't know).
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDismissed(wasDismissed());
  }, []);

  if (dismissed || (kind !== "ios" && kind !== "prompt")) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
  };

  return (
    <div role="region" aria-label="Install Canopy" className="mx-3 mb-2 flex shrink-0 animate-slide-up items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-lift md:hidden">
      <LogoMark className="size-9 shrink-0" />
      <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
        <p className="font-semibold text-ink">{kind === "ios" ? "Add Canopy to your Home Screen" : "Install Canopy"}</p>
        {kind === "ios" ? (
          <p className="text-muted">
            Tap <Share className="mb-0.5 inline size-3.5" aria-label="Share" /> in Safari, then <span className="font-medium text-ink">Add to Home Screen</span>.
          </p>
        ) : (
          <p className="text-muted">It opens full screen, like an app.</p>
        )}
      </div>
      {kind === "prompt" && (
        <Button size="sm" variant="primary" onClick={() => void promptInstall().catch(() => null)}>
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
