"use client";

import { Check, CircleCheck, CircleX, FolderPlus, History, Inbox, ListFilter, RotateCw } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { activityParts } from "@/components/project/activity-log";
import { useWorkspace } from "@/components/providers/workspace";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/misc";
import {
  listProjectsCreated,
  listRequestDecisions,
  listRequestsFiled,
  listWorkspaceActivity,
  type ProjectCreated,
  type RequestDecision,
  type RequestFiled,
  type WorkspaceActivityItem,
} from "@/lib/data";
import { useNow } from "@/lib/hooks";
import { storedString } from "@/lib/stored";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { ActivityKind, PublicProfile } from "@/lib/types";
import { cn, displayName, formatDateTime } from "@/lib/utils";

// The Activity page's feed: who did what across the workspace, newest
// first. It merges the activity log (canvas uploads, pins, replies, reviews,
// and changes to a project's status, assignee, due date and priority) with
// new projects and requests coming in, accepted and declined. It follows the
// team picked in the workspace switcher.

type FeedKind = "all" | "comments" | "uploads" | "reviews" | "changes" | "projects";

const FEED_KINDS: Record<FeedKind, { label: string; activity: ActivityKind[] | null; projects: boolean }> = {
  all: { label: "All activity", activity: null, projects: true },
  comments: {
    label: "Pins and replies",
    activity: ["comment_added", "reply_added", "comment_resolved", "comment_reopened"],
    projects: false,
  },
  uploads: { label: "Uploads", activity: ["creative_added", "version_added"], projects: false },
  reviews: { label: "Reviews and approvals", activity: ["status_changed", "approved", "changes_requested"], projects: false },
  changes: {
    label: "Project changes",
    activity: ["project_status_changed", "project_assigned", "project_due_changed", "project_priority_changed"],
    projects: false,
  },
  projects: { label: "Projects and requests", activity: [], projects: true },
};

const useFeedKind = storedString<FeedKind>(
  "canopy.whiteboard.feed",
  (raw) => (raw && Object.prototype.hasOwnProperty.call(FEED_KINDS, raw) ? (raw as FeedKind) : "all"),
  "all",
);

const PAGE = 40;
/** Most new projects or requests to fill into one page's window (an import can add hundreds at once). */
const SIDE_CAP = 300;
const REFRESH_MS = 60_000;

type Entry =
  | { type: "activity"; key: string; at: number; item: WorkspaceActivityItem }
  | { type: "project"; key: string; at: number; project: ProjectCreated }
  | { type: "request"; key: string; at: number; request: RequestFiled }
  | { type: "decision"; key: string; at: number; decision: RequestDecision };

/** What the feed shows: an entry, or a run of projects one person created in a burst (an import, say). */
type Row = Entry | { type: "projects"; key: string; at: number; projects: ProjectCreated[] };

const BURST_MS = 15 * 60_000;

/** Fold projects the same person created within a few minutes of each other into one row. Entries are newest first. */
function bundle(entries: Entry[]): Row[] {
  const rows: Row[] = [];
  for (const entry of entries) {
    const last = rows[rows.length - 1];
    if (entry.type === "project" && (last?.type === "project" || last?.type === "projects")) {
      const run = last.type === "project" ? [last.project] : last.projects;
      const previous = run[run.length - 1];
      if (previous.created_by === entry.project.created_by && Date.parse(previous.created_at) - entry.at < BURST_MS) {
        rows[rows.length - 1] = { type: "projects", key: last.key, at: last.at, projects: [...run, entry.project] };
        continue;
      }
    }
    rows.push(entry);
  }
  return rows;
}

/**
 * Merge sources that were each cut off at `limit` rows. A source that came
 * back full may have older rows we didn't fetch, so everything older than
 * its last row is dropped too; otherwise a quiet source would show events
 * from months ago next to a busy source's last few days.
 */
function merge(sources: Array<{ entries: Entry[]; full: boolean }>): { entries: Entry[]; more: boolean } {
  let horizon = -Infinity;
  for (const source of sources) {
    const last = source.entries[source.entries.length - 1];
    if (source.full && last) horizon = Math.max(horizon, last.at);
  }
  const entries = sources
    .flatMap((s) => s.entries)
    .filter((e) => e.at >= horizon)
    .sort((a, b) => b.at - a.at);
  return { entries, more: sources.some((s) => s.full) };
}

function startOfDay(time: number) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayLabel(time: number, now: number) {
  const diff = Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

const clock = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** `heading` off when the page around it already says "Activity". */
export function DashboardActivity({ className, heading = true }: { className?: string; heading?: boolean }) {
  const ws = useWorkspace();
  const now = useNow();
  const [kind, setKind] = useFeedKind();
  const [actorId, setActorId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  // `cutAt`: the oldest project fetched, when there may be older ones (a burst that runs past it shows "40+").
  const [feed, setFeed] = useState<{ entries: Entry[]; more: boolean; cutAt?: string } | null>(null);
  // Which request the feed on screen answers; while it differs, a refresh is on its way.
  const [loadedKey, setLoadedKey] = useState("");
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  const workspaceId = ws.workspace?.id ?? null;
  const team = ws.team;
  // The provider reloads projects on every live ping from the workspace, so
  // this changes whenever someone else adds or edits a project.
  const projectsStamp = ws.projects.length + ":" + ws.projects.reduce((max, p) => (p.updated_at > max ? p.updated_at : max), "");

  // Refresh every minute while the tab is visible, and when coming back to it.
  useEffect(() => {
    const bump = () => document.visibilityState === "visible" && setTick((t) => t + 1);
    const id = window.setInterval(bump, REFRESH_MS);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", bump);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", bump);
    };
  }, []);

  const requestKey = [workspaceId, team, kind, actorId, limit, tick, projectsStamp].join("|");
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    const db = getSupabaseBrowser();
    const show = FEED_KINDS[kind];
    const filter = { team, actorId, limit };
    const load = async () => {
      const activity = show.activity?.length === 0 ? null : await listWorkspaceActivity(db, workspaceId, { ...filter, kinds: show.activity ?? undefined });
      // Canvas activity sets how far back a page reaches; new projects and
      // requests fill in that window. Without it, they page on their own.
      const oldest = activity && activity.length >= limit ? activity[activity.length - 1].created_at : undefined;
      const side = activity ? { ...filter, limit: SIDE_CAP, since: oldest } : filter;
      const [projects, requests, decisions] = show.projects
        ? await Promise.all([
            listProjectsCreated(db, workspaceId, side),
            listRequestsFiled(db, workspaceId, side),
            listRequestDecisions(db, workspaceId, side),
          ])
        : [[], [], []];
      return { activity: activity ?? [], projects, requests, decisions, sideLimit: side.limit };
    };
    load()
      .then(({ activity, projects, requests, decisions, sideLimit }) => {
        if (cancelled) return;
        // Accepting a request creates its project; "accepted <request>" already says so.
        const fromRequests = new Set(decisions.flatMap((d) => (d.status === "accepted" && d.project_id ? [d.project_id] : [])));
        setFeed({
          cutAt: projects.length >= sideLimit ? projects[projects.length - 1].id : undefined,
          ...merge([
            {
              entries: activity.map((item) => ({ type: "activity", key: `a${item.id}`, at: Date.parse(item.created_at), item })),
              full: activity.length >= limit,
            },
            {
              entries: projects
                .filter((project) => !fromRequests.has(project.id))
                .map((project) => ({ type: "project", key: `p${project.id}`, at: Date.parse(project.created_at), project })),
              full: projects.length >= sideLimit,
            },
            {
              entries: requests.map((request) => ({ type: "request", key: `r${request.id}`, at: Date.parse(request.created_at), request })),
              full: requests.length >= sideLimit,
            },
            {
              entries: decisions.map((decision) => ({ type: "decision", key: `d${decision.id}`, at: Date.parse(decision.decided_at), decision })),
              full: decisions.length >= sideLimit,
            },
          ]),
        });
        setFailed(false);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoadedKey(requestKey));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, team, kind, actorId, limit, requestKey]);

  const profiles = useMemo(() => new Map(ws.members.map((m) => [m.user_id, m.profile as PublicProfile])), [ws.members]);

  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of feed?.entries ?? []) {
      const label = dayLabel(entry.at, now);
      map.set(label, [...(map.get(label) ?? []), entry]);
    }
    return Array.from(map.entries(), ([day, entries]) => [day, bundle(entries)] as const);
  }, [feed, now]);

  const people = useMemo(
    () =>
      [...ws.members]
        .filter((m) => m.user_id !== ws.me.id)
        .sort((a, b) => displayName(a.profile).localeCompare(displayName(b.profile))),
    [ws.members, ws.me.id],
  );
  const actorName = actorId ? (actorId === ws.me.id ? "You" : displayName(profiles.get(actorId))) : null;
  const filtered = kind !== "all" || actorId !== null;
  const pick = (next: () => void) => {
    next();
    setLimit(PAGE);
  };

  return (
    <aside className={cn("flex flex-col rounded-xl border border-line bg-surface shadow-soft", className)}>
      <header className="flex items-center gap-2 border-b border-line-soft py-2 pr-2 pl-4">
        {heading && (
          <h2 className="flex items-center gap-2 text-[13px] font-medium">
            <History className="size-3.5 text-muted" /> Activity
          </h2>
        )}
        {loading && feed && <Spinner className="size-3.5" />}
        <Menu
          align="end"
          className="max-h-[min(420px,70vh)] w-60 overflow-y-auto"
          trigger={(props) => (
            <Button
              {...props}
              size="sm"
              variant={filtered ? "soft" : "ghost"}
              icon={<ListFilter className="size-3.5" />}
              className="ml-auto max-w-[190px]"
            >
              <span className="truncate">
                {filtered ? [kind !== "all" && FEED_KINDS[kind].label, actorName].filter(Boolean).join(" · ") : "Filter"}
              </span>
            </Button>
          )}
        >
          <MenuLabel>Show</MenuLabel>
          {(Object.keys(FEED_KINDS) as FeedKind[]).map((key) => (
            <MenuItem key={key} onSelect={() => pick(() => setKind(key))} hint={key === kind ? <Check className="size-3.5 text-ink" /> : undefined}>
              {FEED_KINDS[key].label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuLabel>By</MenuLabel>
          <MenuItem onSelect={() => pick(() => setActorId(null))} hint={actorId === null ? <Check className="size-3.5 text-ink" /> : undefined}>
            Everyone
          </MenuItem>
          <MenuItem
            icon={<Avatar profile={ws.me} size={18} />}
            onSelect={() => pick(() => setActorId(ws.me.id))}
            hint={actorId === ws.me.id ? <Check className="size-3.5 text-ink" /> : undefined}
          >
            You
          </MenuItem>
          {people.map((m) => (
            <MenuItem
              key={m.user_id}
              icon={<Avatar profile={m.profile} size={18} />}
              onSelect={() => pick(() => setActorId(m.user_id))}
              hint={actorId === m.user_id ? <Check className="size-3.5 text-ink" /> : undefined}
            >
              <span className="truncate">{displayName(m.profile)}</span>
            </MenuItem>
          ))}
        </Menu>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        {feed === null ? (
          failed ? (
            <Failed onRetry={() => setTick((t) => t + 1)} />
          ) : (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          )
        ) : feed.entries.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[13px] font-medium">{filtered ? "Nothing matches" : "Nothing yet"}</p>
            <p className="mx-auto mt-1 max-w-56 text-[12.5px] text-muted">
              {filtered
                ? "Try another filter, or look further back with everyone's activity."
                : "Uploads, pins, reviews, project changes, new projects and requests will show up here."}
            </p>
            {filtered && (
              <Button size="sm" variant="ghost" className="mt-3" onClick={() =>
                  pick(() => {
                    setKind("all");
                    setActorId(null);
                  })
                }
              >
                Show everything
              </Button>
            )}
          </div>
        ) : (
          <>
            {failed && <Failed onRetry={() => setTick((t) => t + 1)} />}
            {groups.map(([day, entries]) => (
              <section key={day}>
                <h3 className="sticky top-0 z-10 -mx-4 bg-surface/95 px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase backdrop-blur-sm">
                  {day}
                </h3>
                <ol className="divide-y divide-line-soft">
                  {entries.map((row) => (
                    <FeedRow key={row.key} row={row} profiles={profiles} cutAt={feed.cutAt} />
                  ))}
                </ol>
              </section>
            ))}
            {feed.more && (
              <div className="pt-3 text-center">
                <Button size="sm" variant="ghost" loading={loading} onClick={() => setLimit((l) => l + PAGE)}>
                  Show older
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="my-3 flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
      <span className="flex-1">Couldn&apos;t load the latest activity.</span>
      <button type="button" onClick={onRetry} className="flex items-center gap-1 font-medium hover:underline">
        <RotateCw className="size-3" /> Retry
      </button>
    </div>
  );
}

function FeedRow({ row: entry, profiles, cutAt }: { row: Row; profiles: Map<string, PublicProfile>; cutAt?: string }) {
  let actor: { full_name: string | null; avatar_url: string | null } | null;
  let body: ReactNode;
  let quote: string | undefined;
  let tone: "approved" | "changes" | undefined;

  if (entry.type === "activity") {
    const { item } = entry;
    const parts = activityParts(item, item.project.id, item.project);
    actor = item.actor;
    quote = parts.quote;
    tone = parts.tone;
    body = parts.namesProject ? (
      parts.sentence
    ) : (
      <>
        {parts.sentence} <span className="text-faint">in</span> <ProjectLink id={item.project.id} name={item.project.name} />
      </>
    );
  } else if (entry.type === "projects") {
    const { projects } = entry;
    const shown = projects.slice(0, 3);
    actor = projects[0].created_by ? (profiles.get(projects[0].created_by) ?? null) : null;
    body = (
      <>
        <FolderPlus className="mr-1 inline size-3.5 -translate-y-px text-faint" />
        created {projects.length}
        {projects.some((p) => p.id === cutAt) ? "+" : ""} projects:{" "}
        {shown.map((project, i) => (
          <Fragment key={project.id}>
            {i > 0 && (i === shown.length - 1 && projects.length === shown.length ? " and " : ", ")}
            <ProjectLink id={project.id} name={project.name} />
          </Fragment>
        ))}
        {projects.length > shown.length && <> and {projects.length - shown.length} more</>}
      </>
    );
  } else if (entry.type === "decision") {
    const { decision } = entry;
    const accepted = decision.status === "accepted";
    actor = decision.decided_by ? (profiles.get(decision.decided_by) ?? null) : null;
    tone = accepted ? "approved" : undefined;
    const Icon = accepted ? CircleCheck : CircleX;
    body = (
      <>
        <Icon className="mr-1 inline size-3.5 -translate-y-px text-faint" />
        {accepted ? "accepted" : "declined"} the request{" "}
        {accepted && decision.project_id ? (
          <ProjectLink id={decision.project_id} name={decision.title} />
        ) : (
          <Link href="/requests" className="font-medium text-ink hl-text">
            {decision.title}
          </Link>
        )}
        {accepted && decision.project_id && <span className="text-faint">, now a project</span>}
      </>
    );
  } else if (entry.type === "project") {
    const { project } = entry;
    actor = project.created_by ? (profiles.get(project.created_by) ?? null) : null;
    body = (
      <>
        <FolderPlus className="mr-1 inline size-3.5 -translate-y-px text-faint" />
        created <ProjectLink id={project.id} name={project.name} />
      </>
    );
  } else {
    const { request } = entry;
    const member = request.requester_id ? profiles.get(request.requester_id) : undefined;
    actor = member ?? { full_name: request.requester_name, avatar_url: null };
    body = (
      <>
        <Inbox className="mr-1 inline size-3.5 -translate-y-px text-faint" />
        sent a request:{" "}
        <Link href="/requests" className="font-medium text-ink hl-text">
          {request.title}
        </Link>
      </>
    );
  }

  const iso = new Date(entry.at).toISOString();
  return (
    <li className="flex gap-2.5 py-2.5">
      <Avatar profile={actor} size={24} className="mt-px shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium text-ink">{displayName(actor)}</span>
          {tone && (
            <span
              className={cn("size-1.5 shrink-0 -translate-y-px self-center rounded-full", tone === "approved" ? "bg-status-approved" : "bg-status-changes")}
            />
          )}
          <time dateTime={iso} title={formatDateTime(iso)} className="ml-auto shrink-0 text-[11.5px] text-faint tabular-nums">
            {clock(entry.at)}
          </time>
        </div>
        <p className="mt-0.5 text-[12.5px] leading-relaxed break-words text-muted">{body}</p>
        {quote && <p className="mt-1 line-clamp-2 border-l-2 border-line pl-2.5 text-[12px] text-muted italic">{quote}</p>}
      </div>
    </li>
  );
}

function ProjectLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/projects/${id}`} className="font-medium text-ink hl-text">
      {name}
    </Link>
  );
}
