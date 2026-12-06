import { connection } from "next/server";
import type { ReactNode } from "react";
import { MemberProviders } from "@/components/providers/member";
import { SetupNotice } from "@/components/setup-notice";
import { AppShell } from "@/components/shell/app-shell";
import { isSupabaseConfigured } from "@/lib/env";
import { requireProfile } from "@/lib/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  await connection(); // per-user, never prerender
  if (!isSupabaseConfigured) return <SetupNotice />;
  const me = await requireProfile();
  return (
    <MemberProviders me={me}>
      <AppShell>{children}</AppShell>
    </MemberProviders>
  );
}
