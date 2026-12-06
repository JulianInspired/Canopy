"use client";

import { Check, Copy, Globe, Link2, Lock, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { copyText } from "@/lib/clipboard";
import { createShareLink, listShareLinks, updateShareLink } from "@/lib/data";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { SharePermission, ShareLink } from "@/lib/types";
import { cn, errorMessage, PERMISSION_LABEL } from "@/lib/utils";

const PERMISSIONS: Array<{ value: SharePermission; hint: string }> = [
  { value: "view", hint: "Browse, zoom and copy images" },
  { value: "comment", hint: "Drop pins and reply" },
  { value: "approve", hint: "Comment, plus approve or request changes" },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function shareUrl(token: string, query?: Record<string, string>) {
  const url = new URL(`/share/${token}`, window.location.origin);
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  /** When set, the dialog can also create links scoped to this one creative. */
  asset?: { id: string; title: string } | null;
}

export function ShareDialog({ open, onClose, ...props }: ShareDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Share for review"
      description="Anyone with a link can view right away. Leaving feedback asks them to continue with Google, so every pin and approval carries a real name."
    >
      {/* Mounted only while open, so it always starts from fresh data. */}
      <ShareLinks {...props} />
    </Modal>
  );
}

function ShareLinks({ projectId, projectName, asset }: Omit<ShareDialogProps, "open" | "onClose">) {
  const db = getSupabaseBrowser();
  const toast = useToast();
  const [scope, setScope] = useState<"project" | "asset">(asset ? "asset" : "project");
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setLinks(await listShareLinks(db, projectId));
    } catch (error) {
      toast(errorMessage(error), "error");
      setLinks([]);
    }
  }, [db, projectId, toast]);

  useEffect(() => {
    // Async fetch; state is set after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const scoped = (links ?? []).filter(
    (l) => l.is_active && (scope === "asset" ? l.asset_id === asset?.id : l.asset_id === null),
  );

  const create = async () => {
    setCreating(true);
    try {
      const link = await createShareLink(db, {
        project_id: projectId,
        asset_id: scope === "asset" ? (asset?.id ?? null) : null,
        permission_level: "comment",
        restrict_to_emails: false,
        allowed_emails: [],
      });
      setLinks((current) => [link, ...(current ?? [])]);
      await copyText(shareUrl(link.share_token));
      toast("Link created and copied", "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setCreating(false);
    }
  };

  const patch = async (link: ShareLink, update: Partial<ShareLink>) => {
    setLinks((current) => (current ?? []).map((l) => (l.id === link.id ? { ...l, ...update } : l)));
    try {
      await updateShareLink(db, link.id, update);
    } catch (error) {
      toast(errorMessage(error), "error");
      void load();
    }
  };

  return (
    <>
      {asset && (
        <div className="mb-4 inline-flex rounded-lg bg-hover p-0.5 text-[12.5px] font-medium">
          {(["asset", "project"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setScope(value)}
              className={cn(
                "max-w-56 truncate rounded-md px-3 py-1 transition",
                scope === value ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink",
              )}
            >
              {value === "asset" ? `This canvas · ${asset.title}` : `Whole project · ${projectName}`}
            </button>
          ))}
        </div>
      )}

      {links === null ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-3">
          {scoped.length === 0 && (
            <div className="rounded-xl border border-dashed border-line bg-canvas px-4 py-6 text-center">
              <Link2 className="mx-auto size-5 text-faint" />
              <p className="mt-2 text-[13px] text-muted">
                No links yet for {scope === "asset" ? "this canvas" : "this project"}.
              </p>
            </div>
          )}
          {scoped.map((link) => (
            <LinkCard key={link.id} link={link} onPatch={(u) => patch(link, u)} />
          ))}
          <Button variant="secondary" icon={<Plus className="size-4" />} loading={creating} onClick={create} className="w-full">
            Create {scope === "asset" ? "canvas" : "project"} link
          </Button>
        </div>
      )}
    </>
  );
}

function LinkCard({ link, onPatch }: { link: ShareLink; onPatch: (update: Partial<ShareLink>) => Promise<void> }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const url = shareUrl(link.share_token);

  const addEmails = (raw: string) => {
    const candidates = raw
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const valid = candidates.filter((e) => EMAIL_RE.test(e) && !link.allowed_emails.includes(e));
    if (candidates.length && valid.length < candidates.length) toast("Skipped an invalid or duplicate email");
    if (valid.length) void onPatch({ allowed_emails: [...link.allowed_emails, ...valid] });
    setEmailDraft("");
  };

  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-soft">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line-soft bg-canvas px-3 py-2">
          {link.restrict_to_emails ? (
            <Lock className="size-3.5 shrink-0 text-muted" />
          ) : (
            <Globe className="size-3.5 shrink-0 text-muted" />
          )}
          <span className="truncate font-mono text-[12px] text-muted">{url.replace(/^https?:\/\//, "")}</span>
        </div>
        <Button
          variant="primary"
          icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          onClick={async () => {
            await copyText(url);
            setCopied(true);
            toast("Copied to clipboard", "success");
            window.setTimeout(() => setCopied(false), 1600);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-1.5">
        {PERMISSIONS.map((p) => (
          <button
            key={p.value}
            type="button"
            onClick={() => void onPatch({ permission_level: p.value })}
            className={cn(
              "rounded-lg border px-2.5 py-2 text-left transition",
              link.permission_level === p.value
                ? "border-ink bg-ink text-white"
                : "border-line text-ink hover:border-[#d8d4cb] hl",
            )}
          >
            <span className="block text-[12.5px] font-medium">{PERMISSION_LABEL[p.value]}</span>
            <span className={cn("mt-0.5 block text-[11px] leading-snug", link.permission_level === p.value ? "text-white/70" : "text-faint")}>
              {p.hint}
            </span>
          </button>
        ))}
      </div>

      <label className="mt-4 flex cursor-pointer items-center justify-between gap-3">
        <span>
          <span className="block text-[13px] font-medium">Only invited Google accounts</span>
          <span className="block text-[11.5px] text-faint">Viewers must sign in with an email on this list.</span>
        </span>
        <Toggle checked={link.restrict_to_emails} onChange={(checked) => void onPatch({ restrict_to_emails: checked })} />
      </label>

      {link.restrict_to_emails && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-canvas p-2">
          {link.allowed_emails.map((email) => (
            <span key={email} className="inline-flex items-center gap-1 rounded-full bg-surface py-0.5 pr-1 pl-2.5 text-[12px] shadow-soft ring-1 ring-line">
              {email}
              <button
                type="button"
                aria-label={`Remove ${email}`}
                onClick={() => void onPatch({ allowed_emails: link.allowed_emails.filter((e) => e !== email) })}
                className="rounded-full p-0.5 text-faint hover:text-ink hl"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            value={emailDraft}
            onChange={(e) => setEmailDraft(e.target.value)}
            onKeyDown={(e) => {
              if (["Enter", ",", " ", "Tab"].includes(e.key) && emailDraft.trim()) {
                e.preventDefault();
                addEmails(emailDraft);
              }
              if (e.key === "Backspace" && !emailDraft && link.allowed_emails.length) {
                void onPatch({ allowed_emails: link.allowed_emails.slice(0, -1) });
              }
            }}
            onBlur={() => emailDraft.trim() && addEmails(emailDraft)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/[\s,;]/.test(text)) {
                e.preventDefault();
                addEmails(text);
              }
            }}
            placeholder={link.allowed_emails.length ? "Add another…" : "client@company.com"}
            className="min-w-40 flex-1 bg-transparent px-1 py-0.5 text-[12.5px] outline-none placeholder:text-faint"
          />
        </div>
      )}

      <div className="mt-4 flex items-center justify-between border-t border-line-soft pt-3">
        <span className="text-[11.5px] text-faint">Created {new Date(link.created_at).toLocaleDateString()}</span>
        <button
          type="button"
          onClick={() => void onPatch({ is_active: false })}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted transition hover:bg-danger-soft hover:text-danger"
        >
          <Trash2 className="size-3.5" /> Disable link
        </button>
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition-colors",
        checked ? "bg-ink" : "bg-[#dcd9d1]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform",
          checked && "translate-x-4",
        )}
      />
    </button>
  );
}
