import type { Metadata } from "next";
import { MemberTasks } from "@/components/tasks/member-tasks";
import { isProjectView } from "@/lib/types";

export const metadata: Metadata = { title: "Projects" };

/** Every project as a list, board, timeline, calendar or gallery. ?project= opens one's details; ?view= picks the view. */
export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ project?: string; view?: string }> }) {
  const { project, view } = await searchParams;
  return <MemberTasks initialOpen={project ?? null} initialView={isProjectView(view) ? view : undefined} />;
}
