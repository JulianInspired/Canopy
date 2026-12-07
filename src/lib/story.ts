// Activity, told the way a teammate would catch you up.
//
// The Activity page and a project's Activity tab used to list one row per
// event. Here the same events are folded into "moments": what happened in
// one project over a stretch of up to an hour, written as a few sentences
// in the order it happened ("Ana uploaded v3 of Bag, then left three pins
// on it. Sam approved it."). Like Fern (src/lib/fern.ts) it's plain code
// reading data Canopy already keeps: no AI service or API key.

import type { Seg } from "@/lib/fern";
import type { ActivityKind, Member, Profile, ProjectPriority } from "@/lib/types";
import { displayName, parseDay, PRIORITY_META } from "@/lib/utils";

// ---------------------------------------------------------------------------
// What goes in, what comes out
// ---------------------------------------------------------------------------
export type StoryKind = ActivityKind | "project_created" | "request_filed" | "request_accepted" | "request_declined";

type Person = { full_name: string | null; avatar_url: string | null };

/** One thing that happened, from any of the feed's sources. */
export interface StoryEvent {
  key: string;
  at: number;
  kind: StoryKind;
  actorId: string | null;
  /** Who it was, for people the member list doesn't have (left, or a request from outside). */
  actor?: Person | null;
  project: { id: string; name: string } | null;
  asset: { id: string; title: string } | null;
  meta: Record<string, unknown>;
}

export interface Quote {
  key: string;
  actorId: string | null;
  person: Person | null;
  text: string;
  /** "Pin 2", "Approval note"… */
  label: string;
  href?: string;
  tone?: "approved" | "changes";
}

/** The mark on a moment, when it carries news of a kind: green, orange, red or the request colour. */
export type MomentTone = "approved" | "changes" | "done" | "blocked" | "request" | null;

export interface Moment {
  /** Its oldest event's key: stays put as newer events join it. */
  id: string;
  /** Changes when anything joins it. */
  fingerprint: string;
  start: number;
  end: number;
  /** Everyone in it, first to act first. */
  people: Array<{ id: string | null; person: Person | null }>;
  /** What happened, without when (see `timeLead`). */
  text: Seg[];
  /** The first thing that happened, short: for the recap. */
  gist: Seg[];
  quotes: Quote[];
  /** Comments and notes left that aren't quoted. */
  moreQuotes: number;
  /** Where "and N more" goes. */
  moreHref?: string;
  tone: MomentTone;
  /** Only you did anything in it. */
  mine: boolean;
}

export interface StoryOptions {
  me: Profile;
  members: Member[];
  /** "project": every event is from one project (its Activity tab), so it's never named. */
  scope: "workspace" | "project";
}

// ---------------------------------------------------------------------------
// Wording helpers
// ---------------------------------------------------------------------------
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Events in one project closer together than this are one moment… */
const GAP = 45 * MIN;
/** …as long as it doesn't run longer than this (a whole day of steady work would be one paragraph). */
const SPAN = 2 * HOUR;
const QUOTES = 3;

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const num = (n: number) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
const count = (n: number, noun: string, plural = `${noun}s`) => `${num(n)} ${n === 1 ? noun : plural}`;
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${num(n)} times`);
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One of a few wordings, fixed for a given key so the feed doesn't reshuffle on refresh. */
const pick = <T>(key: string, options: T[]): T => options[hash(key) % options.length];

/** "A", "A and B", "A, B and C". */
function join(items: Array<Seg | Seg[]>, last = " and "): Seg[] {
  const out: Seg[] = [];
  items.forEach((item, i) => {
    if (i > 0) out.push(i === items.length - 1 ? last : ", ");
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

const strong = (text: string): Seg => ({ kind: "strong", text });
const projectSeg = (p: { id: string; name: string }): Seg => ({ kind: "project", id: p.id, text: p.name });
const link = (href: string, text: string): Seg => ({ kind: "link", href, text });
const canvasHref = (projectId: string, assetId: string, pin?: string) => `/projects/${projectId}/creatives/${assetId}${pin ? `?pin=${pin}` : ""}`;

const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const pinOf = (e: StoryEvent): number | null => (typeof e.meta.pin_number === "number" ? e.meta.pin_number : null);

function dayText(day: string): string {
  const date = parseDay(day);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function startOfDay(time: number): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Text in a sentence: the first letter capitalised. */
function capSegs(segs: Seg[]): Seg[] {
  const [first, ...rest] = segs;
  if (typeof first === "string") return [cap(first), ...rest];
  if (first?.kind === "person") return [{ ...first, text: cap(first.text) }, ...rest];
  return segs;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------
/** First names, with a last initial when two people share one. */
function namer(opts: StoryOptions) {
  const firsts = new Map<string, number>();
  for (const m of opts.members) {
    const first = displayName(m.profile).split(" ")[0].toLowerCase();
    firsts.set(first, (firsts.get(first) ?? 0) + 1);
  }
  const profiles = new Map(opts.members.map((m) => [m.user_id, m.profile as Person]));
  const nameOf = (id: string | null, fallback?: Person | null): string => {
    if (id && id === opts.me.id) return "you";
    const person = (id && profiles.get(id)) || fallback;
    const parts = displayName(person).split(/\s+/);
    if (parts.length > 1 && (firsts.get(parts[0].toLowerCase()) ?? 0) > 1) return `${parts[0]} ${parts[parts.length - 1][0]}.`;
    return parts[0];
  };
  const personOf = (id: string | null, fallback?: Person | null): Person | null => (id && profiles.get(id)) || fallback || null;
  return { nameOf, personOf };
}

// ---------------------------------------------------------------------------
// Moments
// ---------------------------------------------------------------------------
/** Which events can share a moment: the same project, or the request inbox. */
function threadOf(e: StoryEvent): string {
  if (e.kind === "request_filed" || e.kind === "request_accepted" || e.kind === "request_declined") return "requests";
  return e.project?.id ?? "none";
}

/** Fold events (any order) into moments, newest first. */
export function composeMoments(events: StoryEvent[], opts: StoryOptions): Moment[] {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const open = new Map<string, StoryEvent[]>();
  const runs: StoryEvent[][] = [];
  for (const e of sorted) {
    const thread = threadOf(e);
    const run = open.get(thread);
    const last = run?.[run.length - 1];
    if (run && last && e.at - last.at <= GAP && e.at - run[0].at <= SPAN && startOfDay(e.at) === startOfDay(last.at)) {
      run.push(e);
    } else {
      const fresh = [e];
      open.set(thread, fresh);
      runs.push(fresh);
    }
  }

  // Each project is its own thread, so one person working through several
  // (putting four on hold, an import of new projects) would read as a list
  // again. Back-to-back project changes by one person read as one moment.
  const merged: StoryEvent[][] = [];
  const projectOnly = (r: StoryEvent[]) => r.every((e) => !e.asset && e.kind.startsWith("project_") && e.actorId === r[0].actorId);
  for (const run of runs.sort((a, b) => a[0].at - b[0].at)) {
    const prev = merged[merged.length - 1];
    const prevEnd = prev ? Math.max(...prev.map((e) => e.at)) : 0;
    if (
      prev &&
      projectOnly(run) &&
      projectOnly(prev) &&
      prev[0].actorId === run[0].actorId &&
      run[0].at - prevEnd <= 15 * MIN &&
      startOfDay(run[0].at) === startOfDay(prevEnd)
    ) {
      prev.push(...run);
      prev.sort((a, b) => a.at - b.at);
    } else {
      merged.push(run);
    }
  }

  const names = namer(opts);
  return merged
    .map((run) => tell(run, opts, names))
    .filter((m): m is Moment => m !== null)
    .sort((a, b) => b.end - a.end);
}

// ---------------------------------------------------------------------------
// Telling one moment
// ---------------------------------------------------------------------------
interface Context {
  /** The canvas named last, so the next mention can be "it". */
  last: string | null;
  /** The project has been named in this moment. */
  named: boolean;
}

type Clause = Seg[];

/** How a moment refers to canvases and the project, given what it has named so far. */
function refsFor(ctx: Context, opts: StoryOptions, names: ReturnType<typeof namer>, filed: Set<string>): Refs {
  /** A canvas: null when it was just named (say "it"), else its name (and the project's, the first time). */
  const canvasRef = (e: StoryEvent, pin?: string): Seg[] | null => {
    if (!e.asset) return ["a deleted canvas"];
    if (ctx.last === e.asset.id) return null;
    ctx.last = e.asset.id;
    const seg: Seg = e.project
      ? { kind: "creative", projectId: e.project.id, id: e.asset.id, text: e.asset.title }
      : e.asset.title;
    const named: Seg = pin && e.project ? link(canvasHref(e.project.id, e.asset.id, pin), e.asset.title) : seg;
    if (!ctx.named && e.project) {
      ctx.named = true;
      return [named, " in ", projectSeg(e.project)];
    }
    return [named];
  };
  return {
    it: (e, pin) => canvasRef(e, pin) ?? ["it"],
    on: (e, pin) => {
      const ref = canvasRef(e, pin);
      return ref ? [" on ", ...ref] : [];
    },
    /** The project as the thing changed: by name the first time, then "the project". */
    projectRef: (e) => {
      ctx.last = null;
      if (ctx.named || !e.project) return ["the project"];
      ctx.named = true;
      return [projectSeg(e.project)];
    },
    deadlineRef: (e) => {
      ctx.last = null;
      if (ctx.named || !e.project) return ["the deadline"];
      ctx.named = true;
      return [projectSeg(e.project), "'s deadline"];
    },
    named: (project) => {
      ctx.last = null;
      ctx.named = true;
      return projectSeg(project);
    },
    pinLink: (e, n) => {
      const comment = str(e.meta.comment_id);
      const text = n ? `pin ${n}` : "a pin";
      return e.project && e.asset && comment ? link(canvasHref(e.project.id, e.asset.id, comment), text) : text;
    },
    filed,
    opts,
    names,
  };
}

const flat = (segs: Seg[]) => segs.map((s) => (typeof s === "string" ? s : s.text)).join("");
const actorKey = (e: StoryEvent) => e.actorId ?? `?${e.actor?.full_name ?? ""}`;

/** One moment as sentences; null when it all cancelled out (moved to review and straight back, say). */
function tell(run: StoryEvent[], opts: StoryOptions, names: ReturnType<typeof namer>): Moment | null {
  const first = run[0];
  const id = first.key;
  const fresh = (): Context => ({ last: null, named: opts.scope === "project" });
  // Requests sent in during this moment, so accepting one can say "accepted it".
  const filed = new Set(run.flatMap((e) => (e.kind === "request_filed" ? [str(e.meta.title) ?? ""] : [])));
  const refs = refsFor(fresh(), opts, names, filed);
  const person = (e: StoryEvent): Seg => ({ kind: "person", id: e.actorId ?? "", text: names.nameOf(e.actorId, e.actor) });

  // Who did what, in the order they first did something.
  const turns = new Map<string, StoryEvent[]>();
  for (const e of run) {
    turns.set(actorKey(e), [...(turns.get(actorKey(e)) ?? []), e]);
  }

  const sentences: Seg[][] = [];
  const turnList = [...turns.values()];
  const shownTurns = turnList.length > 4 ? turnList.slice(0, 3) : turnList;
  shownTurns.forEach((events, index) => {
    const who = person(events[0]);
    const clauses = clausesFor(events, refs);
    if (!clauses.length) return;
    const shown = clauses.length > 5 ? clauses.slice(0, 4) : clauses;
    const rest = clauses.length - shown.length;
    // Lists ("put three projects on hold: A, B and C") get a sentence each when
    // there's a lot to say; strung together with commas they'd blur.
    const isList = (c: Clause) => flat(c).includes(": ");
    const lists = shown.filter(isList).length;
    const split = lists >= 2 || (lists >= 1 && shown.length >= 3);
    const chunks: Clause[][] = [];
    for (const c of shown) {
      const last = chunks[chunks.length - 1];
      if (split && last && (isList(c) || last.some(isList))) chunks.push([c]);
      else if (last) last.push(c);
      else chunks.push([c]);
    }
    chunks.forEach((chunk, part) => {
      // "added Hero and Bag and kicked off…" is hard to read: a list inside makes it "…, then …".
      const listy = chunk.slice(0, -1).some((c) => / and |: /.test(flat(c)));
      const body = join(chunk, listy ? ", then " : pick(`${id}:${index}:${part}:join`, [" and ", ", then "]));
      if (rest && part === chunks.length - 1) body.push(", plus ", count(rest, "other change"));
      // The first sentence follows "Just now, …", so it stays lower case; later ones start a sentence.
      // Someone following up on the same canvas: "Sam then approved it." The same person again: "You also…".
      const then =
        part > 0
          ? pick(`${id}:${index}:${part}:also`, ["also ", "then "])
          : index > 0 && sameCanvas(events, run)
            ? pick(`${id}:${index}:then`, ["", "then "])
            : "";
      sentences.push([...(index === 0 && part === 0 ? [who] : capSegs([who])), " ", then, ...body, "."]);
    });
  });

  // The latest thing, told on its own (names in full, no "it"), for the recap's "Most recently, …".
  const lastEvent = run[run.length - 1];
  const lastClauses = clausesFor(
    run.filter((e) => actorKey(e) === actorKey(lastEvent)),
    refsFor(fresh(), opts, names, filed),
  ).slice(0, 2);
  const gist: Seg[] = lastClauses.length ? [person(lastEvent), " ", ...join(lastClauses, ", then ")] : [];
  if (turnList.length > shownTurns.length) {
    const others = turnList.slice(shownTurns.length).map((events) => names.nameOf(events[0].actorId, events[0].actor));
    sentences.push([...capSegs([...series(others)]), " also pitched in."]);
  }

  const text: Seg[] = [];
  sentences.forEach((s, i) => text.push(...(i > 0 ? [" "] : []), ...s));

  // Several people commenting back and forth on one canvas reads as a conversation, not a list of replies.
  const talk = run.every((e) => (e.kind === "comment_added" || e.kind === "reply_added") && e.asset && e.asset.id === first.asset?.id);
  if (talk && turnList.length >= 2 && run.length >= 3) {
    const who = turnList.map((events) => person(events[0]));
    const crowd: Seg[] = who.length > 3 ? [...join([who[0], who[1], `${num(who.length - 2)} others`])] : join(who);
    const pins = new Set(run.map(pinOf));
    const talkRefs = refsFor(fresh(), opts, names, filed);
    const canvas = talkRefs.it(first);
    const where: Seg[] = pins.size === 1 ? [" on ", talkRefs.pinLink(run[run.length - 1], pinOf(first))] : [` across ${count(pins.size, "pin")}`];
    text.splice(0, text.length, ...crowd, pick(`${id}:talk`, [" went back and forth on ", " talked through "]), ...canvas, ": ", count(run.length, "comment"), ...where, ".");
  }
  if (!text.length) return null;

  // What people wrote: pins, replies and review notes, newest last.
  const written = run.filter((e) => {
    if (e.kind === "comment_added" || e.kind === "reply_added") return Boolean(str(e.meta.excerpt));
    if (e.kind === "approved" || e.kind === "changes_requested") return Boolean(str(e.meta.note));
    return false;
  });
  const quoted = written.slice(-QUOTES);
  const quotes: Quote[] = quoted.map((e) => {
    const review = e.kind === "approved" || e.kind === "changes_requested";
    const comment = str(e.meta.comment_id);
    const pin = pinOf(e);
    return {
      key: e.key,
      actorId: e.actorId,
      person: names.personOf(e.actorId, e.actor),
      text: (review ? str(e.meta.note) : str(e.meta.excerpt)) ?? "",
      label: review ? (e.kind === "approved" ? "Approval note" : "Changes asked for") : pin ? `Pin ${pin}${e.kind === "reply_added" ? " · reply" : ""}` : "Comment",
      href: e.project && e.asset ? canvasHref(e.project.id, e.asset.id, review ? undefined : (comment ?? undefined)) : undefined,
      tone: review ? (e.kind === "approved" ? "approved" : "changes") : undefined,
    };
  });
  // "and 2 more on the canvas" only when they're all on one canvas.
  const firstWritten = written[0];
  const oneCanvas = firstWritten?.asset && written.every((e) => e.asset?.id === firstWritten.asset?.id);
  const moreHref = oneCanvas && firstWritten.project && firstWritten.asset ? canvasHref(firstWritten.project.id, firstWritten.asset.id) : undefined;

  const has = (kind: StoryKind, test: (e: StoryEvent) => boolean = () => true) => run.some((e) => e.kind === kind && test(e));
  const tone: MomentTone = has("status_changed", (e) => e.meta.to === "blocked")
    ? "blocked"
    : has("changes_requested")
      ? "changes"
      : has("approved")
        ? "approved"
        : has("project_status_changed", (e) => e.meta.to === "done")
          ? "done"
          : has("request_filed")
            ? "request"
            : null;

  const seen = new Set<string>();
  const people: Moment["people"] = [];
  for (const e of run) {
    const key = e.actorId ?? `?${e.actor?.full_name ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({ id: e.actorId, person: names.personOf(e.actorId, e.actor) });
  }

  return {
    id,
    fingerprint: run.map((e) => e.key).join(","),
    start: first.at,
    end: run[run.length - 1].at,
    people,
    text,
    gist,
    quotes,
    moreQuotes: written.length - quoted.length,
    moreHref,
    tone,
    mine: run.every((e) => e.actorId === opts.me.id),
  };
}

/** True when a later person's events are on the canvas the moment is mostly about (so "then" reads right). */
function sameCanvas(events: StoryEvent[], run: StoryEvent[]): boolean {
  const asset = run[0].asset?.id;
  return Boolean(asset) && events.every((e) => e.asset?.id === asset);
}

interface Refs {
  /** The canvas by name, or "it" when it was just named. */
  it: (e: StoryEvent, pin?: string) => Seg[];
  on: (e: StoryEvent, pin?: string) => Seg[];
  projectRef: (e: StoryEvent) => Seg[];
  deadlineRef: (e: StoryEvent) => Seg[];
  pinLink: (e: StoryEvent, n: number | null) => Seg;
  /** The project by name, noting it's been named (a new project, before its first canvases). */
  named: (project: { id: string; name: string }) => Seg;
  /** Titles of requests sent in during the moment. */
  filed: Set<string>;
  opts: StoryOptions;
  names: ReturnType<typeof namer>;
}

/** One person's events in a moment as clauses ("left three pins on Bag"), in the order they happened. */
function clausesFor(events: StoryEvent[], refs: Refs): Clause[] {
  // Bucket by what and where, keeping the order of each bucket's first event.
  const buckets = new Map<string, StoryEvent[]>();
  for (const e of events) {
    const where = e.asset?.id ?? e.project?.id ?? "";
    // New canvases, projects and requests read best as one list; the rest go canvas by canvas.
    const listed = ["creative_added", "project_created", "request_filed", "request_accepted", "request_declined"].includes(e.kind);
    const key = listed ? e.kind : `${e.kind}:${where}`;
    buckets.set(key, [...(buckets.get(key) ?? []), e]);
  }

  const { it, on, projectRef, deadlineRef, pinLink, named, filed, opts, names } = refs;
  const clauses: Clause[] = [];
  // Changes to more than one project's own fields in this turn: say each kind of change once.
  const multi = new Set(events.flatMap((e) => (!e.asset && e.kind.startsWith("project_") && e.kind !== "project_created" && e.project ? [e.project.id] : []))).size > 1;
  const grouped = new Map<string, { at: number; say: ProjectChange["say"]; projects: StoryEvent[] }>();
  for (const [key, list] of buckets) {
    const e = list[0];
    const lastOne = list[list.length - 1];
    const n = list.length;
    const kind = key.split(":")[0] as StoryKind;
    switch (kind) {
      case "creative_added": {
        if (n === 1) {
          clauses.push(["added ", ...it(e)]);
        } else {
          const intro = projectRef(e);
          const toProject = intro[0] === "the project" ? [] : [" to ", ...intro];
          clauses.push([
            "added ",
            count(n, "canvas", "canvases"),
            ...toProject,
            ": ",
            ...series(list.map((x): Seg => (x.asset && x.project ? { kind: "creative", projectId: x.project.id, id: x.asset.id, text: x.asset.title } : "a deleted canvas"))),
          ]);
        }
        break;
      }
      case "version_added": {
        const versions = list.map((x) => Number(x.meta.version_number)).filter(Number.isFinite).sort((a, b) => a - b);
        if (versions.length <= 1) clauses.push([`uploaded v${versions[0] ?? "?"} of `, ...it(e)]);
        else if (versions.length === 2) clauses.push([`uploaded v${versions[0]} and v${versions[1]} of `, ...it(e)]);
        else clauses.push([`uploaded ${num(versions.length)} new versions of `, ...it(e), ` (up to v${versions[versions.length - 1]})`]);
        break;
      }
      case "comment_added": {
        if (n === 1) {
          const comment = str(e.meta.comment_id) ?? undefined;
          clauses.push([pick(`${e.key}:pin`, ["dropped a pin on ", "left feedback on "]), ...it(e, comment)]);
        } else {
          clauses.push(["left ", count(n, "pin"), ...on(e)]);
        }
        break;
      }
      case "reply_added": {
        const pins = [...new Map(list.map((x) => [pinOf(x), x])).entries()];
        if (pins.length === 1) {
          clauses.push([n === 1 ? "replied to " : `replied ${times(n)} to `, pinLink(e, pinOf(e)), ...on(e)]);
        } else {
          clauses.push(["replied to pins ", ...join(pins.map(([pin, x]) => pinLink(x, pin))), ...on(e)]);
        }
        break;
      }
      case "comment_resolved":
      case "comment_reopened": {
        const verb = kind === "comment_resolved" ? "resolved " : "reopened ";
        clauses.push(n === 1 ? [verb, pinLink(e, pinOf(e)), ...on(e)] : [verb, count(n, "pin"), ...on(e)]);
        break;
      }
      case "status_changed": {
        const to = str(lastOne.meta.to);
        if (!to || to === str(e.meta.from)) break;
        if (to === "in_review") clauses.push(["sent ", ...it(e), " for review"]);
        else if (to === "draft") clauses.push(["moved ", ...it(e), " back to draft"]);
        else if (to === "changes_requested") clauses.push(["marked ", ...it(e), " as needing changes"]);
        else if (to === "blocked") clauses.push(["marked ", ...it(e), " as ", strong("blocked")]);
        else if (to === "approved") clauses.push(["marked ", ...it(e), " approved"]);
        break;
      }
      case "approved": {
        const v = Number(lastOne.meta.version_number);
        const ref = it(lastOne);
        clauses.push(["approved ", ...(Number.isFinite(v) && v > 0 && ref[0] !== "it" ? [`v${v} of `] : []), ...ref]);
        break;
      }
      case "changes_requested":
        clauses.push([pick(`${e.key}:changes`, ["asked for changes on ", "requested changes on "]), ...it(lastOne)]);
        break;
      case "project_status_changed":
      case "project_assigned":
      case "project_due_changed":
      case "project_priority_changed": {
        const change = projectChange(e, lastOne, opts, names);
        if (!change) break;
        if (!multi) {
          clauses.push(change.say({ project: () => projectRef(e), deadline: () => deadlineRef(e) }));
          break;
        }
        // Several projects: the same change to each is said once, with the list.
        const group = grouped.get(change.sig);
        if (group) group.projects.push(e);
        else {
          grouped.set(change.sig, { at: clauses.length, say: change.say, projects: [e] });
          clauses.push([]);
        }
        break;
      }
      case "project_created": {
        const projects = list.flatMap((x) => (x.project ? [x.project] : []));
        const orMore = list.some((x) => x.meta.more === true) ? " or more" : "";
        if (projects.length === 1 && !orMore) clauses.push([pick(`${e.key}:new`, ["set up a new project, ", "started a new project, "]), named(projects[0])]);
        else clauses.push(["set up ", `${num(projects.length)}${orMore} new projects`, ": ", ...series(projects.map(projectSeg))]);
        break;
      }
      case "request_filed": {
        const titles = list.map((x) => link("/requests", `“${str(x.meta.title) ?? "Untitled"}”`));
        clauses.push(n === 1 ? ["sent in a request: ", titles[0]] : ["sent in ", count(n, "request"), ": ", ...series(titles)]);
        break;
      }
      case "request_accepted": {
        if (n === 1 && filed.has(str(e.meta.title) ?? "")) {
          clauses.push(e.project ? ["accepted it, and it's ", link(`/projects/${e.project.id}`, "a project now")] : ["accepted it"]);
          break;
        }
        const titles = list.map((x) => (x.project ? link(`/projects/${x.project.id}`, `“${str(x.meta.title) ?? "Untitled"}”`) : link("/requests", `“${str(x.meta.title) ?? "Untitled"}”`)));
        clauses.push(
          n === 1
            ? ["accepted the request ", titles[0], e.project ? ", so it's a project now" : ""]
            : ["accepted ", count(n, "request"), ", ", ...series(titles), ", and turned them into projects"],
        );
        break;
      }
      case "request_declined": {
        if (n === 1 && filed.has(str(e.meta.title) ?? "")) {
          clauses.push(["declined it"]);
          break;
        }
        const titles = list.map((x) => link("/requests", `“${str(x.meta.title) ?? "Untitled"}”`));
        clauses.push(n === 1 ? ["declined the request ", titles[0]] : ["declined ", count(n, "request"), ": ", ...series(titles)]);
        break;
      }
      default:
        clauses.push(["updated ", ...it(e)]);
    }
  }
  for (const group of grouped.values()) {
    const projects = group.projects.flatMap((x) => (x.project ? [projectSeg(x.project)] : []));
    clauses[group.at] =
      projects.length === 1
        ? group.say({ project: () => projects, deadline: () => [projects[0], "'s deadline"] })
        : [
            ...group.say({ project: () => [count(projects.length, "project")], deadline: () => ["the deadlines on ", count(projects.length, "project")] }),
            ": ",
            ...series(projects, 4),
          ];
  }
  return clauses;
}

interface ProjectChange {
  /** The same for the same change to different projects ("status:on_hold"). */
  sig: string;
  /** The clause, given how to name the project (or projects) and its deadline. */
  say: (ref: { project: () => Seg[]; deadline: () => Seg[] }) => Clause;
}

/** A change to a project's own fields (status, assignee, due date, priority), from its first event to its last; null if it ended where it began. */
function projectChange(e: StoryEvent, lastOne: StoryEvent, opts: StoryOptions, names: ReturnType<typeof namer>): ProjectChange | null {
  const from = str(e.meta.from);
  const to = str(lastOne.meta.to);
  if (to === from) return null;
  switch (e.kind) {
    case "project_status_changed": {
      if (!to) return null;
      // "Kicked off" (from not started) and "back into progress" are different changes; the rest read the same from anywhere.
      const sig = `status:${to}${to === "in_progress" ? `:${from === "not_started"}` : ""}`;
      const say = (words: (p: Seg[]) => Clause) => ({ sig, say: (r: { project: () => Seg[] }) => words(r.project()) });
      if (to === "done") return say((p) => ["marked ", ...p, " ", strong("complete")]);
      if (to === "in_progress") return say((p) => (from === "not_started" ? ["kicked off ", ...p] : ["moved ", ...p, " back into progress"]));
      if (to === "in_review") return say((p) => ["moved ", ...p, " into review"]);
      if (to === "on_hold") return say((p) => ["put ", ...p, " on hold"]);
      return say((p) => ["moved ", ...p, " back to not started"]);
    }
    case "project_assigned": {
      const sig = `assign:${to}:${to === e.actorId}`;
      if (!to) return { sig, say: (r) => ["unassigned ", ...r.project()] };
      if (to === e.actorId) return { sig, say: (r) => ["took on ", ...r.project()] };
      const toName = str(lastOne.meta.to_name);
      const name = to === opts.me.id ? "you" : names.nameOf(to, toName ? { full_name: toName, avatar_url: null } : null);
      return { sig, say: (r) => ["handed ", ...r.project(), " to ", { kind: "person", id: to, text: name }] };
    }
    case "project_due_changed": {
      if (!to) return { sig: "due:cleared", say: (r) => ["cleared the due date on ", ...r.project()] };
      if (!from) return { sig: `due:set:${to}`, say: (r) => ["set ", ...r.project(), " due ", strong(dayText(to))] };
      if (to > from) return { sig: `due:later:${to}`, say: (r) => ["pushed ", ...r.deadline(), " back to ", strong(dayText(to))] };
      return { sig: `due:sooner:${to}`, say: (r) => ["moved ", ...r.deadline(), " up to ", strong(dayText(to))] };
    }
    case "project_priority_changed": {
      const toMeta = to ? PRIORITY_META[to as ProjectPriority] : null;
      const fromMeta = from ? PRIORITY_META[from as ProjectPriority] : null;
      if (!toMeta) return { sig: "priority:cleared", say: (r) => ["cleared the priority on ", ...r.project()] };
      const level = strong(toMeta.label.toLowerCase());
      if (to === "urgent") return { sig: "priority:urgent", say: (r) => ["marked ", ...r.project(), " ", strong("urgent")] };
      if (!fromMeta) return { sig: `priority:set:${to}`, say: (r) => ["set ", ...r.project(), " to ", level, " priority"] };
      if (toMeta.rank > fromMeta.rank) return { sig: `priority:up:${to}`, say: (r) => ["raised ", ...r.project(), " to ", level, " priority"] };
      return { sig: `priority:down:${to}`, say: (r) => ["lowered ", ...r.project(), " to ", level, " priority"] };
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// When
// ---------------------------------------------------------------------------
function partOfDay(time: number): "early" | "morning" | "midday" | "afternoon" | "evening" | "night" {
  const h = new Date(time).getHours();
  if (h < 6) return "night";
  if (h < 9) return "early";
  if (h < 12) return "morning";
  if (h < 14) return "midday";
  if (h < 18) return "afternoon";
  return "evening";
}

const TODAY_PART = { early: "Early this morning", morning: "This morning", midday: "Around midday", afternoon: "This afternoon", evening: "This evening", night: "Overnight" };
const PAST_PART = { early: "Early in the morning", morning: "In the morning", midday: "Around midday", afternoon: "In the afternoon", evening: "In the evening", night: "Late at night" };

export const clock = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * How a moment opens: "Just now", "About 20 minutes ago", "This morning",
 * "Earlier". `newer` is the moment shown just above it in the same day, and
 * `previous` how that one opened, so two in a row don't open the same way.
 */
export function timeLead(moment: Moment, newer: Moment | undefined, now: number, previous?: string): string {
  const age = now - moment.end;
  if (age < 2 * MIN) return "Just now";
  if (age < 12 * MIN) return "A few minutes ago";
  if (age < 50 * MIN) return `About ${Math.round(age / MIN / 5) * 5} minutes ago`;
  if (age < 90 * MIN) return "About an hour ago";
  const part = partOfDay(moment.end);
  const samePart = newer && startOfDay(newer.end) === startOfDay(moment.end) && partOfDay(newer.end) === part;
  if (samePart) {
    const options = ["Earlier", "Before that", `At ${clock(moment.end)}`];
    const first = hash(`${moment.id}:earlier`) % options.length;
    return options[first] === previous ? options[(first + 1) % options.length] : options[first];
  }
  if (startOfDay(moment.end) === startOfDay(now)) return age < 3.5 * HOUR ? `About ${num(Math.round(age / HOUR))} hours ago` : TODAY_PART[part];
  return PAST_PART[part];
}

/** For the recap, which has no day heading above it: "About an hour ago", "This morning", "Yesterday evening". */
function recapWhen(time: number, now: number): string {
  const age = now - time;
  if (age < 2 * MIN) return "Just now";
  if (age < 50 * MIN) return age < 12 * MIN ? "A few minutes ago" : `About ${Math.round(age / MIN / 5) * 5} minutes ago`;
  if (age < 90 * MIN) return "About an hour ago";
  const part = partOfDay(time);
  if (startOfDay(time) === startOfDay(now)) return age < 3.5 * HOUR ? `About ${num(Math.round(age / HOUR))} hours ago` : TODAY_PART[part];
  return { early: "Early yesterday", morning: "Yesterday morning", midday: "Yesterday around midday", afternoon: "Yesterday afternoon", evening: "Yesterday evening", night: "Late last night" }[part];
}

/** "Today", "Yesterday", "Thursday, Dec 4". */
export function dayLabel(time: number, now: number): string {
  const diff = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

// ---------------------------------------------------------------------------
// The recap at the top
// ---------------------------------------------------------------------------
export interface RecapInput extends StoryOptions {
  events: StoryEvent[];
  moments: Moment[];
  now: number;
  /** The project tab: how many canvases are approved, of how many. */
  canvases?: { approved: number; total: number };
  /** A filter is on, so this is only part of the picture. */
  filtered?: boolean;
}

/** A few sentences on the last day or so, the way you'd sum it up to someone walking in. */
export function composeRecap(input: RecapInput): Seg[] {
  const { events, moments, now, scope, canvases, filtered } = input;
  const names = namer(input);
  const progress: Seg[] =
    canvases && canvases.total > 0
      ? canvases.approved === canvases.total
        ? [` ${canvases.total === 1 ? "Its one canvas is" : `All ${num(canvases.total)} canvases are`} approved.`]
        : canvases.approved > 0
          ? [` ${cap(num(canvases.approved))} of ${count(canvases.total, "canvas", "canvases")} ${canvases.approved === 1 ? "is" : "are"} approved so far.`]
          : [canvases.total === 1 ? " Its canvas isn't approved yet." : ` None of its ${num(canvases.total)} canvases are approved yet.`]
      : [];

  if (!moments.length) {
    if (filtered) return ["Nothing matches that filter yet."];
    return scope === "project"
      ? ["Nothing has happened here yet. Once people start uploading, pinning and reviewing, I'll walk you through it."]
      : ["Nothing has happened here yet. As people upload, pin, review and update projects, I'll tell you about it here."];
  }

  const latest = moments[0];
  const recent = events.filter((e) => now - e.at < DAY);
  if (!recent.length) {
    // Within the week the weekday is enough ("since Thursday").
    const label = dayLabel(latest.end, now);
    const since = label === "Yesterday" ? "yesterday" : now - latest.end < 6 * DAY ? label.replace(/,.*$/, "") : label;
    const last: Seg[] = latest.gist.length ? [" The last thing that happened: ", ...capSegs(latest.gist), "."] : [];
    return [`It's been quiet since ${since}.`, ...last, ...progress];
  }

  // Just one person's work in the last day: say it plainly.
  const recentMoments = moments.filter((m) => now - m.end < DAY);
  if (recentMoments.length === 1 && latest.people.length === 1) {
    const quiet = now - latest.end > HOUR ? " It's been quiet otherwise." : "";
    return [recapWhen(latest.end, now), ", ", ...latest.text, quiet, ...progress];
  }

  // Who's been at it, where, and what came of it.
  const actorIds = [...new Set(recent.map((e) => e.actorId ?? `?${e.actor?.full_name ?? ""}`))];
  const who = actorIds.map((id) => {
    const e = recent.find((x) => (x.actorId ?? `?${x.actor?.full_name ?? ""}`) === id) as StoryEvent;
    return names.nameOf(e.actorId, e.actor);
  });
  const others = who.filter((n) => n !== "you");
  const named = others.length > 3 ? [...others.slice(0, 2), `${num(others.length - 2)} others`] : others;
  const crowd = [...named, ...(who.includes("you") ? ["you"] : [])];
  const people: Seg[] = join(crowd);
  const verb = crowd.length === 1 ? (crowd[0] === "you" ? "'ve" : " has") : " have";
  const today = recent.every((e) => startOfDay(e.at) === startOfDay(now));

  const projects = [...new Map(recent.flatMap((e) => (e.project && threadOf(e) !== "requests" ? [[e.project.id, e.project] as const] : []))).values()];
  const where: Seg[] =
    scope === "project" || !projects.length
      ? []
      : projects.length <= 2
        ? [" in ", ...join(projects.map(projectSeg))]
        : [" across ", count(projects.length, "project")];

  const tally = (kinds: StoryKind[]) => recent.filter((e) => kinds.includes(e.kind)).length;
  const comments = tally(["comment_added", "reply_added"]);
  const canvasesAdded = tally(["creative_added"]);
  const versions = tally(["version_added"]);
  const approvals = tally(["approved"]);
  const changes = tally(["changes_requested"]);
  const created = tally(["project_created"]);
  const requests = tally(["request_filed"]);
  const updates = tally(["project_status_changed", "project_assigned", "project_due_changed", "project_priority_changed"]);
  const done = new Set(recent.filter((e) => e.kind === "project_status_changed" && e.meta.to === "done").map((e) => e.project?.id)).size;
  const counts: string[] = [];
  if (comments) counts.push(count(comments, "comment"));
  if (canvasesAdded) counts.push(count(canvasesAdded, "new canvas", "new canvases"));
  if (versions) counts.push(count(versions, "new version"));
  if (approvals) counts.push(count(approvals, "approval"));
  if (changes) counts.push(count(changes, "change request"));
  if (created) counts.push(count(created, "new project"));
  if (requests) counts.push(count(requests, "new request"));
  if (done) counts.push(`${num(done)} ${done === 1 ? "project" : "projects"} wrapped up`);
  else if (updates) counts.push(count(updates, "project update"));

  const live = now - latest.end < 15 * MIN;
  const opener = live
    ? pick(`${latest.id}:live`, ["Things are moving right now. ", "It's lively in here right now. "])
    : recent.length >= 12
      ? `It's been a busy ${today ? "day" : "stretch"}. `
      : "";

  const body: Seg[] = [
    ...capSegs(people),
    `${verb} been `,
    pick(`${latest.id}:busy`, ["busy", "working", "at it"]),
    ...where,
    today ? " today" : " over the last day",
    counts.length ? ": " : ".",
    ...(counts.length ? [...join(counts), "."] : []),
  ];

  // Then the newest thing, told in full, so the recap ends on something concrete.
  const newest: Seg[] = [" Most recently, ", ...(latest.gist.length ? latest.gist : []), latest.gist.length ? "." : ""];
  return [opener, ...body, ...(latest.gist.length ? newest : []), ...progress];
}
