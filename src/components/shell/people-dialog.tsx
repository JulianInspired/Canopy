"use client";

import { Check, Link2, Mail, UserMinus, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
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
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { InviteResult, Member, Workspace, WorkspaceInvite, WorkspaceRole } from "@/lib/types";
import { cn, errorMessage, timeAgo } from "@/lib/utils";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Who's in the workspace. Owners also invite people, cancel invites and remove members (migration 012). */
export function PeopleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const owner = workspace?.role === "owner";
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={owner ? "Invite people" : "People"}
      description={
        owner
          ? "Anyone who has signed in to Canopy before joins right away. Everyone else joins the first time they sign in with Google."
          : `Everyone in ${workspace?.name ?? "this workspace"}. Only owners can invite or remove people.`
      }
    >
      {/* Mounted only while open, so it always starts from fresh data. */}
      {workspace && <People workspace={workspace} owner={owner} />}
    </Modal>
  );
}

function People({ workspace, owner }: { workspace: Workspace; owner: boolean }) {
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
          <InviteForm workspace={workspace} onInvited={changed} />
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

function InviteForm({ workspace, onInvited }: { workspace: Workspace; onInvited: () => Promise<void> }) {
  const db = getSupabaseBrowser();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("member");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const submit = async () => {
    const emails = [...new Set(draft.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) return toast(`${bad} isn't an email address`, "error");
    if (!emails.length || busy) return;
    setBusy(true);
    try {
      const results = await inviteToWorkspace(db, workspace.id, emails, role);
      toast(inviteSummary(results, workspace.name), "success");
      setDraft("");
      await onInvited();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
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
        <span>Separate several emails with commas. Canopy doesn&rsquo;t email them, so send them the link.</span>
        <button
          type="button"
          onClick={async () => {
            await copyText(new URL("/login", window.location.origin).toString());
            setCopied(true);
            toast("Sign-in link copied", "success");
            window.setTimeout(() => setCopied(false), 1600);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-muted hover:text-ink hl"
        >
          {copied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
          Copy sign-in link
        </button>
      </div>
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
    <section className="mt-5">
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
