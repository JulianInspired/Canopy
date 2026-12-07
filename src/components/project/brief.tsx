"use client";

import { ArrowUpRight, Check, FileText, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "@/components/providers/project";
import { useWorkspace } from "@/components/providers/workspace";
import { AssigneeSelect, DueDatePicker, PrioritySelect, ProjectStatusSelect, TeamSelect } from "@/components/tasks/fields";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status";
import { useToast } from "@/components/ui/toast";
import { useNow } from "@/lib/hooks";
import { ASSET_STATUSES, type ProjectPatch } from "@/lib/types";
import { deadlinePaused, errorMessage, STATUS_META, timeAgo, withDateOrder } from "@/lib/utils";

/** Starter outline for an empty brief (also used by the Projects details panel). */
export const BRIEF_TEMPLATE = `Objective
—

Audience
—

Deliverables & sizes
—

Key message / copy
—

Brand notes (colours, type, do's & don'ts)
—

Timeline
—
`;

export function Brief() {
  const { project, assets, updateProject } = useProject();
  const { members } = useWorkspace();
  const now = useNow();
  const toast = useToast();
  const [draft, setDraft] = useState(project?.brief ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const timer = useRef<number | undefined>(undefined);
  const lastSaved = useRef(project?.brief ?? "");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const schedule = (value: string) => {
    setDraft(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      if (value === lastSaved.current) return;
      setState("saving");
      try {
        await updateProject({ brief: value });
        lastSaved.current = value;
        setState("saved");
      } catch (error) {
        setState("idle");
        toast(errorMessage(error, "Couldn't save the brief"), "error");
      }
    }, 700);
  };

  const breakdown = useMemo(
    () => ASSET_STATUSES.map((status) => ({ status, count: assets.filter((a) => a.status === status).length })),
    [assets],
  );
  const approved = breakdown.find((b) => b.status === "approved")?.count ?? 0;

  if (!project) return null;

  const saveDetails = (patch: ProjectPatch) =>
    void updateProject(withDateOrder(project, patch)).catch((error) => toast(errorMessage(error, "Couldn't save that change"), "error"));

  return (
    <div className="min-h-[calc(100vh-11rem)] bg-notebook px-4 py-5 md:px-8 md:py-8">
      {/* minmax(0, …): a long link in the brief wraps instead of widening the page. */}
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
        <article className="min-w-0 rounded-xl border border-line bg-surface shadow-soft">
          <div className="flex items-center justify-between border-b border-line-soft px-6 py-3">
            <h2 className="flex items-center gap-2 text-[13px] font-medium text-muted">
              <FileText className="size-3.5" /> Project brief
            </h2>
            <span className="flex items-center gap-1.5 text-[11.5px] text-faint">
              {state === "saving" && (
                <>
                  <Loader2 className="size-3 animate-spin" /> Saving
                </>
              )}
              {state === "saved" && (
                <>
                  <Check className="size-3" /> Saved
                </>
              )}
            </span>
          </div>
          <textarea
            value={draft}
            onChange={(event) => schedule(event.target.value)}
            placeholder="Goals, audience, deliverables, deadlines, brand notes… Everything a reviewer needs to judge the work."
            className="field-sizing-content block min-h-[55vh] w-full resize-none bg-transparent px-6 py-5 text-[14px] leading-7 text-ink outline-none placeholder:text-faint"
          />
          {!draft.trim() && (
            <div className="border-t border-line-soft px-6 py-3">
              <Button size="sm" variant="soft" onClick={() => schedule(BRIEF_TEMPLATE)}>
                Start from a template
              </Button>
            </div>
          )}
        </article>

        <aside className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-4 shadow-soft">
            <h3 className="text-[12px] font-medium tracking-wide text-faint uppercase">Details</h3>
            <dl className="mt-3 grid grid-cols-[64px_1fr] items-center gap-x-2 gap-y-2.5 text-[12.5px]">
              <dt className="text-muted">Status</dt>
              <dd>
                <ProjectStatusSelect status={project.status} align="end" onChange={(status) => saveDetails({ status })} />
              </dd>
              <dt className="text-muted">Priority</dt>
              <dd>
                <PrioritySelect priority={project.priority} align="end" onChange={(priority) => saveDetails({ priority })} />
              </dd>
              <dt className="text-muted">Assignee</dt>
              <dd className="min-w-0">
                <AssigneeSelect
                  assigneeId={project.assignee_id}
                  members={members}
                  showName
                  align="end"
                  onChange={(assignee_id) => saveDetails({ assignee_id })}
                />
              </dd>
              <dt className="text-muted">Team</dt>
              <dd>
                <TeamSelect team={project.team} align="end" onChange={(team) => saveDetails({ team })} />
              </dd>
              <dt className="text-muted">Start</dt>
              <dd>
                <DueDatePicker
                  value={project.start_date}
                  now={now}
                  clearable
                  deadline={false}
                  placeholder="Start date"
                  onChange={(start_date) => saveDetails({ start_date })}
                />
              </dd>
              <dt className="text-muted">Due</dt>
              <dd>
                <DueDatePicker
                  value={project.due_date}
                  done={deadlinePaused(project.status)}
                  now={now}
                  clearable
                  onChange={(due_date) => saveDetails({ due_date })}
                />
              </dd>
            </dl>
            <Link
              href={`/projects?project=${project.id}`}
              className="mt-3 inline-flex items-center gap-1 rounded-md text-[12px] text-muted hover:text-ink hl"
            >
              See it in Projects <ArrowUpRight className="size-3" />
            </Link>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4 shadow-soft">
            <h3 className="text-[12px] font-medium tracking-wide text-faint uppercase">At a glance</h3>
            <p className="mt-3 text-[24px] font-semibold tracking-tight tabular-nums">
              {approved}
              <span className="text-[14px] font-normal text-muted"> / {assets.length} approved</span>
            </p>
            <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-line-soft">
              {breakdown.map(({ status, count }) =>
                count ? (
                  <div
                    key={status}
                    className={STATUS_META[status].dot}
                    style={{ width: `${(count / Math.max(1, assets.length)) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <ul className="mt-4 space-y-2">
              {breakdown.map(({ status, count }) => (
                <li key={status} className="flex items-center gap-2 text-[12.5px]">
                  <StatusDot status={status} className="size-2" />
                  <span className="text-muted">{STATUS_META[status].label}</span>
                  <span className="ml-auto tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4 text-[12.5px] text-muted shadow-soft">
            <div className="flex justify-between">
              <span>Created</span>
              <span className="text-ink">{new Date(project.created_at).toLocaleDateString()}</span>
            </div>
            <div className="mt-2 flex justify-between">
              <span>Last updated</span>
              <span className="text-ink">{timeAgo(project.updated_at)}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
