import { connection } from "next/server";
import type { ReactNode } from "react";
import { MemberProviders } from "@/components/providers/member";
import { SetupNotice } from "@/components/setup-notice";
import { isSupabaseConfigured } from "@/lib/env";
import { requireProfile } from "@/lib/session";

/** Full-screen proofing routes: member-only, no sidebar. */
export default async function ProofLayout({ children }: { children: ReactNode }) {
  await connection(); // per-user, never prerender
  if (!isSupabaseConfigured) return <SetupNotice />;
  const me = await requireProfile();
  return <MemberProviders me={me}>{children}</MemberProviders>;
}
