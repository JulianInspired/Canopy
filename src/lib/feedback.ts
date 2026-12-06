import type { CommentThread } from "@/lib/types";
import { displayName } from "@/lib/utils";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Formats pin feedback for task trackers and chat:
 *   #1 [Open] Comment text — Author
 *      ↳ Reply — Author
 *      Link to pin
 * Plain text reads well in Slack/Linear; HTML keeps links clickable in Notion/Docs/email.
 */
export function feedbackSummary(input: {
  title: string;
  versionNumber: number;
  creativeUrl: string;
  threads: CommentThread[];
  pinUrl: (commentId: string) => string;
}): { plain: string; html: string } {
  const heading = `Feedback — ${input.title} (v${input.versionNumber})`;
  const lines: string[] = [heading, input.creativeUrl, ""];
  const html: string[] = [
    `<p><strong>${escapeHtml(heading)}</strong><br><a href="${input.creativeUrl}">${escapeHtml(input.creativeUrl)}</a></p>`,
  ];

  if (input.threads.length === 0) {
    lines.push("No pinned feedback yet.");
    html.push("<p>No pinned feedback yet.</p>");
  }

  for (const { root, replies } of input.threads) {
    const status = root.resolved ? "Resolved" : "Open";
    const link = input.pinUrl(root.id);
    lines.push(`#${root.pin_number} [${status}] ${root.body.trim()} — ${displayName(root.author)}`);
    for (const reply of replies) lines.push(`    ↳ ${reply.body.trim()} — ${displayName(reply.author)}`);
    lines.push(`    ${link}`, "");

    const replyHtml = replies.length
      ? `<ul>${replies.map((r) => `<li>${escapeHtml(r.body.trim())} — <em>${escapeHtml(displayName(r.author))}</em></li>`).join("")}</ul>`
      : "";
    html.push(
      `<p><strong>#${root.pin_number}</strong> [${status}] ${escapeHtml(root.body.trim())} — <em>${escapeHtml(displayName(root.author))}</em> · <a href="${link}">view pin</a></p>${replyHtml}`,
    );
  }

  return { plain: lines.join("\n").trimEnd(), html: html.join("") };
}
