import { connection } from "next/server";
import type { Metadata } from "next";
import { GoogleButton } from "@/components/google-button";
import { SetupNotice } from "@/components/setup-notice";
import { Logo } from "@/components/shell/logo";
import { isSupabaseConfigured } from "@/lib/env";
import { safeNextPath } from "@/lib/utils";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  await connection();
  if (!isSupabaseConfigured) return <SetupNotice />;
  const { next, error } = await searchParams;

  return (
    <main className="relative flex min-h-full items-center justify-center overflow-hidden bg-notebook p-6">
      {/* A few pinned "proof sheets" floating on the notebook. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block">
        <div className="absolute top-[14%] left-[9%] h-44 w-36 -rotate-6 rounded-lg border border-line bg-surface shadow-lift">
          <div className="m-3 h-24 rounded bg-[#efe9df]" />
          <div className="mx-3 h-2 w-16 rounded bg-line" />
          <span className="absolute top-8 left-14 flex size-5 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-white ring-2 ring-white">1</span>
        </div>
        <div className="absolute right-[10%] bottom-[16%] h-40 w-52 rotate-3 rounded-lg border border-line bg-surface shadow-lift">
          <div className="m-3 h-24 rounded bg-[#e6ebe6]" />
          <div className="mx-3 h-2 w-24 rounded bg-line" />
          <span className="absolute top-12 right-12 flex size-5 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-white ring-2 ring-white">2</span>
        </div>
      </div>

      <div className="relative w-full max-w-sm animate-slide-up rounded-2xl border border-line bg-surface/95 p-8 shadow-pop backdrop-blur">
        <Logo />
        <h1 className="mt-8 text-[22px] leading-tight font-semibold tracking-tight">Review creative work, calmly.</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          Share designs, collect pinned feedback and get approvals — all in one quiet studio.
        </p>
        <GoogleButton next={safeNextPath(next)} className="mt-8" />
        {error && (
          <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[12px] text-danger">
            Sign-in didn&apos;t complete. Please try again.
          </p>
        )}
        <p className="mt-6 text-center text-[11.5px] text-faint">Your Google name and photo appear on your feedback.</p>
      </div>
    </main>
  );
}
