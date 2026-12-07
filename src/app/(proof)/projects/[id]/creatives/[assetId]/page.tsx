import type { Metadata } from "next";
import { MemberProof } from "@/components/proof/member-proof";
import { canvasTitle } from "@/lib/page-titles";

export async function generateMetadata({ params }: { params: Promise<{ id: string; assetId: string }> }): Promise<Metadata> {
  const { assetId } = await params;
  return canvasTitle(assetId);
}

export default async function CreativePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; assetId: string }>;
  searchParams: Promise<{ pin?: string; v?: string }>;
}) {
  const [{ assetId }, { pin, v }] = await Promise.all([params, searchParams]);
  return <MemberProof assetId={assetId} initialPinId={pin ?? null} initialVersionId={v ?? null} />;
}
