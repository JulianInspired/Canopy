import type { ReactNode } from "react";
import { ProjectProvider } from "@/components/providers/project";

export default async function ProofProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ProjectProvider projectId={id}>{children}</ProjectProvider>;
}
