import type { Metadata } from "next";
import { MemberTasks } from "@/components/tasks/member-tasks";

export const metadata: Metadata = { title: "Tasks" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const { project } = await searchParams;
  return <MemberTasks initialOpen={project ?? null} />;
}
