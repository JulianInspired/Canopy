import type { Metadata } from "next";
import { RequestsInbox } from "@/components/requests/requests-inbox";

export const metadata: Metadata = { title: "Requests" };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ request?: string }> }) {
  const { request } = await searchParams;
  return <RequestsInbox focusId={request ?? null} />;
}
