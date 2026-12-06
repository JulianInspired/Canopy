// Server only: emails people who were just invited, through Resend. Optional. Without it, the
// Invite to Collab dialog offers a ready-made Gmail draft instead.
//
//   RESEND_API_KEY      Resend API key (the same one request emails use)
//   INVITES_EMAIL_FROM  Sender on a domain verified in Resend, e.g. Canopy <canopy@example.com>.
//                       Falls back to REQUESTS_EMAIL_FROM. Resend's shared test sender can't
//                       reach coworkers, so without either one invites aren't emailed.

import type { InviteMessage } from "@/lib/invite-message";

const TIMEOUT_MS = 8000;

export function inviteEmailSettings(): { key: string; from: string } | null {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = (process.env.INVITES_EMAIL_FROM || process.env.REQUESTS_EMAIL_FROM)?.trim();
  return key && from ? { key, from } : null;
}

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One email per person, in a single Resend batch, so nobody sees the others' addresses. Replies go to the inviter. */
export async function sendInviteEmails(
  settings: { key: string; from: string },
  to: string[],
  { message, link, inviter, replyTo }: { message: InviteMessage; link: string; inviter: string; replyTo: string | null },
): Promise<void> {
  // The plain text's second paragraph ("<inviter> invited you to collaborate in …").
  const intro = message.text.split("\n\n")[1] ?? "";
  const body = `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f5f4f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:20px;padding:28px;border:1px solid #e8e6e1">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#e5682e;font-weight:600">Invite to collaborate</div>
<h1 style="margin:8px 0 14px;font-size:21px;line-height:1.3;color:#1f1f1e">${html(inviter)} invited you to Canopy</h1>
<p style="margin:0 0 10px;font-size:14px;line-height:1.55;color:#1f1f1e">${html(intro)}</p>
<p style="margin:0;font-size:14px;line-height:1.55;color:#6e6d68">Choose <b>Continue with Google</b> and use the email address this was sent to.</p>
<a href="${html(link)}" style="display:inline-block;margin-top:22px;padding:11px 18px;border-radius:999px;background:#e5682e;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Open Canopy</a>
<p style="margin:22px 0 0;font-size:12px;color:#a3a19a">${html(link)}</p>
</div></body></html>`;

  const response = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(
      to.map((email) => ({
        from: settings.from,
        to: [email],
        subject: message.subject,
        html: body,
        text: message.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      })),
    ),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
}
