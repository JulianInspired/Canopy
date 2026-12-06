import type { Project, ProjectPatch } from "@/lib/types";
import type { UndoStep } from "./undo";

/** Everything a project edit can change, including the sidebar's folder and order. */
export type ProjectFields = ProjectPatch & Partial<Pick<Project, "folder_id" | "position">>;

const FIELD_NAME: Record<keyof ProjectFields, string> = {
  name: "name",
  description: "description",
  brief: "brief",
  status: "status",
  priority: "priority",
  start_date: "dates",
  due_date: "dates",
  assignee_id: "assignee",
  team: "team",
  folder_id: "folder",
  position: "order",
};

/**
 * An undo step for a project edit, or null when there's nothing to undo.
 * The brief is left out: it's typed text, with the browser's own undo.
 * `apply` writes fields without recording a new step.
 */
export function projectChangeStep(
  project: Project | undefined,
  patch: ProjectFields,
  apply: (fields: ProjectFields) => unknown,
): UndoStep | null {
  if (!project) return null;
  const keys = (Object.keys(patch) as (keyof ProjectFields)[]).filter((k) => k !== "brief" && patch[k] !== project[k]);
  if (keys.length === 0) return null;
  const before = Object.fromEntries(keys.map((k) => [k, project[k]])) as ProjectFields;
  const after = Object.fromEntries(keys.map((k) => [k, patch[k]])) as ProjectFields;

  const names = [...new Set(keys.map((k) => FIELD_NAME[k]))];
  const label = keys.includes("position")
    ? `moving “${project.name}” in the sidebar`
    : `changing the ${names.length > 2 ? "details" : names.join(" and ")} of “${project.name}”`;

  return { label, undo: () => apply(before), redo: () => apply(after) };
}
