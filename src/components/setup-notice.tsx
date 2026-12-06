import { Logo } from "@/components/shell/logo";

/** Shown when the Supabase env vars are missing, instead of crashing. */
export function SetupNotice() {
  return (
    <main className="flex min-h-full items-center justify-center bg-notebook p-6">
      <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-8 shadow-lift">
        <Logo />
        <h1 className="mt-6 text-lg font-semibold tracking-tight">Connect Supabase to get started</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          Copy <code className="rounded bg-hover px-1 py-0.5 text-[12px]">.env.example</code> to{" "}
          <code className="rounded bg-hover px-1 py-0.5 text-[12px]">.env.local</code>, add your project URL and keys,
          run <code className="rounded bg-hover px-1 py-0.5 text-[12px]">supabase/schema.sql</code> in the SQL editor,
          then restart the dev server. The full checklist is in <strong>SETUP.md</strong>.
        </p>
      </div>
    </main>
  );
}
