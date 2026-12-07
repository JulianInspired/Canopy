"use client";

import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Eye,
  Hand,
  Hourglass,
  Inbox,
  Info,
  PartyPopper,
  RefreshCw,
  RotateCw,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { FernAvatar, FernMark } from "@/components/fern/fern-mark";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { Avatar } from "@/components/ui/avatar";
import { IconButton } from "@/components/ui/button";
import { loadFernData, type FernData } from "@/lib/data";
import { composeBrief, plainText, SECTION_LABEL, SECTIONS, type Brief, type Note, type Seg, type Stat, type StatTone, type Tone } from "@/lib/fern";
import { useNow } from "@/lib/hooks";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { Member, Project } from "@/lib/types";
import { cn, daysUntil, displayName, parseDay, PROJECT_STATUS_META, TEAM_META, timeAgo } from "@/lib/utils";

// Fern, the homepage. She reads the workspace (see src/lib/fern.ts) and
// talks you through it: a headline, where to start, a few numbers, then
// notes grouped by what they need. It refreshes every minute while the tab
// is open, whenever you come back to it, and when teammates change projects.
// New and changed notes glow green for a moment so you can see what moved.

/** Picks Fern's wording for this page load: a reload reads a little differently. */
const SEED = typeof window === "undefined" ? 0 : Math.floor(Math.random() * 2 ** 31);
/** When you last saw Fern, on this device. */
const SEEN_KEY = "canopy.fern.seen";
const REFRESH_MS = 60_000;
/** Away from the tab this long, and "since you were last here" restarts from when you left. */
const AWAY_MS = 20 * 60_000;
/** Ignore focus events this soon after a load (switching windows quickly). */
const FOCUS_GAP_MS = 15_000;

function readSeen(): number | null {
  try {
    const value = Number(window.localStorage.getItem(SEEN_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeSeen(time: number) {
  try {
    window.localStorage.setItem(SEEN_KEY, String(time));
  } catch {
    // Private mode: every visit is a first visit.
  }
}

interface Snapshot extends FernData {
  since: number | null;
  loadedAt: number;
}

/** What Fern works from when there's no workspace to read. */
const EMPTY: Snapshot = { creatives: [], activity: [], requests: [], since: null, loadedAt: 0 };

/** How a note arrived: with the page, after a refresh, or reworded by one. Fixed once a note is on screen. */
interface Mark {
  kind: "intro" | "new" | "changed";
  delay: number;
}

const noteKey = (note: Note) => `${note.id}\u0000${note.fingerprint}`;

export function FernHome() {
  const ws = useWorkspace();
  const clock = useNow(30_000);
  const [tick, setTick] = useState(0);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [failed, setFailed] = useState(false);
  /** When you last saw Fern before this visit (undefined until the first load reads it). */
  const since = useRef<number | null | undefined>(undefined);
  const lastLoad = useRef(0);

  const workspaceId = ws.workspace?.id ?? null;
  const team = ws.team;
  // The provider refetches projects on every live ping, so this changes whenever a teammate edits one.
  const projectsStamp = ws.projects.length + ":" + ws.projects.reduce((max, p) => (p.updated_at > max ? p.updated_at : max), "");
  const requestKey = [workspaceId, team, tick, projectsStamp].join("|");
  const refreshing = Boolean(workspaceId) && loadedKey !== requestKey;

  // Every minute while the tab is visible, on coming back to the tab, and on focusing the window.
  useEffect(() => {
    let hiddenAt: number | null = null;
    const bump = () => setTick((t) => t + 1);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt !== null && Date.now() - hiddenAt > AWAY_MS) since.current = hiddenAt;
      hiddenAt = null;
      bump();
    };
    const onFocus = () => Date.now() - lastLoad.current > FOCUS_GAP_MS && bump();
    const id = window.setInterval(() => document.visibilityState === "visible" && bump(), REFRESH_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    if (since.current === undefined) since.current = readSeen();
    loadFernData(getSupabaseBrowser(), workspaceId, team)
      .then((data) => {
        if (cancelled) return;
        const loadedAt = Date.now();
        lastLoad.current = loadedAt;
        setSnap({ ...data, since: since.current ?? null, loadedAt });
        setFailed(false);
        // Only a page you could see counts as seen.
        if (document.visibilityState === "visible") writeSeen(loadedAt);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoadedKey(requestKey));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, team, requestKey]);

  const data = snap ?? (!ws.loading && !workspaceId ? EMPTY : null);
  const now = Math.max(clock, data?.loadedAt ?? 0);

  const brief = useMemo<Brief | null>(
    () =>
      data && !ws.loading
        ? composeBrief({
            me: ws.me,
            members: ws.members,
            projects: ws.visibleProjects,
            creatives: data.creatives,
            activity: data.activity,
            requests: data.requests,
            since: data.since,
            now,
            seed: SEED,
          })
        : null,
    [data, now, ws.loading, ws.me, ws.members, ws.visibleProjects],
  );

  // Remember how each note arrived, so only real news animates on a refresh.
  // Switching team or workspace starts over, like a fresh visit.
  const scope = `${workspaceId}|${team ?? ""}`;
  const headlineDelay = brief ? 160 + countTokens(brief.headline) * WORD_STEP : 0;
  const signature = brief ? brief.notes.map(noteKey).join("\n") : "";
  const [seen, setSeen] = useState<{ scope: string; signature: string; ids: Record<string, true>; marks: Record<string, Mark> } | null>(null);
  if (brief && (seen === null || seen.scope !== scope || seen.signature !== signature)) {
    const first = seen === null || seen.scope !== scope;
    const marks: Record<string, Mark> = {};
    brief.notes.forEach((note, order) => {
      const key = noteKey(note);
      const kept = !first ? seen?.marks[key] : undefined;
      marks[key] = kept ?? {
        kind: first ? "intro" : seen?.ids[note.id] ? "changed" : "new",
        delay: first ? headlineDelay + 260 + order * 70 : 0,
      };
    });
    setSeen({ scope, signature, ids: Object.fromEntries(brief.notes.map((n) => [n.id, true as const])), marks });
  }

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-5 md:px-8 md:py-10">
      <div className="absolute top-5 right-6 z-30">
        <AccountMenu />
      </div>

      {/* Fern speaking */}
      <section className="relative overflow-hidden rounded-2xl border border-line bg-surface px-5 pt-5 pb-6 shadow-soft md:px-8 md:pt-6 md:pb-7">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 -left-24 size-80 rounded-full bg-fern-soft opacity-70 blur-3xl"
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <FernAvatar size={40} busy={refreshing || !brief} />
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold">Fern</p>
              <p className="truncate text-[12px] text-muted">
                {ws.workspace?.name ?? "Canopy"}
                {team && ` · ${TEAM_META[team].label} only`}
                {data?.loadedAt ? ` · Updated ${timeAgo(new Date(data.loadedAt).toISOString(), now)}` : ""}
              </p>
            </div>
            {brief && (
              <IconButton label="Check again" className="ml-auto" onClick={() => setTick((t) => t + 1)} disabled={refreshing}>
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
              </IconButton>
            )}
          </div>

          {brief ? (
            <>
              <h1 key={brief.greeting} className="mt-6 text-[30px] font-semibold tracking-tight motion-safe:animate-fern-word">
                {brief.greeting}
              </h1>
              <p className="mt-2 max-w-[64ch] text-[19px] leading-[1.55] text-ink/75">
                <Reveal key={plainText(brief.headline)} segs={brief.headline} delay={160} />
              </p>
              {brief.focus && (
                <p
                  key={plainText(brief.focus)}
                  className="mt-5 inline-flex max-w-full items-start gap-2.5 rounded-xl bg-fern-soft/80 px-3.5 py-2.5 text-[14px] leading-relaxed text-fern-ink ring-1 ring-fern/10 motion-safe:animate-fern-note"
                  style={{ animationDelay: `${headlineDelay}ms` }}
                >
                  <ArrowRight className="mt-[3px] size-4 shrink-0" />
                  <span>
                    <SegText segs={brief.focus} />
                  </span>
                </p>
              )}
            </>
          ) : failed ? (
            <div className="mt-6">
              <p className="text-[19px] text-ink/75">I couldn&apos;t reach Canopy&apos;s data just now.</p>
              <button
                type="button"
                onClick={() => setTick((t) => t + 1)}
                className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-fern-ink hl-text"
              >
                <RotateCw className="size-3.5" /> Try again
              </button>
            </div>
          ) : (
            <div className="mt-6 flex items-center gap-3 text-[17px] text-muted" role="status">
              <Typing /> Catching up on what&apos;s happening…
            </div>
          )}
        </div>
      </section>

      {brief && (
        <>
          {failed && (
            <div className="mt-4 flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
              <span className="flex-1">
                Couldn&apos;t check for changes. This is what I saw {timeAgo(new Date(data?.loadedAt ?? now).toISOString(), now)}.
              </span>
              <button type="button" onClick={() => setTick((t) => t + 1)} className="flex items-center gap-1 font-medium hover:underline">
                <RotateCw className="size-3" /> Retry
              </button>
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {brief.stats.map((stat, i) => (
              <StatTile key={stat.key} stat={stat} delay={headlineDelay + i * 50} />
            ))}
          </div>

          <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="rounded-2xl border border-line bg-surface px-6 pt-2 pb-5 shadow-soft">
              {brief.notes.length === 0 ? (
                <p className="py-6 text-[14.5px] text-muted">That&apos;s everything for now. I&apos;ll speak up when something changes.</p>
              ) : (
                SECTIONS.map((section) => {
                  const notes = brief.notes.filter((n) => n.section === section);
                  if (!notes.length) return null;
                  return (
                    <div key={section} className="pt-4">
                      <h2 className="text-[11px] font-medium tracking-wide text-faint uppercase">{SECTION_LABEL[section]}</h2>
                      <ul className="mt-1.5 space-y-0.5">
                        {notes.map((note) => {
                          const key = noteKey(note);
                          return <NoteRow key={key} note={note} mark={seen?.marks[key] ?? { kind: "intro", delay: 0 }} />;
                        })}
                      </ul>
                    </div>
                  );
                })
              )}
              <p className="mt-5 flex items-center gap-1.5 border-t border-line-soft pt-3 text-[11.5px] text-faint">
                <FernMark className="size-3.5 text-fern/70" />
                I check for changes every minute, and whenever you come back to this tab.
              </p>
            </section>

            <Agenda overdue={brief.overdue} upcoming={brief.upcoming} members={ws.members} now={now} delay={headlineDelay + 200} />
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------
const LINK = "font-medium text-ink hl-text";

function SegNode({ seg }: { seg: Seg }): ReactNode {
  if (typeof seg === "string") return seg;
  switch (seg.kind) {
    case "project":
      return (
        <Link href={`/projects/${seg.id}`} className={LINK}>
          {seg.text}
        </Link>
      );
    case "creative":
      return (
        <Link href={seg.id ? `/projects/${seg.projectId}/creatives/${seg.id}` : `/projects/${seg.projectId}`} className={LINK}>
          {seg.text}
        </Link>
      );
    case "link":
      return (
        <Link href={seg.href} className={LINK}>
          {seg.text}
        </Link>
      );
    case "strong":
      return <strong className="font-semibold text-ink">{seg.text}</strong>;
  }
}

function SegText({ segs }: { segs: Seg[] }) {
  return segs.map((seg, i) => <SegNode key={i} seg={seg} />);
}

const WORD_STEP = 24;

function countTokens(segs: Seg[]): number {
  return segs.reduce((n, seg) => n + (typeof seg === "string" ? seg.split(/\s+/).filter(Boolean).length : 1), 0);
}

/** A sentence that settles in word by word. Re-key it to play again. */
function Reveal({ segs, delay = 0 }: { segs: Seg[]; delay?: number }) {
  let index = 0;
  const word = (content: ReactNode, key: string) => (
    <span key={key} className="inline-block motion-safe:animate-fern-word" style={{ animationDelay: `${delay + index++ * WORD_STEP}ms` }}>
      {content}
    </span>
  );
  return segs.map((seg, i) =>
    typeof seg === "string" ? (
      <Fragment key={i}>{seg.split(/(\s+)/).map((part, j) => (part.trim() ? word(part, `${i}-${j}`) : part))}</Fragment>
    ) : (
      word(<SegNode seg={seg} />, String(i))
    ),
  );
}

function Typing() {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 rounded-full bg-fern motion-safe:animate-fern-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
const TONE: Record<Tone, { icon: ReactNode; chip: string }> = {
  hello: { icon: <Hand className="size-3.5" />, chip: "bg-fern-soft text-fern-ink" },
  fresh: { icon: <Sparkles className="size-3.5" />, chip: "bg-fern-soft text-fern-ink" },
  alert: { icon: <TriangleAlert className="size-3.5" />, chip: "bg-status-blocked-soft text-status-blocked-ink" },
  warn: { icon: <Hourglass className="size-3.5" />, chip: "bg-status-changes-soft text-status-changes-ink" },
  waiting: { icon: <Eye className="size-3.5" />, chip: "bg-status-review-soft text-status-review-ink" },
  request: { icon: <Inbox className="size-3.5" />, chip: "bg-accent-soft text-accent-ink" },
  ahead: { icon: <CalendarClock className="size-3.5" />, chip: "bg-status-draft-soft text-status-draft-ink" },
  info: { icon: <Info className="size-3.5" />, chip: "bg-hover text-muted" },
  good: { icon: <PartyPopper className="size-3.5" />, chip: "bg-status-approved-soft text-status-approved-ink" },
};

function NoteRow({ note, mark }: { note: Note; mark: Mark }) {
  const tone = TONE[note.tone];
  return (
    <li
      className={cn(
        "-mx-3 flex gap-3 rounded-xl px-3 py-2",
        mark.kind === "intro" && "motion-safe:animate-fern-note",
        mark.kind === "new" && "animate-fern-flash motion-safe:animate-fern-new",
        mark.kind === "changed" && "animate-fern-flash",
      )}
      style={mark.kind === "intro" ? { animationDelay: `${mark.delay}ms` } : undefined}
    >
      <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full", tone.chip)}>{tone.icon}</span>
      <p className="min-w-0 flex-1 text-[14.5px] leading-relaxed text-ink/80">
        <SegText segs={note.text} />
      </p>
      {mark.kind !== "intro" && (
        <span className="mt-1 h-fit shrink-0 rounded-full bg-fern px-1.5 py-px text-[10.5px] font-semibold text-white animate-fern-chip">
          {mark.kind === "new" ? "New" : "Updated"}
        </span>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------
const STAT_INK: Record<StatTone, string> = {
  good: "text-status-approved-ink",
  alert: "text-status-blocked-ink",
  waiting: "text-status-review-ink",
  ahead: "text-ink",
  request: "text-accent-ink",
};

/** Counts from where it was to the new number (straight there with reduced motion). */
function useCountUp(target: number): number {
  const [shown, setShown] = useState(0);
  const current = useRef(0);
  useEffect(() => {
    const from = current.current;
    if (from === target) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800;
    const start = performance.now();
    let frame = 0;
    const step = (time: number) => {
      const t = duration ? Math.min(1, (time - start) / duration) : 1;
      const value = Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3)));
      current.current = value;
      setShown(value);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

function StatTile({ stat, delay }: { stat: Stat; delay: number }) {
  const shown = useCountUp(stat.value);
  // A number that moves after the page has loaded gets a soft green flash.
  const [previous, setPrevious] = useState(stat.value);
  const [moves, setMoves] = useState(0);
  if (stat.value !== previous) {
    setPrevious(stat.value);
    setMoves((m) => m + 1);
  }
  const style: CSSProperties = { animationDelay: `${delay}ms` };
  const body = (
    <>
      {moves > 0 && <span key={moves} aria-hidden className="pointer-events-none absolute inset-0 rounded-xl animate-fern-flash" />}
      <p className="relative text-[12.5px] font-medium text-muted">{stat.label}</p>
      <p className={cn("relative mt-1 text-[26px] leading-none font-semibold tracking-tight tabular-nums", stat.value ? STAT_INK[stat.tone] : "text-faint")}>
        {shown}
      </p>
      <p className="relative mt-1.5 truncate text-[11.5px] text-faint">{stat.hint}</p>
    </>
  );
  const box = "relative block overflow-hidden rounded-xl border border-line bg-surface px-4 py-3 shadow-soft motion-safe:animate-fern-note";
  return stat.href ? (
    <Link href={stat.href} style={style} className={cn(box, "transition hover:-translate-y-0.5 hover:shadow-lift")}>
      {body}
    </Link>
  ) : (
    <div style={style} className={box}>
      {body}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The next two weeks
// ---------------------------------------------------------------------------
const AGENDA_ROWS = 12;

function Agenda({ overdue, upcoming, members, now, delay }: { overdue: Project[]; upcoming: Project[]; members: Member[]; now: number; delay: number }) {
  const people = new Map(members.map((m) => [m.user_id, m.profile]));
  const groups: Array<{ label: string; late?: boolean; projects: Project[] }> = [];
  if (overdue.length) groups.push({ label: "Overdue", late: true, projects: overdue });
  for (const p of upcoming) {
    const label = dayLabel(p.due_date as string, now);
    const last = groups[groups.length - 1];
    if (last && !last.late && last.label === label) last.projects.push(p);
    else groups.push({ label, projects: [p] });
  }

  let budget = AGENDA_ROWS;
  const total = overdue.length + upcoming.length;

  return (
    <aside
      className="rounded-2xl border border-line bg-surface shadow-soft motion-safe:animate-fern-note lg:sticky lg:top-6"
      style={{ animationDelay: `${delay}ms` }}
    >
      <header className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <CalendarDays className="size-3.5 text-muted" />
        <h2 className="text-[13px] font-medium">Next two weeks</h2>
        {total > 0 && <span className="ml-auto text-[12px] text-muted tabular-nums">{total}</span>}
      </header>
      <div className="px-4 pb-3">
        {total === 0 ? (
          <p className="py-8 text-center text-[12.5px] text-muted">No deadlines in the next two weeks.</p>
        ) : (
          groups.map((group) => {
            if (budget <= 0) return null;
            const shown = group.projects.slice(0, budget);
            budget -= shown.length;
            return (
              <section key={group.label}>
                <h3 className={cn("pt-3 pb-1 text-[11px] font-medium tracking-wide uppercase", group.late ? "text-status-blocked-ink" : "text-faint")}>
                  {group.label}
                </h3>
                <ul>
                  {shown.map((p) => {
                    const assignee = p.assignee_id ? people.get(p.assignee_id) : undefined;
                    const late = -daysUntil(p.due_date as string, now);
                    return (
                      <li key={p.id}>
                        <Link href={`/projects/${p.id}`} className="group -mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] transition hover:bg-hover">
                          <span title={PROJECT_STATUS_META[p.status].label} className={cn("size-2 shrink-0 rounded-full", PROJECT_STATUS_META[p.status].dot)} />
                          <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
                          {group.late && <span className="shrink-0 text-[11.5px] font-medium text-status-blocked-ink tabular-nums">{late}d late</span>}
                          {assignee && (
                            <span title={displayName(assignee)}>
                              <Avatar profile={assignee} size={18} />
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
        {total > AGENDA_ROWS && (
          <Link href="/projects" className="mt-2 inline-block text-[12.5px] font-medium text-muted hl-text">
            {total - AGENDA_ROWS} more in Projects
          </Link>
        )}
      </div>
    </aside>
  );
}

function dayLabel(day: string, now: number): string {
  const diff = daysUntil(day, now);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return parseDay(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
