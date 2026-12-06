import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DemoProof } from "@/components/demo/demo-proof";

export const metadata: Metadata = { title: "Demo", robots: { index: false } };

/** Sample data preview of the proofing UI. Dev-only unless NEXT_PUBLIC_ENABLE_DEMO=1. */
export default function DemoPage() {
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_ENABLE_DEMO !== "1") notFound();
  return <DemoProof />;
}
