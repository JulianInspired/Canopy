// The invite email's words, shared by the Gmail draft (browser) and the email Canopy sends itself (server).

import { SITE_URL } from "@/lib/env";

export interface InviteMessage {
  subject: string;
  text: string;
}

/** Where invitees go. The home page sends them to sign-in, then into the workspace. */
export function canopyLink(origin: string): string {
  return `${SITE_URL || origin.replace(/\/+$/, "")}/`;
}

/** True for links that only open on this computer (Canopy isn't hosted yet). */
export function isLocalLink(link: string): boolean {
  try {
    const host = new URL(link).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

export function inviteMessage({ inviter, workspaceName, link }: { inviter: string; workspaceName: string; link: string }): InviteMessage {
  return {
    subject: `${inviter} invited you to collaborate on Canopy`,
    text: [
      "Hi,",
      "",
      `${inviter} invited you to collaborate in ${workspaceName} on Canopy, where we review designs and track projects.`,
      "",
      `To join, open ${link} and choose Continue with Google, using the email address this was sent to.`,
    ].join("\n"),
  };
}

/** A Gmail compose window with the invite filled in, sent from `account` when you're signed in to several Google accounts. */
export function gmailDraftUrl(to: string[], message: InviteMessage, account?: string | null): string {
  const url = new URL("https://mail.google.com/mail/");
  if (account) url.searchParams.set("authuser", account);
  url.searchParams.set("view", "cm");
  url.searchParams.set("fs", "1");
  url.searchParams.set("to", to.join(","));
  url.searchParams.set("su", message.subject);
  url.searchParams.set("body", message.text);
  return url.toString();
}

/** What /api/invites/email did. Anything but "sent" means: offer the Gmail draft instead. */
export type InviteEmailResponse =
  | { ok: true; status: "sent"; sent: string[] }
  | { ok: true; status: "not_configured" | "local" | "failed"; error?: string }
  | { ok: false; error: string };
