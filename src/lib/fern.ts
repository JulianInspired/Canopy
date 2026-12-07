// Fern, Canopy's homepage assistant.
//
// Everything Fern says is worked out here, in plain code, from data Canopy
// already keeps: the project list, creatives someone is waiting on, the last
// two weeks of the activity log, and new requests. No AI service or API key
// is involved. A seed picks among a few wordings for each thing, so a fresh
// visit reads a little differently, while the words hold still as long as
// you stay on the page: only real changes move them.

import type { FernActivity, FernCreative, FernRequest } from "@/lib/data";
import type { Member, Profile, Project } from "@/lib/types";
import { dayNumber, daysUntil, displayName, parseDay, timeAgo } from "@/lib/utils";

// ---------------------------------------------------------------------------
// What a brief is made of
// ---------------------------------------------------------------------------
/** A piece of a sentence: plain text, or a name that links somewhere. */
export type Seg =
  | string
  | { kind: "project"; id: string; text: string }
  | { kind: "creative"; projectId: string; id: string; text: string }
  | { kind: "link"; href: string; text: string }
  | { kind: "strong"; text: string }
  /** Someone in a story (the Activity feeds): their name, a little darker than the words around it. */
  | { kind: "person"; id: string; text: string };

export type Tone = "hello" | "fresh" | "alert" | "warn" | "waiting" | "request" | "ahead" | "info" | "good";
export type Section = "fresh" | "attention" | "waiting" | "ahead" | "good";

export const SECTIONS: Section[] = ["fresh", "attention", "waiting", "ahead", "good"];
export const SECTION_LABEL: Record<Section, string> = {
  fresh: "Just in",
  attention: "Needs attention",
  waiting: "Waiting on someone",
  ahead: "Coming up",
  good: "Good news",
};

export interface Note {
  /** Stable per topic ("overdue", "approvals"…), so a refresh can tell new from changed. */
  id: string;
  section: Section;
  tone: Tone;
  text: Seg[];
  /** Changes when what the note says changes. */
  fingerprint: string;
}

export type StatTone = "good" | "alert" | "waiting" | "ahead" | "request";

export interface Stat {
  key: string;
  label: string;
  value: number;
  tone: StatTone;
  hint: string;
  href?: string;
}

export interface Brief {
  greeting: string;
  headline: Seg[];
  /** Where Fern would start, if there's somewhere to start. */
  focus: Seg[] | null;
  stats: Stat[];
  notes: Note[];
  /** Open projects past their due date, furthest behind first. */
  overdue: Project[];
  /** Open projects due in the next two weeks (today included), soonest first. */
  upcoming: Project[];
}

export interface BriefInput {
  me: Profile;
  members: Member[];
  /** The projects in view (the team filter already applied). */
  projects: Project[];
  creatives: FernCreative[];
  activity: FernActivity[];
  requests: FernRequest[];
  /** When you last saw Fern: null on a first visit. */
  since: number | null;
  now: number;
  /** Picks the wording; keep it fixed for a visit. */
  seed: number;
}

// ---------------------------------------------------------------------------
// Wording helpers
// ---------------------------------------------------------------------------
const DAY = 86_400_000;
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Small numbers as words ("three"), bigger ones as digits. */
const num = (n: number) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
const count = (n: number, noun: string, plural = `${noun}s`) => `${num(n)} ${n === 1 ? noun : plural}`;
const be = (n: number) => (n === 1 ? "is" : "are");
const have = (n: number) => (n === 1 ? "has" : "have");
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One of several wordings, chosen by the visit's seed and stable for it. */
function pick<T>(seed: number, key: string, options: T[]): T {
  return options[hash(`${seed}:${key}`) % options.length];
}

const strong = (text: string): Seg => ({ kind: "strong", text });
const project = (p: Pick<Project, "id" | "name">): Seg => ({ kind: "project", id: p.id, text: p.name });
const creative = (c: { id: string; title: string; project_id: string }): Seg => ({
  kind: "creative",
  projectId: c.project_id,
  id: c.id,
  text: c.title,
});
const inbox = (text = "inbox"): Seg => ({ kind: "link", href: "/requests", text });

/** Capitalise the first letter of a sentence made of pieces. */
function capSegs(segs: Seg[]): Seg[] {
  const [first, ...rest] = segs;
  return typeof first === "string" ? [cap(first), ...rest] : segs;
}

/** "A", "A and B", "A, B and C". */
function join(items: Array<Seg | Seg[]>): Seg[] {
  const out: Seg[] = [];
  items.forEach((item, i) => {
    if (i > 0) out.push(i === items.length - 1 ? " and " : ", ");
    out.push(...(Array.isArray(item) ? item : [item]));
  });
  return out;
}

/** Like join, but long lists end in "and four more". */
function series(items: Array<Seg | Seg[]>, max = 3): Seg[] {
  if (items.length <= max) return join(items);
  const shown = items.slice(0, max - 1);
  return join([...shown, `${num(items.length - shown.length)} more`]);
}

export function plainText(segs: Seg[]): string {
  return segs.map((s) => (typeof s === "string" ? s : s.text)).join("");
}

const weekday = (day: string) => parseDay(day).toLocaleDateString("en", { weekday: "long" });
const shortDate = (day: string) => parseDay(day).toLocaleDateString("en", { month: "short", day: "numeric" });

/** "today", "tomorrow", "yesterday", "on Thursday", "3 days ago", "on Dec 12". */
function when(day: string, now: number): string {
  const d = daysUntil(day, now);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  if (d > 1 && d < 7) return `on ${weekday(day)}`;
  if (d < -1 && d > -7) return `${num(-d)} days ago`;
  return `on ${shortDate(day)}`;
}

/** A short label for a date in a list: "tomorrow", "Thursday", "Dec 12". */
function whenShort(day: string, now: number): string {
  const d = daysUntil(day, now);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d > 1 && d < 7) return weekday(day);
  return shortDate(day);
}

/** "one day", "five days", "three weeks", "about six months". */
function span(days: number): string {
  const d = Math.max(1, Math.round(days));
  if (d < 14) return count(d, "day");
  if (d < 60) return count(Math.round(d / 7), "week");
  if (d < 365) return `about ${count(Math.round(d / 30), "month")}`;
  return `over ${count(Math.floor(d / 365), "year")}`;
}

/** "3 hours ago", "yesterday", or "on Dec 1" for longer gaps. */
function ago(time: number, now: number): string {
  if (now - time >= 7 * DAY) return `on ${new Date(time).toLocaleDateString("en", { month: "short", day: "numeric" })}`;
  return timeAgo(new Date(time).toISOString(), now);
}

function greet(name: string | undefined, now: number, seed: number): string {
  const date = new Date(now);
  const hour = date.getHours();
  const weekdayNumber = date.getDay();
  const base = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const options = [base, base];
  if (hour >= 5 && hour < 11) options.push("Morning");
  if (hour >= 5 && weekdayNumber === 1) options.push("Happy Monday");
  if (hour >= 5 && weekdayNumber === 5) options.push("Happy Friday");
  if (hour >= 5 && hour < 18) options.push("Hi");
  const word = pick(seed, "greet", options);
  return name ? `${word}, ${name}.` : `${word}.`;
}

// ---------------------------------------------------------------------------
// The brief
// ---------------------------------------------------------------------------
export function composeBrief(input: BriefInput): Brief {
  const { me, members, projects, since, now, seed } = input;
  const say = <T>(key: string, options: T[]) => pick(seed, key, options);

  const inView = new Set(projects.map((p) => p.id));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const people = new Map(members.map((m) => [m.user_id, m.profile]));
  const firstName = (id: string | null | undefined) => {
    if (!id) return "Someone";
    if (id === me.id) return "you";
    return displayName(people.get(id)).split(" ")[0];
  };

  const creatives = input.creatives.filter((c) => inView.has(c.project_id));
  const activity = input.activity.filter((a) => inView.has(a.project_id));
  const requests = input.requests;
  const daysLeft = (p: Project) => daysUntil(p.due_date as string, now);

  // --- Projects -------------------------------------------------------------
  const open = projects.filter((p) => p.status !== "done");
  const dated = open.filter((p) => p.due_date);
  // On hold means paused on purpose, so a passed due date there isn't "slipping":
  // those projects are named in the on-hold note instead, and never count as overdue.
  const isLate = (p: Project) => p.status !== "on_hold" && Boolean(p.due_date) && daysLeft(p) < 0;
  const overdue = dated.filter(isLate).sort((a, b) => daysLeft(a) - daysLeft(b));
  const dueToday = dated.filter((p) => daysLeft(p) === 0);
  const dueWeek = dated.filter((p) => daysLeft(p) >= 1 && daysLeft(p) <= 7).sort((a, b) => daysLeft(a) - daysLeft(b));
  const upcoming = dated.filter((p) => daysLeft(p) >= 0 && daysLeft(p) <= 14).sort((a, b) => daysLeft(a) - daysLeft(b));
  const notStarted = open.filter((p) => p.status === "not_started");
  const onHold = open.filter((p) => p.status === "on_hold");

  // --- Creatives --------------------------------------------------------------
  const awaiting = creatives.filter((c) => c.status === "in_review"); // oldest first (query order)
  const changes = creatives.filter((c) => c.status === "changes_requested");
  const blocked = creatives.filter((c) => c.status === "blocked");
  const blockedProjects = new Set(blocked.map((c) => c.project_id));
  const awaitingProjects = new Set(awaiting.map((c) => c.project_id));

  const active = open.filter((p) => p.status === "in_progress" || p.status === "in_review");
  const onTrack = active.filter((p) => !(p.due_date && daysLeft(p) < 0) && !blockedProjects.has(p.id));

  // Due soon (three days or less) but not under way.
  const atRisk = [...dueToday, ...dueWeek].filter((p) => daysLeft(p) <= 3 && (p.status === "not_started" || p.status === "on_hold"));
  const atRiskIds = new Set(atRisk.map((p) => p.id));

  // --- The last week, from the activity log -------------------------------------
  const weekAgo = now - 7 * DAY;
  const thisWeek = activity.filter((a) => Date.parse(a.created_at) >= weekAgo);

  // Due dates pushed later this week that still stand (newest change per project wins).
  const slipped: Array<{ project: Project; from: string; to: string }> = [];
  const seenDue = new Set<string>();
  for (const a of thisWeek) {
    if (a.kind !== "project_due_changed" || seenDue.has(a.project_id)) continue;
    seenDue.add(a.project_id);
    const from = typeof a.meta.from === "string" ? a.meta.from : null;
    const to = typeof a.meta.to === "string" ? a.meta.to : null;
    const p = byId.get(a.project_id);
    if (p && from && to && to > from && p.status !== "done" && p.due_date === to) slipped.push({ project: p, from, to });
  }

  const completed = [
    ...new Set(thisWeek.filter((a) => a.kind === "project_status_changed" && a.meta.to === "done").map((a) => a.project_id)),
  ]
    .map((id) => byId.get(id))
    .filter((p): p is Project => p?.status === "done");

  const approvedThisWeek = new Map<string, FernActivity>();
  for (const a of thisWeek) if (a.kind === "approved" && a.asset && !approvedThisWeek.has(a.asset.id)) approvedThisWeek.set(a.asset.id, a);

  // In progress, but nothing has happened for over two weeks.
  const lastTouched = new Map<string, number>();
  for (const a of activity) lastTouched.set(a.project_id, Math.max(lastTouched.get(a.project_id) ?? 0, Date.parse(a.created_at)));
  const stale = open
    .filter((p) => p.status === "in_progress" && !(p.due_date && daysLeft(p) < 0))
    .map((p) => ({ p, at: Math.max(lastTouched.get(p.id) ?? 0, Date.parse(p.updated_at)) }))
    .filter(({ at }) => now - at > 14 * DAY)
    .sort((a, b) => a.at - b.at);

  const unassigned = open
    // Overdue ones already say who has them.
    .filter((p) => !p.assignee_id && p.due_date && daysLeft(p) >= 0 && daysLeft(p) <= 14 && !atRiskIds.has(p.id))
    .sort((a, b) => daysLeft(a) - daysLeft(b));

  const notes: Note[] = [];
  const add = (id: string, section: Section, tone: Tone, text: Seg[], fingerprint?: string) =>
    notes.push({ id, section, tone, text, fingerprint: fingerprint ?? plainText(text) });

  // --- Just in ---------------------------------------------------------------------
  if (since === null) {
    add("hello", "fresh", "hello", [
      say("hello", [
        "Hi, I'm Fern. I keep an eye on every project here and let you know what needs you, so you don't have to go digging. ",
        "Hi, I'm Fern. I'll read through the projects, reviews and requests for you and flag what needs attention. ",
      ]),
      "This page updates on its own as work moves.",
    ]);
  } else if (now - since > 5 * 60_000) {
    const fresh = activity.filter((a) => Date.parse(a.created_at) > since && a.actor_id !== me.id);
    const freshRequests = requests.filter((r) => Date.parse(r.created_at) > since && r.requester_id !== me.id);
    const clauses: Seg[][] = [];
    const byKind = (...kinds: string[]) => fresh.filter((a) => kinds.includes(a.kind));
    const soleActor = (list: FernActivity[]) => {
      const ids = new Set(list.map((a) => a.actor_id));
      return ids.size === 1 ? firstName(list[0].actor_id) : null;
    };
    const assetOf = (a: FernActivity) => ({ id: a.asset?.id ?? "", title: a.asset?.title ?? "a creative", project_id: a.project_id });

    const approvals = byKind("approved");
    if (approvals.length === 1 && approvals[0].asset) clauses.push([firstName(approvals[0].actor_id), " approved ", creative(assetOf(approvals[0]))]);
    else if (approvals.length > 1) clauses.push([count(approvals.length, "creative"), " got approved"]);

    const asked = byKind("changes_requested");
    if (asked.length === 1 && asked[0].asset) clauses.push([firstName(asked[0].actor_id), " asked for changes on ", creative(assetOf(asked[0]))]);
    else if (asked.length > 1) clauses.push(["changes were requested on ", count(asked.length, "creative")]);

    const comments = byKind("comment_added", "reply_added");
    if (comments.length) {
      const who = soleActor(comments);
      clauses.push(who ? [who, " left ", count(comments.length, "new comment")] : [count(comments.length, "new comment"), " came in"]);
    }

    const uploads = byKind("creative_added", "version_added");
    if (uploads.length) {
      const who = soleActor(uploads);
      clauses.push(who ? [who, " uploaded ", count(uploads.length, "new file")] : [count(uploads.length, "new file"), " went up"]);
    }

    const finished = [...new Set(byKind("project_status_changed").filter((a) => a.meta.to === "done").map((a) => a.project_id))];
    if (finished.length === 1) clauses.push([project(byId.get(finished[0]) as Project), " was marked complete"]);
    else if (finished.length > 1) clauses.push([count(finished.length, "project"), " were marked complete"]);

    const updated = new Set(
      byKind("project_status_changed", "project_assigned", "project_due_changed", "project_priority_changed")
        .filter((a) => !finished.includes(a.project_id))
        .map((a) => a.project_id),
    );
    if (updated.size) {
      clauses.push([count(updated.size, finished.length ? "other project" : "project"), updated.size === 1 ? " was updated" : " were updated"]);
    }

    if (freshRequests.length === 1) clauses.push(["a new request came in from ", freshRequests[0].requester_name.split(" ")[0] || "someone"]);
    else if (freshRequests.length > 1) clauses.push([count(freshRequests.length, "new request"), " came in"]);

    const fingerprint = `fresh:${fresh.map((a) => a.id).join(",")}:${freshRequests.map((r) => r.id).join(",")}`;
    if (clauses.length) {
      const opener = say("fresh-open", ["Since you were last here ", "Since your last visit "]);
      add("fresh", "fresh", "fresh", [opener, ago(since, now), ", ", ...join(clauses), "."], fingerprint);
    } else if (now - since >= 60 * 60_000) {
      add(
        "fresh",
        "fresh",
        "fresh",
        [
          say("quiet", ["Nothing new from the team since you were last here ", "It's been quiet since your last visit "]),
          ago(since, now),
          ".",
        ],
        `quiet:${since}`,
      );
    }
  }

  // --- Needs attention -------------------------------------------------------------
  if (overdue.length === 1) {
    const p = overdue[0];
    const late = span(-daysLeft(p));
    const owner: Seg[] = p.assignee_id
      ? [p.assignee_id === me.id ? " It's yours." : ` ${cap(firstName(p.assignee_id))} has it.`]
      : [" Nobody is assigned to it yet."];
    add(
      "overdue",
      "attention",
      "alert",
      [
        ...say<Seg[]>("overdue-1", [
          [project(p), " is ", strong(`${late} overdue`), ` (it was due ${shortDate(p.due_date as string)}).`],
          ["Heads up: ", project(p), " was due ", when(p.due_date as string, now), " and isn't marked complete yet."],
          [project(p), " slipped past its due date ", when(p.due_date as string, now), " and is still open."],
        ]),
        ...owner,
      ],
    );
  } else if (overdue.length > 1) {
    const [first, ...rest] = overdue;
    add(
      "overdue",
      "attention",
      "alert",
      say<Seg[]>("overdue-n", [
        [
          cap(count(overdue.length, "project")),
          " are past their due dates. The furthest behind is ",
          project(first),
          ", ",
          strong(`${span(-daysLeft(first))} late`),
          ", followed by ",
          ...series(rest.map(project), 3),
          ".",
        ],
        [
          "You have ",
          strong(count(overdue.length, "overdue project")),
          ": ",
          ...series(overdue.map(project), 4),
          ". ",
          project(first),
          " has waited longest, at ",
          span(-daysLeft(first)),
          " past due.",
        ],
      ]),
    );
  }

  if (atRisk.length === 1) {
    const p = atRisk[0];
    add("at-risk", "attention", "warn", [
      project(p),
      " is due ",
      when(p.due_date as string, now),
      p.status === "on_hold" ? " but it's on hold." : say("at-risk-1", [" and hasn't been started yet.", " but hasn't started."]),
    ]);
  } else if (atRisk.length > 1) {
    add("at-risk", "attention", "warn", [
      cap(count(atRisk.length, "project")),
      " due in the next few days haven't really started: ",
      ...series(atRisk.map((p) => [project(p), ` (${whenShort(p.due_date as string, now)})`]), 3),
      ".",
    ]);
  }

  if (blocked.length === 1) {
    const c = blocked[0];
    const p = byId.get(c.project_id);
    add(
      "blocked",
      "attention",
      "alert",
      say<Seg[]>("blocked-1", [
        [creative(c), " in ", ...(p ? [project(p)] : ["a project"]), " is marked ", strong("blocked"), "."],
        ["Something's holding up ", creative(c), p ? " in " : "", ...(p ? [project(p)] : []), ": it's marked blocked."],
      ]),
    );
  } else if (blocked.length > 1) {
    const where = [...blockedProjects].map((id) => byId.get(id)).filter((p): p is Project => Boolean(p));
    add("blocked", "attention", "alert", [
      cap(count(blocked.length, "creative")),
      " are ",
      strong("blocked"),
      where.length === 1 ? " in " : ", across ",
      ...series(where.map(project), 3),
      ".",
    ]);
  }

  if (slipped.length === 1) {
    const { project: p, from, to } = slipped[0];
    const shift = span(dayNumber(to) - dayNumber(from));
    add(
      "slipped",
      "attention",
      "warn",
      say<Seg[]>("slipped-1", [
        ["The deadline for ", project(p), ` was pushed back ${shift} this week, to ${shortDate(to)}.`],
        [project(p), ` slipped ${shift} this week. It's now due ${when(to, now)}.`],
      ]),
    );
  } else if (slipped.length > 1) {
    add("slipped", "attention", "warn", [
      cap(count(slipped.length, "due date")),
      " moved later this week: ",
      ...series(
        slipped.map(({ project: p, from, to }) => [project(p), ` (+${dayNumber(to) - dayNumber(from)}d)`]),
        3,
      ),
      ".",
    ]);
  }

  if (unassigned.length === 1) {
    const p = unassigned[0];
    add("unassigned", "attention", "warn", [
      project(p),
      ` is due ${when(p.due_date as string, now)}`,
      say("unassigned-1", [" and nobody's assigned to it yet.", ", but it doesn't have an owner."]),
    ]);
  } else if (unassigned.length > 1) {
    add("unassigned", "attention", "warn", [
      cap(count(unassigned.length, "project")),
      " with deadlines in the next two weeks have no one assigned, including ",
      ...series(unassigned.map(project), 3),
      ".",
    ]);
  }

  // --- Waiting on someone ---------------------------------------------------------
  if (awaiting.length === 1) {
    const c = awaiting[0];
    const p = byId.get(c.project_id);
    const waited = (now - Date.parse(c.updated_at)) / DAY;
    add("approvals", "waiting", "waiting", [
      ...say<Seg[]>("approvals-1", [
        [creative(c), " in ", ...(p ? [project(p)] : ["a project"]), " is ready for review"],
        [creative(c), p ? " (" : "", ...(p ? [project(p), ")"] : []), " is waiting for someone to approve it"],
      ]),
      waited >= 2 ? `, and has been for ${span(waited)}.` : ".",
    ]);
  } else if (awaiting.length > 1) {
    const where = [...awaitingProjects].map((id) => byId.get(id)).filter((p): p is Project => Boolean(p));
    const oldest = awaiting[0];
    const waited = (now - Date.parse(oldest.updated_at)) / DAY;
    add("approvals", "waiting", "waiting", [
      cap(count(awaiting.length, "creative")),
      " are waiting for approval",
      where.length === 1 ? " in " : " across ",
      ...series(where.map(project), 3),
      ".",
      ...(waited >= 2 ? [" The oldest, ", creative(oldest), `, has been sitting for ${span(waited)}.`] : []),
    ]);
  }

  if (changes.length === 1) {
    const c = changes[0];
    const p = byId.get(c.project_id);
    add("changes", "waiting", "warn", [
      "Changes were requested on ",
      creative(c),
      ...(p ? [" in ", project(p)] : []),
      say("changes-1", [", so it's back with the designer.", ". It's back in the works."]),
    ]);
  } else if (changes.length > 1) {
    const where = [...new Set(changes.map((c) => c.project_id))].map((id) => byId.get(id)).filter((p): p is Project => Boolean(p));
    add("changes", "waiting", "warn", [
      cap(count(changes.length, "creative")),
      " have changes requested and are back in the works, in ",
      ...series(where.map(project), 3),
      ".",
    ]);
  }

  // Projects in review with nothing waiting for approval inside them (those are covered above).
  const reviewing = open.filter((p) => p.status === "in_review" && !awaitingProjects.has(p.id));
  if (reviewing.length === 1) {
    add("in-review", "waiting", "waiting", [project(reviewing[0]), " is in review."]);
  } else if (reviewing.length > 1) {
    add("in-review", "waiting", "waiting", [cap(count(reviewing.length, "project")), " are sitting in review: ", ...series(reviewing.map(project), 3), "."]);
  }

  if (requests.length) {
    const neededSoon = requests.filter((r) => r.needed_by && daysUntil(r.needed_by, now) <= 7).sort((a, b) => (a.needed_by as string).localeCompare(b.needed_by as string));
    const soon: Seg[] = neededSoon.length
      ? neededSoon.length === 1 && requests.length > 1
        ? [` One of them is needed ${when(neededSoon[0].needed_by as string, now)}.`]
        : neededSoon.length === 1
          ? [` It's needed ${when(neededSoon[0].needed_by as string, now)}.`]
          : [` ${cap(num(neededSoon.length))} of them are needed within the week.`]
      : [];
    if (requests.length === 1) {
      const r = requests[0];
      add("requests", "waiting", "request", [
        "A new request from ",
        r.requester_name.split(" ")[0] || "someone",
        " is waiting in the ",
        inbox(),
        ": ",
        strong(`“${r.title}”`),
        ".",
        ...soon,
      ]);
    } else {
      const oldest = requests[requests.length - 1];
      add("requests", "waiting", "request", [
        cap(count(requests.length, "new request")),
        " are waiting in the ",
        inbox(),
        `. The oldest came in ${timeAgo(oldest.created_at, now)}.`,
        ...soon,
      ]);
    }
  }

  // Ones due within days are already flagged above.
  const parked = onHold.filter((p) => !atRiskIds.has(p.id));
  if (parked.length === 1) {
    add("on-hold", "waiting", "info", [project(parked[0]), " is on hold."]);
  } else if (parked.length > 1) {
    add("on-hold", "waiting", "info", [cap(count(parked.length, "project")), " are on hold: ", ...series(parked.map(project), 3), "."]);
  }

  // --- Coming up ----------------------------------------------------------------------
  const todayNotRisky = dueToday.filter((p) => !atRiskIds.has(p.id));
  if (todayNotRisky.length === 1) {
    add(
      "today",
      "ahead",
      "ahead",
      say<Seg[]>("today-1", [
        ["Today's the deadline for ", project(todayNotRisky[0]), "."],
        [project(todayNotRisky[0]), " is due today."],
      ]),
    );
  } else if (todayNotRisky.length > 1) {
    add("today", "ahead", "ahead", [cap(count(todayNotRisky.length, "project")), " are due today: ", ...series(todayNotRisky.map(project), 4), "."]);
  }

  const weekNotRisky = dueWeek.filter((p) => !atRiskIds.has(p.id));
  if (weekNotRisky.length === 1) {
    add("week", "ahead", "ahead", [project(weekNotRisky[0]), ` is due ${when(weekNotRisky[0].due_date as string, now)}.`]);
  } else if (weekNotRisky.length > 1) {
    add("week", "ahead", "ahead", [
      say("week-n", ["Coming up this week: ", "Due over the next seven days: "]),
      ...series(weekNotRisky.map((p) => [project(p), ` (${whenShort(p.due_date as string, now)})`]), 4),
      ".",
    ]);
  }

  const mine = open.filter((p) => p.assignee_id === me.id);
  if (mine.length) {
    const mineSoon = mine.filter((p) => p.due_date && daysLeft(p) >= 0 && daysLeft(p) <= 7).length;
    const mineLate = mine.filter(isLate).length;
    const detail = [mineSoon && `${num(mineSoon)} due this week`, mineLate && `${num(mineLate)} overdue`].filter(Boolean) as string[];
    add("mine", "ahead", "info", [
      say("mine", ["On your plate: ", "Your own list: "]),
      count(mine.length, "open project"),
      detail.length ? `, with ${detail.join(" and ")}` : "",
      ".",
    ]);
  }

  // Who's carrying the most, when work is spread across people.
  const load = new Map<string, number>();
  for (const p of open) if (p.assignee_id) load.set(p.assignee_id, (load.get(p.assignee_id) ?? 0) + 1);
  const ranked = [...load.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length >= 2 && ranked[0][1] >= 5 && ranked[0][1] >= ranked[1][1] + 2) {
    const [who, n] = ranked[0];
    const late = open.filter((p) => p.assignee_id === who && isLate(p)).length;
    add("workload", "ahead", "info", [
      who === me.id ? "You have" : `${cap(firstName(who))} has`,
      " the most on ",
      who === me.id ? "your" : "their",
      ` plate right now: ${count(n, "open project")}`,
      late ? `, ${num(late)} of them overdue` : "",
      ".",
    ]);
  }

  if (stale.length === 1) {
    const { p, at } = stale[0];
    add("stale", "ahead", "info", [project(p), ` is in progress but hasn't moved in ${span((now - at) / DAY)}.`]);
  } else if (stale.length > 1) {
    add("stale", "ahead", "info", [
      cap(count(stale.length, "project")),
      " in progress haven't moved in over two weeks, like ",
      ...series(stale.map(({ p }) => project(p)), 3),
      ".",
    ]);
  }

  // --- Good news --------------------------------------------------------------------
  if (completed.length === 1) {
    add(
      "completed",
      "good",
      "good",
      say<Seg[]>("completed-1", [
        [project(completed[0]), " was wrapped up this week. Nice work."],
        ["One down: ", project(completed[0]), " was marked complete this week."],
      ]),
    );
  } else if (completed.length > 1) {
    add("completed", "good", "good", [
      say("completed-n", ["Nice: ", "Good progress: "]),
      count(completed.length, "project"),
      " wrapped up this week, including ",
      ...series(completed.map(project), 3),
      ".",
    ]);
  }

  const approvedList = [...approvedThisWeek.values()];
  if (approvedList.length === 1) {
    const a = approvedList[0];
    add("approved", "good", "good", [
      creative({ id: a.asset?.id ?? "", title: a.asset?.title ?? "A creative", project_id: a.project_id }),
      ` was approved ${timeAgo(a.created_at, now)}`,
      a.actor_id ? ` by ${firstName(a.actor_id)}.` : ".",
    ]);
  } else if (approvedList.length > 1) {
    add("approved", "good", "good", [cap(count(approvedList.length, "creative")), " got approved this week."]);
  }

  if (open.length > 0 && overdue.length === 0 && blocked.length === 0 && notes.every((n) => n.section !== "attention")) {
    add("clear", "good", "good", [say("clear", ["Nothing is overdue or blocked. ", "No fires today: nothing overdue, nothing blocked. "]), "That's a good place to be."]);
  }

  // --- Headline ------------------------------------------------------------------------
  let headline: Seg[];
  if (projects.length === 0) {
    headline = ["There aren't any projects here yet. Once work starts coming in, I'll keep track of it for you."];
  } else if (open.length === 0) {
    headline = [say("all-done", ["Every project is wrapped up. Nothing open, nothing overdue.", "Everything here is complete. A clean slate."])];
  } else {
    const lead: Seg[] = onTrack.length
      ? [cap(count(onTrack.length, "project")), ` ${be(onTrack.length)} on track`]
      : notStarted.length
        ? [`Nothing is in progress yet, with ${count(notStarted.length, "project")} queued up`]
        : ["Nothing is actively moving right now"];

    const issues: Seg[][] = [];
    if (overdue.length) {
      issues.push([
        strong(count(overdue.length, "project")),
        ` ${have(overdue.length)} slipped past ${overdue.length === 1 ? "its due date" : "their due dates"}`,
      ]);
    }
    if (blocked.length) issues.push([strong(count(blocked.length, "creative")), ` ${be(blocked.length)} blocked`]);
    if (atRisk.length) issues.push([`${num(atRisk.length)} due soon ${atRisk.length === 1 ? "hasn't" : "haven't"} started`]);

    const waiting: Seg[][] = [];
    if (awaiting.length) waiting.push([count(awaiting.length, "creative"), ` ${be(awaiting.length)} waiting for approval`]);
    if (requests.length) waiting.push([count(requests.length, "new request"), ` ${be(requests.length)} in the inbox`]);

    if (issues.length) {
      headline = [...lead, ", but ", ...join(issues), "."];
      if (waiting.length) headline.push(say("meanwhile", [" Meanwhile, ", " Also, "]), ...join(waiting), ".");
    } else if (waiting.length) {
      headline = [...lead, " and nothing is overdue. ", ...capSegs(join(waiting)), "."];
    } else {
      headline = [
        ...lead,
        say("calm", [" and nothing is overdue or waiting on you.", ", with nothing overdue or waiting on you. A calm one."]),
      ];
    }
  }

  // --- Where to start --------------------------------------------------------------------
  let focus: Seg[] | null = null;
  const start = say("focus-open", ["If you only get to one thing, ", "My suggestion: ", "Where I'd start: "]);
  const lower = (text: string) => (start.endsWith(": ") ? text : text.charAt(0).toLowerCase() + text.slice(1));
  if (overdue.length) {
    const owner = overdue[0].assignee_id;
    const whose = !owner ? ", and nobody owns it yet" : owner === me.id ? ", and it's yours" : `, and ${cap(firstName(owner))} has it`;
    focus = [start, lower("Check in on "), project(overdue[0]), `. It's the furthest behind${whose}.`];
  } else if (blocked.length) {
    focus = [start, lower("Unblock "), creative(blocked[0]), ". Everything after it is waiting."];
  } else if (atRisk.length) {
    focus = [start, lower("Get "), project(atRisk[0]), ` moving. It's due ${when(atRisk[0].due_date as string, now)}.`];
  } else if (awaiting.length) {
    focus = [start, lower(awaiting.length === 1 ? "Review " : "Clear the approvals queue, starting with "), creative(awaiting[0]), "."];
  } else if (requests.length) {
    focus = [start, lower("Sort the "), inbox(requests.length === 1 ? "new request" : `${count(requests.length, "new request")}`), "."];
  } else if (dueToday.length) {
    focus = [start, lower("Wrap up "), project(dueToday[0]), ". It's due today."];
  }

  // --- Metrics ------------------------------------------------------------------------------
  const stats: Stat[] = [
    { key: "on-track", label: "On track", value: onTrack.length, tone: "good", hint: `of ${active.length} active` },
    { key: "overdue", label: "Overdue", value: overdue.length, tone: "alert", hint: overdue.length ? "past their due date" : "nothing late" },
    { key: "approval", label: "Awaiting approval", value: awaiting.length, tone: "waiting", hint: awaiting.length === 1 ? "creative in review" : "creatives in review" },
    { key: "week", label: "Due this week", value: dueToday.length + dueWeek.length, tone: "ahead", hint: dueToday.length ? `${dueToday.length} today` : "next 7 days" },
    { key: "requests", label: "New requests", value: requests.length, tone: "request", hint: "in the inbox", href: "/requests" },
    { key: "done", label: "Done this week", value: completed.length, tone: "good", hint: `${approvedList.length} creative${approvedList.length === 1 ? "" : "s"} approved` },
  ];

  return {
    greeting: greet(me.full_name?.trim().split(/\s+/)[0], now, seed),
    headline,
    focus,
    stats,
    notes,
    overdue,
    upcoming,
  };
}
