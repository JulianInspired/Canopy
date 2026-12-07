"use client";

import { Check, ListFilter, RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { FernRecap, readLastVisit, StoryFeed, writeLastVisit } from "@/components/activity/story-feed";
import { useWorkspace } from "@/components/providers/workspace";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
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
import { composeMoments, composeRecap, type StoryEvent } from "@/lib/story";
import type { ActivityKind } from "@/lib/types";
import { displayName, TEAM_META, timeAgo } from "@/lib/utils";

// The Activity page's feed: who did what across the workspace, told by Fern
// (see src/lib/story.ts) rather than listed row by row. It merges the
// activity log (canvas uploads, pins, replies, reviews, and changes to a
// project's status, assignee, due date and priority) with new projects and
// requests coming in, accepted and declined. It follows the team picked in
// the workspace switcher.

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

/** Each source's rows as story events. */
function toEvent(entry: Entry, cutAt?: string): StoryEvent {
  switch (entry.type) {
    case "activity": {
      const { item } = entry;
      return { key: entry.key, at: entry.at, kind: item.kind, actorId: item.actor_id, actor: item.actor, project: item.project, asset: item.asset, meta: item.meta };
    }
    case "project": {
      const { project } = entry;
      return {
        key: entry.key,
        at: entry.at,
        kind: "project_created",
        actorId: project.created_by,
        project: { id: project.id, name: project.name },
        asset: null,
        // The oldest project fetched when there may be older ones: a burst that runs past it reads "40 or more".
        meta: { more: project.id === cutAt },
      };
    }
    case "request": {
      const { request } = entry;
      return {
        key: entry.key,
        at: entry.at,
        kind: "request_filed",
        actorId: request.requester_id,
        actor: { full_name: request.requester_name, avatar_url: null },
        project: null,
        asset: null,
        meta: { title: request.title },
      };
    }
    case "decision": {
      const { decision } = entry;
      const accepted = decision.status === "accepted";
      return {
        key: entry.key,
        at: entry.at,
        kind: accepted ? "request_accepted" : "request_declined",
        actorId: decision.decided_by,
        project: accepted && decision.project_id ? { id: decision.project_id, name: decision.title } : null,
        asset: null,
        meta: { title: decision.title },
      };
    }
  }
}

/** The Activity page: Fern's recap of the last day, then the story so far. */
export function DashboardActivity({ className }: { className?: string }) {
  const ws = useWorkspace();
  const now = useNow();
  const [kind, setKind] = useFeedKind();
  const [actorId, setActorId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  // `cutAt`: the oldest project fetched, when there may be older ones. `since`: when you were last here.
  const [feed, setFeed] = useState<{ entries: Entry[]; more: boolean; cutAt?: string; since: number | null; loadedAt: number } | null>(null);
  // Which request the feed on screen answers; while it differs, a refresh is on its way.
  const [loadedKey, setLoadedKey] = useState("");
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  /** When you were last on this page, read once per workspace so the line stays put while you're here. */
  const visit = useRef<{ key: string; since: number | null } | null>(null);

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
    const visitKey = `canopy.activity.seen.${workspaceId}`;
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
        if (visit.current?.key !== visitKey) visit.current = { key: visitKey, since: readLastVisit(visitKey) };
        const loadedAt = Date.now();
        // Only a page you could see counts as seen.
        if (document.visibilityState === "visible") writeLastVisit(visitKey, loadedAt);
        // Accepting a request creates its project; "accepted <request>" already says so.
        const fromRequests = new Set(decisions.flatMap((d) => (d.status === "accepted" && d.project_id ? [d.project_id] : [])));
        setFeed({
          since: visit.current.since,
          loadedAt,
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

  const filtered = kind !== "all" || actorId !== null;
  const events = useMemo(() => (feed?.entries ?? []).map((entry) => toEvent(entry, feed?.cutAt)), [feed]);
  const moments = useMemo(() => composeMoments(events, { me: ws.me, members: ws.members, scope: "workspace" }), [events, ws.me, ws.members]);
  const recap = useMemo(
    () => (feed ? composeRecap({ me: ws.me, members: ws.members, scope: "workspace", events, moments, now, filtered }) : null),
    [feed, ws.me, ws.members, events, moments, now, filtered],
  );

  const people = useMemo(
    () =>
      [...ws.members]
        .filter((m) => m.user_id !== ws.me.id)
        .sort((a, b) => displayName(a.profile).localeCompare(displayName(b.profile))),
    [ws.members, ws.me.id],
  );
  const actorName = actorId ? (actorId === ws.me.id ? "You" : displayName(ws.members.find((m) => m.user_id === actorId)?.profile)) : null;
  const pick = (next: () => void) => {
    next();
    setLimit(PAGE);
  };
  const showEverything = () =>
    pick(() => {
      setKind("all");
      setActorId(null);
    });

  const filterMenu = (
    <Menu
      align="end"
      className="max-h-[min(420px,70vh)] w-60 overflow-y-auto"
      trigger={(props) => (
        <Button {...props} size="sm" variant={filtered ? "soft" : "ghost"} icon={<ListFilter className="size-3.5" />} className="max-w-[190px]">
          <span className="truncate">{filtered ? [kind !== "all" && FEED_KINDS[kind].label, actorName].filter(Boolean).join(" · ") : "Filter"}</span>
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
  );

  return (
    <div className={className}>
      <FernRecap
        segs={recap}
        busy={loading}
        failed={failed && !feed}
        onRefresh={() => setTick((t) => t + 1)}
        action={filterMenu}
        subtitle={
          <>
            {ws.workspace?.name ?? "Canopy"}
            {team && ` · ${TEAM_META[team].label} only`}
            {feed ? ` · Updated ${timeAgo(new Date(feed.loadedAt).toISOString(), Math.max(now, feed.loadedAt))}` : ""}
          </>
        }
      />

      {failed && feed && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          <span className="flex-1">Couldn&apos;t check for anything newer. This is what I saw {timeAgo(new Date(feed.loadedAt).toISOString(), now)}.</span>
          <button type="button" onClick={() => setTick((t) => t + 1)} className="flex items-center gap-1 font-medium hover:underline">
            <RotateCw className="size-3" /> Retry
          </button>
        </div>
      )}

      {feed && moments.length === 0 && filtered && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4 shadow-soft">
          <p className="text-[13px] text-muted">Try another filter, or look at everyone&apos;s activity.</p>
          <Button size="sm" variant="ghost" onClick={showEverything}>
            Show everything
          </Button>
        </div>
      )}

      {moments.length > 0 && (
        <StoryFeed
          className="mt-4"
          moments={moments}
          now={now}
          since={filtered ? null : (feed?.since ?? null)}
          scope={[workspaceId, team, kind, actorId].join("|")}
          footer={
            feed?.more && (
              <div className="pt-3 text-center">
                <Button size="sm" variant="ghost" loading={loading} onClick={() => setLimit((l) => l + PAGE)}>
                  Go further back
                </Button>
              </div>
            )
          }
        />
      )}
    </div>
  );
}
