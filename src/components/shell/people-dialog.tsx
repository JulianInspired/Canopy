"use client";

import { Check, Link2, Mail, UserMinus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { memberName } from "@/components/tasks/fields";
import { Avatar } from "@/components/ui/avatar";
import { Button, IconButton } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialogs";
import { inputClass, Spinner } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { copyText } from "@/lib/clipboard";
import { cancelInvite, inviteToWorkspace, listInvites, listMembers, removeMember } from "@/lib/data";
import { canopyLink, gmailDraftUrl, inviteMessage, isLocalLink, type InviteEmailResponse } from "@/lib/invite-message";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { InviteResult, Member, Workspace, WorkspaceInvite, WorkspaceRole } from "@/lib/types";
import { cn, errorMessage, timeAgo } from "@/lib/utils";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Title and explainer for the people list, shared by the sidebar's dialog and the top-right popover. */
export function peopleCopy(workspace: Workspace | null, owner: boolean) {
  return owner
    ? {
        title: "Invite to Collab",
        description: "Anyone who has signed in to Canopy before joins right away. Everyone else joins the first time they sign in with Google.",
      }
    : {
        title: "People",
        description: `Everyone in ${workspace?.name ?? "this workspace"}. Only owners can invite or remove people.`,
      };
}

/**
 * Invite to Collab: who's in the workspace. Owners also invite people (migration 012), who are then
 * emailed by Canopy when Resend is set up, or else from a Gmail draft. Owners cancel invites and remove members.
 * Opened from the workspace switcher; the icon next to your photo opens the same list as a popover (account-menu.tsx).
 */
export function PeopleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const owner = workspace?.role === "owner";
  const copy = peopleCopy(workspace, owner);
  return (
    <Modal open={open} onClose={onClose} size="lg" title={copy.title} description={copy.description}>
      {/* Mounted only while open, so it always starts from fresh data. */}
      {workspace && <People workspace={workspace} owner={owner} />}
    </Modal>
  );
}

/** The invite form (owners), pending invites (owners) and members. Loads fresh data each time it mounts. */
export function People({ workspace, owner }: { workspace: Workspace; owner: boolean }) {
  const db = getSupabaseBrowser();
  const ws = useWorkspace();
  const toast = useToast();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  /** Set when invites can't load, usually because migration 012 hasn't run. */
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);

  const load = useCallback(async () => {
    const [m, i] = await Promise.allSettled([
      listMembers(db, workspace.id),
      owner ? listInvites(db, workspace.id) : Promise.resolve([] as WorkspaceInvite[]),
    ]);
    if (m.status === "fulfilled") setMembers(m.value);
    else {
      setMembers([]);
      toast(errorMessage(m.reason), "error");
    }
    setInvites(i.status === "fulfilled" ? i.value : []);
    setInviteError(i.status === "rejected" ? errorMessage(i.reason) : null);
  }, [db, owner, toast, workspace.id]);

  useEffect(() => {
    // Async fetch; state is set after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Emails still invited or in the workspace, so the Gmail reminder drops anyone cancelled or removed. */
  const current = useMemo(
    () => (members ? new Set([...invites.map((i) => i.email), ...members.map((m) => m.profile.email?.toLowerCase() ?? "")]) : null),
    [invites, members],
  );

  /** Reload here, and the member list the rest of the app uses (assignee pickers). */
  const changed = async () => {
    await load();
    void ws.refresh().catch(() => {});
  };

  return (
    <>
      {owner &&
        (inviteError ? (
          <Notice>
            {inviteError}
            {/migration 012/.test(inviteError) && ". Run it in the Supabase SQL editor, then reload."}
          </Notice>
        ) : (
          <InviteForm workspace={workspace} current={current} onInvited={changed} />
        ))}

      {members === null ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <>
          {owner && invites.length > 0 && (
            <Section title="Invited" count={invites.length}>
              {invites.map((invite) => (
                <Row
                  key={invite.id}
                  avatar={
                    <span className="flex size-7 items-center justify-center rounded-full bg-hover text-muted">
                      <Mail className="size-3.5" />
                    </span>
                  }
                  title={invite.email}
                  subtitle={`Invited ${timeAgo(invite.created_at)} · joins when they sign in`}
                  role={invite.role}
                  action={
                    <IconButton
                      label={`Cancel invite for ${invite.email}`}
                      size="sm"
                      onClick={async () => {
                        setInvites((list) => list.filter((i) => i.id !== invite.id));
                        try {
                          await cancelInvite(db, invite.id);
                          toast("Invite cancelled");
                        } catch (error) {
                          toast(errorMessage(error), "error");
                          void load();
                        }
                      }}
                    >
                      <X className="size-3.5" />
                    </IconButton>
                  }
                />
              ))}
            </Section>
          )}

          <Section title="Members" count={members.length}>
            {members.map((member) => {
              const me = member.user_id === ws.me.id;
              return (
                <Row
                  key={member.user_id}
                  avatar={<Avatar profile={member.profile} size={28} />}
                  title={
                    <>
                      {memberName(member)}
                      {me && <span className="ml-1.5 font-normal text-faint">You</span>}
                    </>
                  }
                  subtitle={member.profile.full_name ? (member.profile.email ?? undefined) : undefined}
                  role={member.role}
                  action={
                    owner &&
                    !me && (
                      <IconButton label={`Remove ${memberName(member)}`} size="sm" onClick={() => setRemoving(member)}>
                        <UserMinus className="size-3.5" />
                      </IconButton>
                    )
                  }
                />
              );
            })}
          </Section>
        </>
      )}

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing ? memberName(removing) : ""}?`}
        description={
          <>
            They lose access to every project in {workspace.name}. Their comments and approvals stay. Invite them again to bring
            them back.
          </>
        }
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!removing) return;
          await removeMember(db, workspace.id, removing.user_id);
          toast(`Removed ${memberName(removing)}`);
          await changed();
        }}
      />
    </>
  );
}

/** People to tell by email because Canopy couldn't send it itself. */
interface PendingEmail {
  to: string[];
  status: "not_configured" | "local" | "failed";
  error?: string;
}

/** Asks the server to email the people just invited; anything but "sent" means offer a Gmail draft. */
async function emailInvites(workspaceId: string, emails: string[]): Promise<InviteEmailResponse> {
  try {
    const response = await fetch("/api/invites/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspace_id: workspaceId, emails }),
    });
    return (await response.json()) as InviteEmailResponse;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Couldn't reach Canopy's server") };
  }
}

function InviteForm({
  workspace,
  current,
  onInvited,
}: {
  workspace: Workspace;
  current: Set<string> | null;
  onInvited: () => Promise<void>;
}) {
  const db = getSupabaseBrowser();
  const { me } = useWorkspace();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("member");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<PendingEmail | null>(null);
  // The browser's address isn't known while rendering on the server; this form only mounts in the open dialog.
  const link = canopyLink(typeof window === "undefined" ? "" : window.location.origin);
  const local = isLocalLink(link);
  const remind = pending?.to.filter((e) => !current || current.has(e)) ?? [];

  const submit = async () => {
    const emails = [...new Set(draft.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) return toast(`${bad} isn't an email address`, "error");
    if (!emails.length || busy) return;
    setBusy(true);
    setPending(null);
    try {
      const results = await inviteToWorkspace(db, workspace.id, emails, role);
      const to = results.filter((r) => r.result !== "member").map((r) => r.email);
      const email = to.length ? await emailInvites(workspace.id, to) : null;
      const sent = email?.ok && email.status === "sent";
      toast(`${inviteSummary(results, workspace.name)}${sent ? ". Email sent" : ""}`, "success");
      setDraft("");
      await onInvited();
      if (email && !sent) {
        setPending({
          to,
          status: email.ok && email.status !== "sent" ? email.status : "failed",
          error: email.ok ? (email.status === "failed" ? email.error : undefined) : email.error,
        });
      }
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const openDraft = (to: string[]) => {
    const message = inviteMessage({ inviter: me.full_name?.trim() || me.email || "A coworker", workspaceName: workspace.name, link });
    window.open(gmailDraftUrl(to, message, me.email), "_blank", "noopener,noreferrer");
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex gap-2">
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="name@company.com"
          aria-label="Emails to invite"
          className={cn(inputClass, "min-w-0 flex-1")}
        />
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as WorkspaceRole)}
          aria-label="Role"
          title={role === "owner" ? "Owners can also invite and remove people" : "Members can do everything except manage people"}
          className="rounded-lg border border-line bg-surface px-2.5 text-[13px]"
        >
          <option value="member">Member</option>
          <option value="owner">Owner</option>
        </select>
        <Button type="submit" variant="primary" loading={busy} disabled={!draft.trim()}>
          Invite
        </Button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-[11.5px] text-faint">
        <span>Separate several emails with commas. Each person gets an email with the link to join.</span>
        <button
          type="button"
          onClick={async () => {
            await copyText(link);
            setCopied(true);
            toast("Link copied", "success");
            window.setTimeout(() => setCopied(false), 1600);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-muted hover:text-ink hl"
        >
          {copied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
          Copy link
        </button>
      </div>

      {local && (
        <p className="mt-3 rounded-lg border border-status-changes/40 bg-status-changes-soft px-3 py-2 text-[12px] text-status-changes-ink">
          Canopy only runs on this computer for now, so the link ({link.replace(/\/$/, "")}) won&rsquo;t open for anyone else until
          it&rsquo;s hosted.
        </p>
      )}

      {pending && remind.length > 0 && (
        <div className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5">
          <Mail className="size-4 shrink-0 text-muted" />
          <p className="min-w-0 flex-1 text-[12.5px] text-muted" title={pending.error}>
            {pending.status === "failed" ? "Canopy’s email didn’t send. " : "Canopy can’t send email yet. "}
            Let {remind.length === 1 ? remind[0] : `these ${remind.length} people`} know from Gmail.
          </p>
          <Button size="sm" variant="primary" onClick={() => openDraft(remind)}>
            Email in Gmail
          </Button>
          <IconButton label="Dismiss" size="sm" onClick={() => setPending(null)}>
            <X className="size-3.5" />
          </IconButton>
        </div>
      )}
    </form>
  );
}

/** "Mia joined Design Studio", or "2 joined, 1 invited" for several. */
function inviteSummary(results: InviteResult[], workspaceName: string): string {
  if (results.length === 1) {
    const [{ email, result }] = results;
    if (result === "added") return `${email} joined ${workspaceName}`;
    if (result === "invited") return `Invited ${email}`;
    return `${email} is already in ${workspaceName}`;
  }
  const count = (kind: InviteResult["result"]) => results.filter((r) => r.result === kind).length;
  return [
    count("added") && `${count("added")} joined`,
    count("invited") && `${count("invited")} invited`,
    count("member") && `${count("member")} already in`,
  ]
    .filter(Boolean)
    .join(", ");
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="mt-5 first:mt-0">
      <h3 className="mb-2 text-[11px] font-medium tracking-wide text-faint uppercase">
        {title} · {count}
      </h3>
      <ul className="divide-y divide-line-soft rounded-xl border border-line">{children}</ul>
    </section>
  );
}

function Row({
  avatar,
  title,
  subtitle,
  role,
  action,
}: {
  avatar: ReactNode;
  title: ReactNode;
  subtitle?: string;
  role: WorkspaceRole;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      {avatar}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">{title}</p>
        {subtitle && <p className="truncate text-[11.5px] text-faint">{subtitle}</p>}
      </div>
      {role === "owner" && <span className="rounded-full bg-hover px-2 py-0.5 text-[11px] font-medium text-muted">Owner</span>}
      {action || <span className="size-7 shrink-0" />}
    </li>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-line bg-canvas px-3 py-2.5 text-[12.5px] text-muted">{children}</p>;
}
