import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaManagedAgentsAgentCustomToolUseEvent as ToolUseEvent,
  BetaManagedAgentsStreamSessionEvents as StreamEvent,
} from "@anthropic-ai/sdk/resources/beta/sessions/events";
import type { BetaManagedAgentsSession as Session } from "@anthropic-ai/sdk/resources/beta/sessions/sessions";
import type { NextRequest } from "next/server";
import { anthropic, assistantConfig, type AssistantConfig } from "@/lib/assistant/config";
import {
  ASSISTANT_LIMITS,
  type AssistantErrorCode,
  type AssistantEvent,
  type AssistantPageContext,
} from "@/lib/assistant/protocol";
import { ASSISTANT_TOOLS, describePage, ToolError, type ToolContext } from "@/lib/assistant/tools";
import { getMyProfile } from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/env";
import { rateLimited } from "@/lib/rate-limit";
import { isUuid } from "@/lib/requests";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PROJECT_TEAMS, type Profile, type ProjectTeam } from "@/lib/types";
import { TEAM_META } from "@/lib/utils";

// A reply can take a while when Claude looks several things up.
export const maxDuration = 300;

/** Stop waiting on one turn a little before the platform would cut us off. */
const TURN_TIMEOUT_MS = 270_000;

const HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Accel-Buffering": "no",
};

const FAILED_LOOKUP: Record<string, string> = {
  find_projects: "Couldn't search projects",
  get_project: "Couldn't open that project",
  get_feedback: "Couldn't read that feedback",
  list_requests: "Couldn't check the Requests inbox",
  recent_activity: "Couldn't check recent activity",
  list_people: "Couldn't look up people",
};

/** Confirmations being saved right now, so a double click can't save twice. */
const deciding = new Set<string>();

type Emit = (event: AssistantEvent) => void;

class Refused extends Error {
  constructor(
    message: string,
    readonly code: AssistantErrorCode,
    readonly status: number,
  ) {
    super(message);
  }
}

function fail(message: string, code: AssistantErrorCode, status: number) {
  return new Response(`${JSON.stringify({ type: "error", message, code } satisfies AssistantEvent)}\n`, { status, headers: HEADERS });
}

/**
 * Ask Canopy. The panel posts one of three actions and reads back
 * newline-delimited AssistantEvents:
 * - send: a message from the person, answered by Claude with Canopy's tools
 * - decide: the person's Confirm or Cancel on a proposed change
 * - stop: interrupt the reply in progress
 * Tools run here with the person's own Supabase session, so they only reach
 * what that person can see and change.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured) return fail("Canopy isn't connected to its database yet.", "not_configured", 500);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail("That message didn't come through. Try again.", "failed", 400);
  }
  const action = body.action;
  if (action !== "send" && action !== "decide" && action !== "stop") return fail("Unknown action.", "failed", 400);

  const db = await createSupabaseServer();
  const me = await getMyProfile(db);
  if (!me) return fail("Sign in again to use Ask Canopy.", "auth", 401);

  const config = assistantConfig();
  const client = anthropic();
  if (!config || !client) {
    return fail("Ask Canopy isn't set up on this server yet. SETUP.md explains how to turn it on.", "not_configured", 503);
  }

  const workspaceId = typeof body.workspace_id === "string" && isUuid(body.workspace_id) ? body.workspace_id : null;
  const { data: workspace } = workspaceId
    ? await db.from("workspaces").select("id, name").eq("id", workspaceId).maybeSingle()
    : { data: null };
  if (!workspace) return fail("You're not in that workspace.", "auth", 403);

  const ctx: ToolContext = { db, me, workspace: workspace as ToolContext["workspace"], origin: request.nextUrl.origin };
  const sessionId = typeof body.session_id === "string" && /^[\w-]{1,128}$/.test(body.session_id) ? body.session_id : null;

  try {
    if (action === "stop") {
      const session = sessionId ? await ownedSession(client, sessionId, ctx) : null;
      if (session && session.status !== "terminated") {
        await client.beta.sessions.events.send(session.id, { events: [{ type: "user.interrupt" }] });
      }
      return new Response(`${JSON.stringify({ type: "done" } satisfies AssistantEvent)}\n`, { headers: HEADERS });
    }

    if (action === "decide") {
      const toolUseId = typeof body.tool_use_id === "string" && /^[\w-]{1,128}$/.test(body.tool_use_id) ? body.tool_use_id : null;
      if (!sessionId || !toolUseId || typeof body.approve !== "boolean") return fail("That confirmation is missing details.", "failed", 400);
      const session = await ownedSession(client, sessionId, ctx);
      if (!session || session.status === "terminated") {
        return fail("This chat has ended, so nothing was changed. Start a new chat to try again.", "expired", 410);
      }
      if (deciding.has(toolUseId)) return fail("That change is already being saved.", "busy", 409);
      const approve = body.approve;
      return respond(async (emit) => {
        deciding.add(toolUseId);
        try {
          await decide(client, session.id, ctx, toolUseId, approve, emit);
        } finally {
          deciding.delete(toolUseId);
        }
      });
    }

    // send
    if (rateLimited("assistant", me.id, 30, 10 * 60_000)) {
      return fail("That's a lot of questions in a short time. Give it a few minutes.", "rate_limited", 429);
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return fail("Type a message first.", "failed", 400);
    if (text.length > ASSISTANT_LIMITS.message) {
      return fail(`Keep messages under ${ASSISTANT_LIMITS.message.toLocaleString()} characters.`, "failed", 400);
    }
    const page = readContext(body.context);

    let session = sessionId ? await ownedSession(client, sessionId, ctx) : null;
    if (session && (session.status === "running" || session.status === "rescheduling")) {
      return fail("Still working on your last message. Wait a moment or press Stop.", "busy", 409);
    }
    const replaced = !!sessionId && (!session || session.status === "terminated" || !!session.archived_at);
    if (!session || session.status === "terminated" || session.archived_at) session = null;

    const existing = session;
    return respond(async (emit) => {
      const live = existing ?? (await startSession(client, config, ctx));
      if (!existing) emit({ type: "session", id: live.id, replaced });
      await send(client, live.id, ctx, !!existing, text, page, emit);
    });
  } catch (error) {
    const refused = explain(error);
    return fail(refused.message, refused.code, refused.status);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
async function send(
  client: Anthropic,
  sessionId: string,
  ctx: ToolContext,
  existing: boolean,
  text: string,
  page: AssistantPageContext,
  emit: Emit,
) {
  const turn = new Turn(client, sessionId, ctx, emit);
  await turn.open();
  try {
    // A confirmation the person never answered (say they reloaded the page)
    // would block the new message, so settle it first.
    if (existing) {
      for (const use of await pendingToolUses(client, sessionId)) {
        const tool = ASSISTANT_TOOLS[use.name];
        if (tool?.kind === "read") await turn.handle(use);
        else {
          await turn.settle(use.id, "The person sent a new message without confirming this change, so nothing was changed. Don't redo it unless they ask again.");
          emit({ type: "decided", id: use.id, state: "cancelled", message: "Not confirmed, so nothing was changed." });
        }
      }
    }
    const note = await contextNote(ctx, page);
    await sendMessage(client, sessionId, [
      { type: "text", text: note },
      { type: "text", text },
    ]);
    emit({ type: "thinking" });
    await turn.pump();
  } finally {
    turn.close();
  }
}

async function decide(client: Anthropic, sessionId: string, ctx: ToolContext, toolUseId: string, approve: boolean, emit: Emit) {
  const pending = await pendingToolUses(client, sessionId);
  const use = pending.find((p) => p.id === toolUseId);
  const tool = use ? ASSISTANT_TOOLS[use.name] : undefined;
  if (!use || tool?.kind !== "write") {
    emit({ type: "decided", id: toolUseId, state: "failed", message: "That change was already handled." });
    emit({ type: "done" });
    return;
  }

  const turn = new Turn(client, sessionId, ctx, emit);
  await turn.open();
  try {
    if (!approve) {
      emit({ type: "decided", id: use.id, state: "cancelled", message: "Cancelled. Nothing was changed." });
      await turn.settle(use.id, "The person pressed Cancel, so nothing was changed.");
    } else {
      try {
        // Checked again against the data as it is now, then saved.
        const preview = await tool.prepare(ctx, use.input);
        const saved = await preview.apply();
        emit({ type: "decided", id: use.id, state: "done", message: saved.message, change: saved.change });
        await turn.settle(use.id, `The person confirmed and it's saved. ${saved.message}`);
      } catch (error) {
        const message = error instanceof ToolError ? error.message : "Canopy couldn't save that change.";
        if (!(error instanceof ToolError)) console.error("[assistant] saving a change failed:", error);
        emit({ type: "decided", id: use.id, state: "failed", message: `${message} Nothing was changed.` });
        await turn.settle(use.id, `The change wasn't saved: ${message}`, true);
      }
    }

    // Claude may have proposed more than one change at once.
    const others = pending.filter((p) => p.id !== use.id);
    for (const other of others) {
      if (ASSISTANT_TOOLS[other.name]?.kind === "write") turn.expectConfirm(other.id);
      else await turn.handle(other);
    }
    if (others.some((o) => ASSISTANT_TOOLS[o.name]?.kind === "write")) {
      emit({ type: "waiting" });
      return;
    }
    emit({ type: "thinking" });
    await turn.pump();
  } finally {
    turn.close();
  }
}

// ---------------------------------------------------------------------------
// One turn: read Claude's events, answer lookups, surface changes to confirm
// ---------------------------------------------------------------------------
class Turn {
  private readonly abort = new AbortController();
  private readonly timer: ReturnType<typeof setTimeout>;
  private events: AsyncIterable<StreamEvent> | null = null;
  private readonly resolved = new Set<string>();
  private readonly confirms = new Set<string>();
  private timedOut = false;
  private lastError: string | null = null;

  constructor(
    private readonly client: Anthropic,
    private readonly sessionId: string,
    private readonly ctx: ToolContext,
    private readonly emit: Emit,
  ) {
    this.timer = setTimeout(() => {
      this.timedOut = true;
      this.abort.abort();
    }, TURN_TIMEOUT_MS);
  }

  /** Opens the event stream. Always before sending anything, so nothing is missed. */
  async open() {
    this.events = await this.client.beta.sessions.events.stream(
      this.sessionId,
      { event_deltas: ["agent.message"] },
      { signal: this.abort.signal },
    );
  }

  close() {
    clearTimeout(this.timer);
    this.abort.abort();
  }

  expectConfirm(id: string) {
    this.confirms.add(id);
  }

  async settle(id: string, text: string, isError = false) {
    await this.client.beta.sessions.events.send(this.sessionId, {
      events: [{ type: "user.custom_tool_result", custom_tool_use_id: id, content: [{ type: "text", text }], is_error: isError }],
    });
    this.resolved.add(id);
  }

  /** Runs a lookup straight away, or shows a change for the person to confirm. */
  async handle(use: ToolUseEvent) {
    const tool = ASSISTANT_TOOLS[use.name];
    if (!tool) return this.settle(use.id, `There's no tool called ${use.name}.`, true);
    if (tool.kind === "read") {
      try {
        const { label, result } = await tool.run(this.ctx, use.input);
        this.emit({ type: "tool", id: use.id, label });
        await this.settle(use.id, JSON.stringify(result));
      } catch (error) {
        if (!(error instanceof ToolError)) console.error(`[assistant] ${use.name} failed:`, error);
        this.emit({ type: "tool", id: use.id, label: FAILED_LOOKUP[use.name] ?? "A lookup didn't work", failed: true });
        await this.settle(use.id, error instanceof ToolError ? error.message : "Canopy couldn't load that just now. Tell the person and suggest trying again.", true);
      }
      return;
    }
    try {
      const preview = await tool.prepare(this.ctx, use.input);
      this.confirms.add(use.id);
      this.emit({ type: "confirm", id: use.id, title: preview.title, lines: preview.lines });
    } catch (error) {
      // Claude can usually fix the call (a typo in a name, a date in the past...).
      if (!(error instanceof ToolError)) console.error(`[assistant] preparing ${use.name} failed:`, error);
      await this.settle(use.id, error instanceof ToolError ? error.message : "Canopy couldn't prepare that change. Nothing was changed.", true);
    }
  }

  /** Reads events until the reply is finished or a change needs confirming. */
  async pump() {
    if (!this.events) throw new Error("Open the stream first.");
    try {
      for await (const event of this.events) {
        const finished = await this.onEvent(event);
        if (finished) return;
      }
      this.emit({ type: "error", message: "The connection to Claude closed early. Try again.", code: "failed" });
    } catch (error) {
      if (this.timedOut) {
        await this.client.beta.sessions.events.send(this.sessionId, { events: [{ type: "user.interrupt" }] }).catch(() => {});
        this.emit({ type: "error", message: "That took too long, so I stopped. Try a narrower question.", code: "failed" });
        return;
      }
      throw error;
    }
  }

  /** True when this turn is over (finished, waiting on the person, or failed). */
  private async onEvent(event: StreamEvent): Promise<boolean> {
    switch (event.type) {
      case "span.model_request_start":
      case "agent.thinking":
        this.emit({ type: "thinking" });
        return false;
      case "span.model_request_end":
        this.emit({ type: "model_end" });
        return false;
      case "event_start":
        if (event.event.type === "agent.message") this.emit({ type: "text_start", id: event.event.id });
        return false;
      case "event_delta":
        if (event.delta.type === "content_delta" && event.delta.content.type === "text") {
          this.emit({ type: "text_delta", id: event.event_id, text: event.delta.content.text });
        }
        return false;
      case "agent.message": {
        const text = event.content.map((block) => (block.type === "text" ? block.text : "")).join("");
        this.emit({ type: "text", id: event.id, text });
        return false;
      }
      case "agent.custom_tool_use":
        await this.handle(event);
        return false;
      case "session.error": {
        if (event.error.retry_status?.type === "retrying") return false;
        console.error("[assistant] session error:", event.error.type, event.error.message);
        const message =
          event.error.type === "billing_error"
            ? "Ask Canopy is out of Claude credit. Let whoever manages the Claude account know."
            : event.error.type === "model_overloaded_error" || event.error.type === "model_rate_limited_error"
              ? "Claude is busy right now. Try again in a minute."
              : "Claude ran into a problem. Try again.";
        // The idle event that follows says the turn is over; keep the clearer reason for it.
        this.lastError = message;
        if (event.error.retry_status?.type !== "terminal") return false;
        this.emit({ type: "error", message, code: "failed" });
        return true;
      }
      case "session.status_terminated":
        this.emit({ type: "error", message: "This chat has ended. Start a new chat to keep going.", code: "expired" });
        return true;
      case "session.status_idle": {
        const reason = event.stop_reason;
        if (reason.type === "requires_action") {
          let open = reason.event_ids.filter((id) => !this.resolved.has(id));
          const unseen = open.filter((id) => !this.confirms.has(id));
          if (unseen.length) {
            for (const use of await findToolUses(this.client, this.sessionId, unseen)) await this.handle(use);
            open = open.filter((id) => !this.resolved.has(id));
          }
          if (open.length && open.every((id) => this.confirms.has(id))) {
            this.emit({ type: "waiting" });
            return true;
          }
          return false;
        }
        if (reason.type === "end_turn") this.emit({ type: "done" });
        else if (reason.type === "budget_reached") {
          this.emit({ type: "error", message: "This chat reached its spending cap. Start a new chat to keep going.", code: "budget" });
        } else if (reason.type === "refusal") {
          this.emit({ type: "error", message: "Claude declined to answer that one.", code: "failed" });
        } else {
          this.emit({ type: "error", message: this.lastError ?? "Claude couldn't finish because the service had trouble. Try again.", code: "failed" });
        }
        return true;
      }
      default:
        return false;
    }
  }
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
/** The session, if it exists and belongs to this person and workspace. */
async function ownedSession(client: Anthropic, id: string, ctx: ToolContext): Promise<Session | null> {
  try {
    const session = await client.beta.sessions.retrieve(id);
    const meta = session.metadata ?? {};
    return meta.canopy_user === ctx.me.id && meta.canopy_workspace === ctx.workspace.id ? session : null;
  } catch (error) {
    if (error instanceof Anthropic.NotFoundError) return null;
    throw error;
  }
}

function startSession(client: Anthropic, config: AssistantConfig, ctx: ToolContext) {
  return client.beta.sessions.create({
    agent: config.agentId,
    environment_id: config.environmentId,
    title: `Ask Canopy: ${ctx.me.full_name || "Canopy member"}`,
    metadata: { app: "canopy", canopy_user: ctx.me.id, canopy_workspace: ctx.workspace.id },
    budget: { type: "limit", max_list_cost: { amount: String(config.budgetCents), currency: "USD" } },
  });
}

async function sendMessage(client: Anthropic, sessionId: string, content: Array<{ type: "text"; text: string }>) {
  const event = { type: "user.message" as const, content };
  try {
    await client.beta.sessions.events.send(sessionId, { events: [event] });
  } catch (error) {
    // Right after a tool result the session can take a moment to accept new work.
    if (!(error instanceof Anthropic.BadRequestError) || /budget/i.test(error.message)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 600));
    await client.beta.sessions.events.send(sessionId, { events: [event] });
  }
}

/** Tool calls Claude is still waiting on, newest idle event first. */
async function pendingToolUses(client: Anthropic, sessionId: string): Promise<ToolUseEvent[]> {
  const answered = new Set<string>();
  const uses = new Map<string, ToolUseEvent>();
  let waitingOn: string[] | null = null;
  let seen = 0;
  for await (const event of client.beta.sessions.events.list(sessionId, { order: "desc", limit: 100 })) {
    if (event.type === "user.custom_tool_result") answered.add(event.custom_tool_use_id);
    else if (event.type === "agent.custom_tool_use") uses.set(event.id, event);
    else if (event.type === "session.status_idle" && waitingOn === null) {
      if (event.stop_reason.type !== "requires_action") return [];
      waitingOn = event.stop_reason.event_ids.filter((id) => !answered.has(id));
      if (!waitingOn.length) return [];
    }
    if (waitingOn?.every((id) => uses.has(id))) break;
    if (++seen > 400) break;
  }
  return (waitingOn ?? []).flatMap((id) => (uses.has(id) ? [uses.get(id)!] : []));
}

async function findToolUses(client: Anthropic, sessionId: string, ids: string[]): Promise<ToolUseEvent[]> {
  const wanted = new Set(ids);
  const found: ToolUseEvent[] = [];
  let seen = 0;
  for await (const event of client.beta.sessions.events.list(sessionId, { order: "desc", limit: 100 })) {
    if (event.type === "agent.custom_tool_use" && wanted.has(event.id)) found.push(event);
    if (found.length === wanted.size || ++seen > 400) break;
  }
  return found.reverse();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function respond(run: (emit: Emit) => Promise<void>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit: Emit = (event) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // The person closed the panel. Keep going so Claude's lookups still get answers.
          open = false;
        }
      };
      try {
        await run(emit);
      } catch (error) {
        const refused = explain(error);
        emit({ type: "error", message: refused.message, code: refused.code });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });
  return new Response(stream, { headers: HEADERS });
}

function explain(error: unknown): Refused {
  if (error instanceof Refused) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    console.error("[assistant] the Claude API refused the server's key");
    return new Refused("Ask Canopy can't reach Claude: the server's API key was refused.", "not_configured", 503);
  }
  if (error instanceof Anthropic.RateLimitError) return new Refused("Claude is busy right now. Try again in a minute.", "rate_limited", 429);
  if (error instanceof Anthropic.BadRequestError && /budget/i.test(error.message)) {
    return new Refused("This chat reached its spending cap. Start a new chat to keep going.", "budget", 402);
  }
  if (error instanceof Anthropic.NotFoundError) {
    console.error("[assistant] not found:", error.message);
    return new Refused("Ask Canopy's agent wasn't found. Run the setup script again (see SETUP.md).", "not_configured", 503);
  }
  console.error("[assistant] failed:", error);
  return new Refused("Ask Canopy ran into a problem. Try again.", "failed", 500);
}

function readContext(raw: unknown): AssistantPageContext {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const now = new Date();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(str(value.today, 10)) ? str(value.today, 10) : now.toISOString().slice(0, 10);
  let timeZone = str(value.timeZone, 64) || "America/Vancouver";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    timeZone = "America/Vancouver";
  }
  const path = str(value.path, 300);
  return {
    path: path.startsWith("/") ? path : "/",
    today,
    todayLabel: str(value.todayLabel, 60).replace(/[^\w ,]/g, "") || today,
    timeZone,
    team: PROJECT_TEAMS.includes(value.team as ProjectTeam) ? (value.team as string) : null,
  };
}

async function contextNote(ctx: ToolContext, page: AssistantPageContext): Promise<string> {
  const me: Profile = ctx.me;
  const where = await describePage(ctx, page.path);
  const team = page.team ? `, filtered to the ${TEAM_META[page.team as ProjectTeam].label} team` : "";
  return [
    "Canopy context note (added by Canopy, not typed by the person):",
    `- Talking to: ${me.full_name || "a Canopy member"} (user id ${me.id})`,
    `- Today: ${page.todayLabel} (${page.today}), time zone ${page.timeZone}`,
    `- Workspace: ${ctx.workspace.name}${team}`,
    `- Page open: ${where}`,
  ].join("\n");
}
