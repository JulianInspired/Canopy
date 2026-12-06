// Server only: sends a new design request to the design team by Slack or email.
// Both are optional. Without them, requests still land in the Requests inbox.
//
//   SLACK_REQUESTS_WEBHOOK_URL  Slack incoming webhook for the requests channel
//   RESEND_API_KEY              Resend API key, for email
//   REQUESTS_EMAIL_TO           Who gets the email (comma separated)
//   REQUESTS_EMAIL_FROM         Sender, on a domain verified in Resend

import type { DesignRequest, RequestChannel, RequestDelivery } from "@/lib/types";
import { TEAM_META } from "@/lib/utils";

const TIMEOUT_MS = 8000;

function slackWebhook() {
  const url = process.env.SLACK_REQUESTS_WEBHOOK_URL?.trim();
  return url && url.startsWith("https://hooks.slack.com/") ? url : null;
}

function emailSettings() {
  const key = process.env.RESEND_API_KEY?.trim();
  const to = (process.env.REQUESTS_EMAIL_TO ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!key || !to.length) return null;
  return { key, to, from: process.env.REQUESTS_EMAIL_FROM?.trim() || "Canopy <onboarding@resend.dev>" };
}

/** Which channels are set up on the server, so the form can say so. */
export function requestChannels(): Record<RequestChannel, boolean> {
  return { slack: !!slackWebhook(), email: !!emailSettings() };
}

interface DeliveryContext {
  /** Canopy's address, for the "Open in Canopy" link. */
  origin: string;
  workspaceName: string;
  /** Reference images, as short-lived links (the email attaches them). */
  files?: Array<{ filename: string; url: string; size: number }>;
}

/** Resend allows about 40 MB per email; leave room for the encoding. */
const EMAIL_ATTACHMENT_BUDGET = 25 * 1024 * 1024;

function imageCount(request: DesignRequest) {
  const n = request.attachments?.length ?? 0;
  return n ? `${n} reference image${n === 1 ? "" : "s"}` : null;
}

export async function deliverRequest(
  request: DesignRequest,
  context: DeliveryContext,
): Promise<{ status: RequestDelivery; error?: string }> {
  try {
    if (request.channel === "slack") {
      const url = slackWebhook();
      if (!url) return { status: "not_configured" };
      await sendSlack(url, request, context);
    } else {
      const settings = emailSettings();
      if (!settings) return { status: "not_configured" };
      await sendEmail(settings, request, context);
    }
    return { status: "sent" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[requests] ${request.channel} delivery failed:`, message);
    return { status: "failed", error: message.slice(0, 500) };
  }
}

// ---------------------------------------------------------------------------
// Shared wording
// ---------------------------------------------------------------------------
function requestLink(request: DesignRequest, origin: string) {
  return `${origin}/requests?request=${request.id}`;
}

function requester(request: DesignRequest) {
  return request.requester_name || request.requester_email || "Someone";
}

function neededBy(day: string | null) {
  if (!day) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });
}

function facts(request: DesignRequest): Array<[string, string]> {
  const rows: Array<[string, string]> = [["From", requester(request)]];
  if (request.requester_email) rows.push(["Email", request.requester_email]);
  if (request.team) rows.push(["Team", TEAM_META[request.team].label]);
  const due = neededBy(request.needed_by);
  if (due) rows.push(["Needed by", due]);
  return rows;
}

// ---------------------------------------------------------------------------
// Slack (incoming webhook, Block Kit)
// ---------------------------------------------------------------------------
/** Slack treats &, < and > as control characters in message text. */
const slackEscape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function sendSlack(url: string, request: DesignRequest, { origin, workspaceName }: DeliveryContext) {
  const link = requestLink(request, origin);
  const details = request.details ? slackEscape(request.details).slice(0, 2800) : "";
  const blocks: unknown[] = [
    {
      type: "section",
      text: { type: "mrkdwn", text: `:sparkles: *New design request*\n*<${link}|${slackEscape(request.title)}>*` },
    },
    {
      type: "section",
      fields: facts(request).map(([label, value]) => ({ type: "mrkdwn", text: `*${label}*\n${slackEscape(value)}` })),
    },
  ];
  if (details) blocks.push({ type: "section", text: { type: "mrkdwn", text: details } });
  const images = imageCount(request);
  if (images) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:frame_with_picture: ${images}, in Canopy` }] });
  blocks.push(
    {
      type: "actions",
      elements: [{ type: "button", text: { type: "plain_text", text: "Open in Canopy" }, url: link, style: "primary" }],
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `${slackEscape(workspaceName)} · ${request.source === "embed" ? "Embedded request form" : "Canopy request form"}`,
        },
      ],
    },
  );

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: `New design request: ${request.title} (from ${requester(request)})`, blocks }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Slack answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

// ---------------------------------------------------------------------------
// Email (Resend)
// ---------------------------------------------------------------------------
const html = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function sendEmail(
  settings: { key: string; to: string[]; from: string },
  request: DesignRequest,
  { origin, workspaceName, files = [] }: DeliveryContext,
) {
  const link = requestLink(request, origin);
  // Attach what fits; the rest are a click away in Canopy.
  let budget = EMAIL_ATTACHMENT_BUDGET;
  const attachments = files.filter((f) => (budget -= f.size) >= 0).map((f) => ({ filename: f.filename, path: f.url }));
  const images = imageCount(request);
  const imagesNote = images
    ? attachments.length === files.length
      ? `${images} attached.`
      : `${images}: ${attachments.length} attached, the rest are in Canopy.`
    : null;
  const rows = facts(request)
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#6e6d68;font-size:13px;white-space:nowrap">${html(label)}</td><td style="padding:4px 0;font-size:14px;color:#1f1f1e">${html(value)}</td></tr>`,
    )
    .join("");
  const details = request.details
    ? `<div style="margin-top:20px;padding:16px;border-radius:12px;background:#faf9f6;border:1px solid #efede8;font-size:14px;line-height:1.55;color:#1f1f1e;white-space:pre-wrap">${html(request.details)}</div>`
    : "";
  const body = `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f5f4f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:20px;padding:28px;border:1px solid #e8e6e1">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#e5682e;font-weight:600">New design request</div>
<h1 style="margin:8px 0 18px;font-size:22px;line-height:1.3;color:#1f1f1e">${html(request.title)}</h1>
<table style="border-collapse:collapse">${rows}</table>
${details}
${imagesNote ? `<p style="margin:16px 0 0;font-size:13px;color:#6e6d68">${html(imagesNote)}</p>` : ""}
<a href="${html(link)}" style="display:inline-block;margin-top:24px;padding:11px 18px;border-radius:999px;background:#e5682e;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Open in Canopy</a>
<p style="margin:24px 0 0;font-size:12px;color:#a3a19a">${html(workspaceName)}${request.requester_email ? ` · Reply to this email to answer ${html(requester(request))} directly.` : ""}</p>
</div></body></html>`;
  const text = [
    `New design request: ${request.title}`,
    "",
    ...facts(request).map(([label, value]) => `${label}: ${value}`),
    ...(request.details ? ["", request.details] : []),
    ...(imagesNote ? ["", imagesNote] : []),
    "",
    `Open in Canopy: ${link}`,
  ].join("\n");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: settings.from,
      to: settings.to,
      subject: `Design request: ${request.title}`,
      html: body,
      text,
      ...(request.requester_email ? { reply_to: request.requester_email } : {}),
      ...(attachments.length ? { attachments } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
}
