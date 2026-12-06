import { MemberProof } from "@/components/proof/member-proof";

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
