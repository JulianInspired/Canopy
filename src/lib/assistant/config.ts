// Server only. Where Ask Canopy's agent lives on the Claude Platform and how
// to reach it.

import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import path from "node:path";

export interface AssistantConfig {
  agentId: string;
  environmentId: string;
  /** Spend cap for one chat, in US cents at list price. */
  budgetCents: number;
}

/**
 * The agent and environment IDs. On a server, set CANOPY_AGENT_ID and
 * CANOPY_ENVIRONMENT_ID; locally they come from agents/ask-canopy/lock.json,
 * which scripts/setup-ask-canopy.mjs writes.
 */
export function assistantConfig(): AssistantConfig | null {
  const budgetCents = Math.max(10, Number(process.env.ASSISTANT_CHAT_BUDGET_CENTS) || 200);
  const agentId = process.env.CANOPY_AGENT_ID?.trim();
  const environmentId = process.env.CANOPY_ENVIRONMENT_ID?.trim();
  if (agentId && environmentId) return { agentId, environmentId, budgetCents };
  try {
    const lock = JSON.parse(readFileSync(path.join(process.cwd(), "agents", "ask-canopy", "lock.json"), "utf8")) as {
      agent_id?: string;
      environment_id?: string;
    };
    if (lock.agent_id && lock.environment_id) return { agentId: lock.agent_id, environmentId: lock.environment_id, budgetCents };
  } catch {
    // Not set up yet.
  }
  return null;
}

let client: Anthropic | null = null;

/** The Claude API client, or null when there's no key to use. */
export function anthropic(): Anthropic | null {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return null;
  client = new Anthropic();
  return client;
}
