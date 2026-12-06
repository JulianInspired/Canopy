import { connection } from "next/server";
import { redirect } from "next/navigation";
import { SetupNotice } from "@/components/setup-notice";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServer } from "@/lib/supabase/server";

export default async function Home() {
  await connection();
  if (!isSupabaseConfigured) return <SetupNotice />;
  const supabase = await createSupabaseServer();
  const { data } = await supabase.auth.getClaims();
  redirect(data?.claims?.sub ? "/dashboard" : "/login");
}
