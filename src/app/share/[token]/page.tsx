import type { Metadata } from "next";
import { Suspense } from "react";
import { SetupNotice } from "@/components/setup-notice";
import { ShareView } from "@/components/share/share-view";
import { PageLoader } from "@/components/ui/misc";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata: Metadata = {
  title: "Shared for review",
  robots: { index: false, follow: false },
};

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  if (!isSupabaseConfigured) return <SetupNotice />;
  const { token } = await params;
  return (
    <Suspense fallback={<PageLoader label="Opening" />}>
      <ShareView token={token} />
    </Suspense>
  );
}
