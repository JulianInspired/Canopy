"use client";

import { BadgeCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { FernRecap, readLastVisit, StoryFeed, writeLastVisit } from "@/components/activity/story-feed";
import { useProject } from "@/components/providers/project";
import { useWorkspace } from "@/components/providers/workspace";
import { Avatar } from "@/components/ui/avatar";
import { useNow } from "@/lib/hooks";
import { listActivity, listProjectApprovals } from "@/lib/data";
import { composeMoments, composeRecap, type StoryEvent } from "@/lib/story";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { ActivityItem, Approval } from "@/lib/types";
import { displayName, formatDateTime, timeAgo } from "@/lib/utils";
import { creativeHref } from "./canvas-actions";

type ProjectApproval = Approval & { asset: { id: string; title: string }; version: { version_number: number } | null };

/**
 * A project's Activity tab: Fern's recap of the project, then what happened
 * in it, told as a story (src/lib/story.ts), with every approval decision
 * listed on the right.
 */
export function ActivityLog() {
  const { project, assets } = useProject();
  const { me, members } = useWorkspace();
  const now = useNow();
  const [log, setLog] = useState<{ items: ActivityItem[]; since: number | null; loadedAt: number } | null>(null);
  const [approvals, setApprovals] = useState<ProjectApproval[]>([]);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  // A fresh token per load: while the one answered differs, a refresh is on its way.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const request = useMemo(() => ({}), [project, assets, tick]);
  const [answered, setAnswered] = useState<object | null>(null);
  const busy = answered !== request;
  /** When you last opened this project's activity, read once so the "new since" line stays put. */
  const visit = useRef<{ key: string; since: number | null } | null>(null);

  // `assets` changes whenever the project refetches (including live pings),
  // so reloading on it keeps this feed live too.
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    const db = getSupabaseBrowser();
    const visitKey = `canopy.activity.seen.project.${project.id}`;
    Promise.all([listActivity(db, project.id), listProjectApprovals(db, project.id)])
      .then(([a, b]) => {
        if (cancelled) return;
        if (visit.current?.key !== visitKey) visit.current = { key: visitKey, since: readLastVisit(visitKey) };
        const loadedAt = Date.now();
        if (document.visibilityState === "visible") writeLastVisit(visitKey, loadedAt);
        setLog({ items: a, since: visit.current.since, loadedAt });
        setApprovals(b);
        setFailed(false);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setAnswered(request));
    return () => {
      cancelled = true;
    };
  }, [project, request]);

  const approvedCount = assets.filter((a) => a.status === "approved").length;
  const events = useMemo<StoryEvent[]>(
    () =>
      project && log
        ? log.items.map((item) => ({
            key: `a${item.id}`,
            at: Date.parse(item.created_at),
            kind: item.kind,
            actorId: item.actor_id,
            actor: item.actor,
            project: { id: project.id, name: project.name },
            asset: item.asset,
            meta: item.meta,
          }))
        : [],
    [log, project],
  );
  const moments = useMemo(() => composeMoments(events, { me, members, scope: "project" }), [events, me, members]);
  const recap = useMemo(
    () =>
      log
        ? composeRecap({ me, members, scope: "project", events, moments, now, canvases: { approved: approvedCount, total: assets.length } })
        : null,
    [log, me, members, events, moments, now, approvedCount, assets.length],
  );

  if (!project) return null;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-5 md:px-8 md:py-8 lg:grid-cols-[1fr_360px]">
      <section className="min-w-0">
        <FernRecap
          segs={recap}
          busy={busy}
          failed={failed && !log}
          onRefresh={() => setTick((t) => t + 1)}
          subtitle={
            <>
              {project.name}
              {log ? ` · Updated ${timeAgo(new Date(log.loadedAt).toISOString(), Math.max(now, log.loadedAt))}` : ""}
            </>
          }
        />
        {moments.length > 0 && (
          <StoryFeed className="mt-4" moments={moments} now={now} since={log?.since ?? null} scope={project.id} />
        )}
      </section>

      <aside>
        <h2 className="mb-4 flex items-center gap-2 text-[13px] font-medium text-muted">
          <BadgeCheck className="size-3.5" /> Approvals
        </h2>
        <div className="rounded-xl border border-line bg-surface shadow-soft">
          <div className="border-b border-line-soft p-4">
            <p className="text-[13px]">
              <span className="text-[20px] font-semibold tabular-nums">{approvedCount}</span>
              <span className="text-muted"> of {assets.length} canvases approved</span>
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line-soft">
              <div
                className="h-full rounded-full bg-status-approved transition-[width]"
                style={{ width: `${(approvedCount / Math.max(1, assets.length)) * 100}%` }}
              />
            </div>
          </div>
          {approvals.length === 0 ? (
            <p className="p-4 text-[12.5px] text-faint">No approval decisions yet.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {approvals.map((a) => (
                <li key={a.id} className="flex gap-3 p-4">
                  <Avatar profile={a.user} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px]">
                      <span className="font-medium">{displayName(a.user)}</span>{" "}
                      <span className={a.decision === "approved" ? "text-status-approved-ink" : "text-status-changes-ink"}>
                        {a.decision === "approved" ? "approved" : "requested changes on"}
                      </span>
                    </p>
                    <Link
                      href={creativeHref(project.id, a.asset.id)}
                      className="mt-0.5 block w-fit max-w-full truncate text-[12.5px] text-muted hover:text-ink hl-text"
                    >
                      {a.asset.title}
                      {a.version ? ` · v${a.version.version_number}` : ""}
                    </Link>
                    {a.note && <p className="mt-1.5 rounded-md bg-canvas px-2 py-1 text-[12px] text-muted">{a.note}</p>}
                    <p className="mt-1 text-[11px] text-faint">{formatDateTime(a.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
