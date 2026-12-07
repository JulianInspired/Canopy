import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ProjectFrame } from "@/components/project/project-frame";
import { ProjectProvider } from "@/components/providers/project";
import { projectTitle } from "@/lib/page-titles";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return projectTitle(id);
}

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
