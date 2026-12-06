import type { Metadata } from "next";
import { connection } from "next/server";
import { RequestForm } from "@/components/requests/request-form";
import { SetupNotice } from "@/components/setup-notice";
import { listWorkspaces } from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/env";
import { requestChannels } from "@/lib/request-delivery";
import { requireProfile } from "@/lib/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PROJECT_TEAMS, type ProjectTeam } from "@/lib/types";

export const metadata: Metadata = { title: "New request" };

/**
 * The Request form for members. Canopy shows it in a pop-up (`?in=panel`),
 * and it also works as a page of its own.
 */
export default async function RequestPage({
  searchParams,
}: {
  searchParams: Promise<{ in?: string; workspace?: string; team?: string }>;
}) {
  await connection();
  if (!isSupabaseConfigured) return <SetupNotice />;
  const params = await searchParams;
  const me = await requireProfile("/request");
  const workspaces = await listWorkspaces(await createSupabaseServer());
  const workspace = workspaces.find((w) => w.id === params.workspace) ?? workspaces[0];
  const team = PROJECT_TEAMS.includes(params.team as ProjectTeam) ? (params.team as ProjectTeam) : null;

  if (!workspace) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6 text-center text-[14px] text-muted">
        You&rsquo;re not in a workspace yet, so there&rsquo;s no one to send a request to.
      </main>
    );
  }

  return (
    <RequestForm
      mode={params.in === "panel" ? "panel" : "page"}
      workspace={{ id: workspace.id, name: workspace.name }}
      requester={{ name: me.full_name?.trim() || me.email || "You", avatarUrl: me.avatar_url }}
      channels={requestChannels()}
      defaultTeam={team}
    />
  );
}
