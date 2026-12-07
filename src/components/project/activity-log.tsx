"use client";

import { BadgeCheck, History } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useProject } from "@/components/providers/project";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { PriorityLabel } from "@/components/tasks/fields";
import { StatusPill } from "@/components/ui/status";
import { useNow } from "@/lib/hooks";
import { listActivity, listProjectApprovals } from "@/lib/data";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { ActivityItem, Approval, AssetStatus, ProjectPriority, ProjectStatus } from "@/lib/types";
import { cn, displayName, formatDateTime, parseDay, PRIORITY_META, PROJECT_STATUS_META, timeAgo } from "@/lib/utils";
import { creativeHref } from "./canvas-actions";

type ProjectApproval = Approval & { asset: { id: string; title: string }; version: { version_number: number } | null };

export function ActivityLog() {
  const { project, assets } = useProject();
  const now = useNow();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [approvals, setApprovals] = useState<ProjectApproval[]>([]);

  // `assets` changes whenever the project refetches (including live pings),
  // so reloading on it keeps this feed live too.
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    const db = getSupabaseBrowser();
    Promise.all([listActivity(db, project.id), listProjectApprovals(db, project.id)])
      .then(([a, b]) => {
        if (cancelled) return;
        setItems(a);
        setApprovals(b);
      })
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [project, assets]);

  const groups = useMemo(() => {
    const map = new Map<string, ActivityItem[]>();
    for (const item of items ?? []) {
      const day = new Date(item.created_at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
      map.set(day, [...(map.get(day) ?? []), item]);
    }
    return Array.from(map.entries());
  }, [items]);

  if (!project) return null;
  const approvedCount = assets.filter((a) => a.status === "approved").length;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-5 md:px-8 md:py-8 lg:grid-cols-[1fr_360px]">
      <section>
        <h2 className="mb-4 flex items-center gap-2 text-[13px] font-medium text-muted">
          <History className="size-3.5" /> Activity
        </h2>
        {items === null ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : items.length === 0 ? (
          <EmptyState title="Nothing yet" description="Uploads, pins, replies, status changes and approvals will show up here." />
        ) : (
          <div className="space-y-8">
            {groups.map(([day, entries]) => (
              <div key={day}>
                <h3 className="mb-2 text-[11.5px] font-medium tracking-wide text-faint uppercase">{day}</h3>
                <ol className="relative space-y-1 border-l border-line pl-5">
                  {entries.map((item) => (
                    <ActivityRow key={item.id} item={item} projectId={project.id} now={now} />
                  ))}
                </ol>
              </div>
            ))}
          </div>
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

/** A YYYY-MM-DD day as "Dec 12" (with the year when it isn't this year). */
function dayText(day: string) {
  const date = parseDay(day);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

function ProjectStatusPill({ status }: { status: ProjectStatus }) {
  const meta = PROJECT_STATUS_META[status];
  if (!meta) return null;
  return (
    <span className={cn("ml-0.5 inline-flex rounded-full px-2 py-0.5 align-middle text-[11.5px] font-semibold whitespace-nowrap", meta.pill)}>
      {meta.label}
    </span>
  );
}

/**
 * How an event reads in a feed: "dropped pin #3 on Hero banner", plus any
 * quoted text. Pass `project` where events from many projects are mixed (the
 * Activity page): changes to a project's own fields then name it, and
 * `namesProject` says so, so the feed doesn't add "in <project>" again.
 */
export function activityParts(
  item: ActivityItem,
  projectId: string,
  project?: { id: string; name: string },
): { sentence: ReactNode; quote?: string; tone?: "approved" | "changes"; namesProject?: boolean } {
  const meta = item.meta as {
    version_number?: number;
    pin_number?: number;
    excerpt?: string;
    comment_id?: string;
    from?: string | null;
    to?: string | null;
    to_name?: string | null;
    note?: string;
  };
  const subject = project ? (
    <Link href={`/projects/${project.id}`} className="font-medium text-ink hl-text">
      {project.name}
    </Link>
  ) : (
    "the project"
  );
  const assetLink = (suffix = "") =>
    item.asset ? (
      <Link href={`${creativeHref(projectId, item.asset.id)}${suffix}`} className="font-medium text-ink hl-text">
        {item.asset.title}
      </Link>
    ) : (
      <span className="text-faint">a deleted canvas</span>
    );
  const pinLink = meta.comment_id ? `?pin=${meta.comment_id}` : "";

  switch (item.kind) {
    case "creative_added":
      return { sentence: <>added {assetLink()}</> };
    case "version_added":
      return { sentence: <>uploaded v{meta.version_number} of {assetLink()}</> };
    case "comment_added":
      return { sentence: <>dropped pin #{meta.pin_number} on {assetLink(pinLink)}</>, quote: meta.excerpt };
    case "reply_added":
      return { sentence: <>replied to #{meta.pin_number} on {assetLink(pinLink)}</>, quote: meta.excerpt };
    case "comment_resolved":
      return { sentence: <>resolved #{meta.pin_number} on {assetLink(pinLink)}</> };
    case "comment_reopened":
      return { sentence: <>reopened #{meta.pin_number} on {assetLink(pinLink)}</> };
    case "status_changed":
      return {
        sentence: (
          <>
            moved {assetLink()} to {meta.to && <StatusPill status={meta.to as AssetStatus} className="ml-0.5 align-middle" />}
          </>
        ),
      };
    case "project_status_changed":
      return {
        sentence: (
          <>
            moved {subject} to {meta.to && <ProjectStatusPill status={meta.to as ProjectStatus} />}
          </>
        ),
        namesProject: true,
      };
    case "project_assigned":
      if (!meta.to) return { sentence: <>unassigned {subject}</>, namesProject: true };
      if (meta.to === item.actor_id) return { sentence: <>took on {subject}</>, namesProject: true };
      return {
        sentence: (
          <>
            assigned {subject} to <span className="font-medium text-ink">{meta.to_name?.trim() || "someone"}</span>
          </>
        ),
        namesProject: true,
      };
    case "project_due_changed":
      if (!meta.to) return { sentence: <>removed the due date from {subject}</>, namesProject: true };
      return {
        sentence: meta.from ? (
          <>
            moved the due date of {subject} to <span className="font-medium text-ink">{dayText(meta.to)}</span>
          </>
        ) : (
          <>
            set {subject} due <span className="font-medium text-ink">{dayText(meta.to)}</span>
          </>
        ),
        namesProject: true,
      };
    case "project_priority_changed":
      if (!meta.to || !PRIORITY_META[meta.to as ProjectPriority]) {
        return { sentence: <>cleared the priority on {subject}</>, namesProject: true };
      }
      return {
        sentence: (
          <>
            set {subject} to <PriorityLabel priority={meta.to as ProjectPriority} /> priority
          </>
        ),
        namesProject: true,
      };
    case "approved":
      return {
        sentence: <>approved {meta.version_number ? `v${meta.version_number} of ` : ""}{assetLink()}</>,
        tone: "approved",
        quote: meta.note,
      };
    case "changes_requested":
      return { sentence: <>requested changes on {assetLink()}</>, tone: "changes", quote: meta.note };
    default:
      return { sentence: <>updated {assetLink()}</> };
  }
}

function ActivityRow({ item, projectId, now }: { item: ActivityItem; projectId: string; now: number }) {
  const { sentence, quote, tone } = activityParts(item, projectId);

  return (
    <li className="relative py-2">
      <span
        className={cn(
          "absolute top-3.5 -left-[25px] size-2 rounded-full ring-4 ring-canvas",
          tone === "approved" ? "bg-status-approved" : tone === "changes" ? "bg-status-changes" : "bg-[#d3cfc6]",
        )}
      />
      <div className="flex items-start gap-2.5">
        <Avatar profile={item.actor} size={22} className="mt-px" />
        <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-muted">
          <span className="font-medium text-ink">{displayName(item.actor)}</span> {sentence}
          {quote && (
            <p className="mt-1 line-clamp-2 border-l-2 border-line pl-2.5 text-[12.5px] text-muted italic">{quote}</p>
          )}
        </div>
        <span className="shrink-0 pt-0.5 text-[11.5px] text-faint">{timeAgo(item.created_at, now)}</span>
      </div>
    </li>
  );
}
