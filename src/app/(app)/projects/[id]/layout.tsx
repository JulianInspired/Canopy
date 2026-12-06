import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/project/project-frame";
import { ProjectProvider } from "@/components/providers/project";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ProjectProvider projectId={id}>
      <ProjectFrame>{children}</ProjectFrame>
    </ProjectProvider>
  );
}
