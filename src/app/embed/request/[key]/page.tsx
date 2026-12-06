import type { Metadata } from "next";
import { connection } from "next/server";
import { GlassScene, RequestForm } from "@/components/requests/request-form";
import { requestChannels } from "@/lib/request-delivery";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Design request", robots: { index: false, follow: false } };

/**
 * The public Request form, for other sites to embed in an iframe. The key in
 * the address is the workspace's private request key: anyone with it can send
 * a request, and an owner can reset it from the Requests page.
 */
export default async function EmbedRequestPage({ params }: { params: Promise<{ key: string }> }) {
  await connection();
  const { key } = await params;
  const admin = getSupabaseAdmin();
  const { data: workspace } =
    admin && /^[a-f0-9]{32,128}$/i.test(key)
      ? await admin.from("workspaces").select("name").eq("request_key", key).maybeSingle()
      : { data: null };

  if (!workspace) {
    return (
      <GlassScene className="min-h-dvh">
        <div className="flex min-h-dvh items-center justify-center p-6">
          <div className="glass-card glass-rise w-full max-w-[420px] px-8 py-10 text-center">
            <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-ink">This request link isn&rsquo;t active</h1>
            <p className="mt-2 text-[14px] leading-relaxed text-ink/60">
              Ask the design team for the current link.
            </p>
          </div>
        </div>
      </GlassScene>
    );
  }

  return <RequestForm mode="embed" embedKey={key} workspace={{ name: workspace.name as string }} channels={requestChannels()} />;
}
