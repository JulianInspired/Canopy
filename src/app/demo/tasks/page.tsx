import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DemoTasks } from "@/components/demo/demo-tasks";

export const metadata: Metadata = { title: "Projects demo", robots: { index: false } };

/** Sample data preview of the Projects page. Dev-only unless NEXT_PUBLIC_ENABLE_DEMO=1. */
export default function DemoTasksPage() {
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_ENABLE_DEMO !== "1") notFound();
  return <DemoTasks />;
}
