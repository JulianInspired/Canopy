"use client";

import { Check, Copy, EllipsisVertical, MonitorDown, Share, SquarePlus } from "lucide-react";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

/**
 * Installing Canopy as an app, on a phone or a computer. Chrome and Edge (desktop and
 * Android) offer their own install prompt, which Install Canopy opens. Safari, iPhone and
 * Firefox have no prompt a page can open, so the button shows where the browser keeps it.
 */

/** Chrome's install prompt event; not in TypeScript's DOM types yet. */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    /** Chrome's prompt, held until Install is clicked. The root layout's inline script catches early ones. */
    __canopyInstallPrompt?: InstallPromptEvent;
  }
}

/** How this browser installs Canopy; "installed" when it already runs as the app. */
export type InstallKind = "installed" | "prompt" | "ios" | "android" | "chrome" | "edge" | "safari" | "firefox" | "other";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
let justInstalled = false;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // keep Chrome's mini bar away; Install Canopy shows the prompt
    window.__canopyInstallPrompt = event as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    window.__canopyInstallPrompt = undefined;
    justInstalled = true;
    emit();
  });
}

const STANDALONE = "(display-mode: standalone), (display-mode: window-controls-overlay)";

const runningAsApp = () =>
  window.matchMedia(STANDALONE).matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function currentKind(): InstallKind {
  if (justInstalled || runningAsApp()) return "installed";
  if (window.__canopyInstallPrompt) return "prompt";
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (isIos()) return "ios";
  if (/firefox/i.test(ua)) return "firefox";
  if (/edg\//i.test(ua)) return "edge";
  if (/chrome|chromium/i.test(ua)) return "chrome";
  if (/macintosh/i.test(ua) && /safari/i.test(ua)) return "safari";
  return "other";
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const media = window.matchMedia(STANDALONE);
  media.addEventListener("change", onChange);
  return () => {
    listeners.delete(onChange);
    media.removeEventListener("change", onChange);
  };
}

/** How this browser installs Canopy. Hidden ("installed") on the server and while it runs as the app. */
export function useInstallKind(): InstallKind {
  return useSyncExternalStore(subscribe, currentKind, () => "installed");
}

/** Opens Chrome's install prompt. Each prompt can be shown once; Chrome may offer a new one later. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | null> {
  const event = window.__canopyInstallPrompt;
  if (!event) return null;
  window.__canopyInstallPrompt = undefined;
  emit();
  await event.prompt();
  return (await event.userChoice).outcome;
}

/**
 * Install Canopy: `available` while it isn't installed here; `start` opens Chrome's prompt or,
 * where there's none, the steps for this browser. Render `dialog` next to the button.
 */
export function useInstall() {
  const kind = useInstallKind();
  const [stepsOpen, setStepsOpen] = useState(false);
  const toast = useToast();

  const start = useCallback(async () => {
    if (kind === "prompt") {
      const outcome = await promptInstall().catch(() => null);
      if (outcome === "accepted") toast("Canopy is installed. Open it like any other app.", "success");
      if (outcome) return;
    }
    setStepsOpen(true);
  }, [kind, toast]);

  return {
    available: kind !== "installed",
    start,
    dialog: <InstallSteps kind={kind} open={stepsOpen} onClose={() => setStepsOpen(false)} />,
  };
}

/** Where this browser keeps Install, for browsers a page can't prompt. */
function InstallSteps({ kind, open, onClose }: { kind: InstallKind; open: boolean; onClose: () => void }) {
  const phone = kind === "ios" || kind === "android";
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={phone ? "Add Canopy to your Home Screen" : "Install Canopy"}
      description={
        phone
          ? "It opens full screen from its own icon, like any other app."
          : `It opens in its own window from your ${kind === "safari" ? "Dock" : "Dock or Start menu"}, already signed in.`
      }
      footer={
        <>
          {(kind === "firefox" || kind === "other") && <CopyLink />}
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <ol className="space-y-2.5 text-[13px] leading-relaxed text-ink">{STEPS[kind]}</ol>
    </Modal>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-hover text-[11px] font-semibold text-muted tabular-nums">
        {n}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

const Key = ({ children }: { children: ReactNode }) => <span className="font-medium whitespace-nowrap">{children}</span>;
const Icon = ({ children }: { children: ReactNode }) => (
  <span className="mx-0.5 inline-flex size-5 translate-y-[3px] items-center justify-center rounded border border-line bg-surface text-muted [&>svg]:size-3.5">
    {children}
  </span>
);

const otherBrowser = (lead?: string) => (
  <Step n={1}>
    {lead && <span className="text-muted">{lead} </span>}
    Open Canopy in <Key>Chrome</Key>, <Key>Edge</Key> or <Key>Safari</Key> and choose <Key>Install Canopy</Key> there. On an iPhone, use
    Safari&rsquo;s <Key>Share</Key> button, then <Key>Add to Home Screen</Key>.
  </Step>
);

const STEPS: Record<InstallKind, ReactNode> = {
  installed: null,
  prompt: null,
  ios: (
    <>
      <Step n={1}>
        Tap Share
        <Icon>
          <Share />
        </Icon>
        in Safari&rsquo;s toolbar. In Chrome it&rsquo;s at the right of the address bar.
      </Step>
      <Step n={2}>
        Scroll down and tap <Key>Add to Home Screen</Key>
        <Icon>
          <SquarePlus />
        </Icon>
      </Step>
      <Step n={3}>
        Tap <Key>Add</Key>. Canopy is on your Home Screen.
      </Step>
    </>
  ),
  android: (
    <>
      <Step n={1}>
        Open your browser&rsquo;s menu
        <Icon>
          <EllipsisVertical />
        </Icon>
      </Step>
      <Step n={2}>
        Tap <Key>Install app</Key> or <Key>Add to Home screen</Key>.
      </Step>
    </>
  ),
  chrome: (
    <>
      <Step n={1}>
        Click the install icon
        <Icon>
          <MonitorDown />
        </Icon>
        at the right end of the address bar.
      </Step>
      <Step n={2}>
        No icon? Open Chrome&rsquo;s menu
        <Icon>
          <EllipsisVertical />
        </Icon>
        then <Key>Cast, save and share</Key> → <Key>Install page as app</Key>. If it says <Key>Open in Canopy</Key>, it&rsquo;s already
        installed.
      </Step>
    </>
  ),
  edge: (
    <>
      <Step n={1}>
        Click the install icon at the right end of the address bar.
      </Step>
      <Step n={2}>
        No icon? Open Edge&rsquo;s <Key>⋯</Key> menu, then <Key>Apps</Key> → <Key>Install this site as an app</Key>.
      </Step>
    </>
  ),
  safari: (
    <>
      <Step n={1}>
        In the menu bar, choose <Key>File</Key> → <Key>Add to Dock…</Key>
      </Step>
      <Step n={2}>
        Click <Key>Add</Key>. Canopy is in your Dock and Applications folder. This needs macOS Sonoma or later.
      </Step>
    </>
  ),
  firefox: otherBrowser("Firefox can’t install websites as apps."),
  other: otherBrowser(),
};

function CopyLink() {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      onClick={() => {
        void navigator.clipboard?.writeText(`${window.location.origin}/home`).then(() => setCopied(true));
      }}
    >
      {copied ? "Copied" : "Copy link"}
    </Button>
  );
}
