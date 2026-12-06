// Creates or updates the Ask Canopy agent and its environment on the Claude
// Platform (Managed Agents) and records their IDs in agents/ask-canopy/lock.json,
// which the app reads. Run it once, and again after editing agent.json or
// system.md:
//
//   node --env-file=.env.local scripts/setup-ask-canopy.mjs            (apply)
//   node --env-file=.env.local scripts/setup-ask-canopy.mjs --dry-run  (show the plan only)
//
// It needs ANTHROPIC_API_KEY in .env.local (see SETUP.md).

import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "agents", "ask-canopy");
const lockPath = path.join(dir, "lock.json");
const read = (name) => readFileSync(path.join(dir, name), "utf8");

const agentBody = { ...JSON.parse(read("agent.json")), system: read("system.md").trim() };
const environmentBody = JSON.parse(read("environment.json"));
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, "utf8")) : {};
const dryRun = process.argv.includes("--dry-run");
const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

const plan = {
  environment: !lock.environment_id ? "create" : lock.environment_hash !== fingerprint(environmentBody) ? "changed" : "unchanged",
  agent: !lock.agent_id ? "create" : lock.agent_hash !== fingerprint(agentBody) ? "update" : "unchanged",
};

console.log(`Environment "${environmentBody.name}": ${plan.environment}${lock.environment_id ? ` (${lock.environment_id})` : ""}`);
console.log(`Agent "${agentBody.name}" on ${agentBody.model.id}: ${plan.agent}${lock.agent_id ? ` (${lock.agent_id}, version ${lock.agent_version})` : ""}`);
console.log(`Tools: ${agentBody.tools.map((t) => t.name).join(", ")}`);
if (plan.environment === "changed") {
  console.log("environment.json changed. Environments are kept as created; remove environment_id from lock.json to make a new one.");
}
if (dryRun) process.exit(0);
if (plan.agent === "unchanged" && plan.environment !== "create") {
  console.log("Nothing to do.");
  process.exit(0);
}

const client = new Anthropic();
const next = { ...lock };

try {
  if (plan.environment === "create") {
    const environment = await client.beta.environments.create(environmentBody);
    next.environment_id = environment.id;
    next.environment_hash = fingerprint(environmentBody);
    console.log(`Created environment ${environment.id}`);
  }

  if (plan.agent === "create") {
    const agent = await client.beta.agents.create(agentBody);
    Object.assign(next, { agent_id: agent.id, agent_version: agent.version });
    console.log(`Created agent ${agent.id} (version ${agent.version})`);
  } else if (plan.agent === "update") {
    // `version` makes the update fail instead of overwriting a change made elsewhere.
    const agent = await client.beta.agents.update(lock.agent_id, { ...agentBody, version: lock.agent_version });
    next.agent_version = agent.version;
    console.log(`Updated agent ${agent.id} to version ${agent.version}`);
  }
  next.agent_hash = fingerprint(agentBody);
} catch (error) {
  if (error instanceof Anthropic.AuthenticationError) {
    console.error("The Claude API refused the key. Check ANTHROPIC_API_KEY in .env.local.");
  } else if (error instanceof Anthropic.APIError) {
    console.error(`Claude API error ${error.status}: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
} finally {
  if (next.agent_id || next.environment_id) {
    writeFileSync(lockPath, `${JSON.stringify({ ...next, updated_at: new Date().toISOString() }, null, 2)}\n`);
  }
}
