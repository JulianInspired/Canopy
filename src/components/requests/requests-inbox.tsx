"use client";

import {
  ArrowUpRight,
  CalendarDays,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Hash,
  Inbox,
  Link2,
  Mail,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { TeamSelect } from "@/components/tasks/fields";
import { Avatar } from "@/components/ui/avatar";
import { Button, IconButton } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialogs";
import { Menu, MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { EmptyState, Field, inputClass, PageLoader } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { copyText } from "@/lib/clipboard";
import * as data from "@/lib/data";
import { useNow } from "@/lib/hooks";
import { REQUESTS_CHANGED_EVENT } from "@/lib/requests";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { DesignRequest, RequestStatus } from "@/lib/types";
import { cn, dueTone, errorMessage, formatDateTime, formatDue, TEAM_META, timeAgo } from "@/lib/utils";
import { AttachmentViewer, type ViewerImage } from "./attachment-viewer";
import { createReferencesCanvas } from "./references-canvas";
import { useRequestPanel } from "./request-panel";

type Tab = RequestStatus | "all";
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "new", label: "New" },
  { key: "accepted", label: "Accepted" },
  { key: "declined", label: "Declined" },
  { key: "all", label: "All" },
];

/** Before migration 008 the table doesn't exist yet. */
const isMissingTable = (error: unknown) => /requests|request_key/.test(errorMessage(error)) && /does not exist|schema cache/.test(errorMessage(error));

export function RequestsInbox({ focusId }: { focusId: string | null }) {
  const ws = useWorkspace();
  const db = getSupabaseBrowser();
  const toast = useToast();
  const now = useNow();
  const openRequest = useRequestPanel();
  const contextMenu = useContextMenu();
  const router = useRouter();
  const [requests, setRequests] = useState<DesignRequest[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [tab, setTab] = useState<Tab>("new");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focusId ? [focusId] : []));
  const [deleting, setDeleting] = useState<DesignRequest | null>(null);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** Signed links for reference images, by storage path. */
  const [urls, setUrls] = useState<Record<string, string>>({});
  const signed = useRef(new Set<string>());
  const [viewing, setViewing] = useState<{ images: ViewerImage[]; index: number } | null>(null);
  const workspaceId = ws.workspace?.id;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const list = (await data.listRequests(db, workspaceId)).map((r) => ({ ...r, attachments: r.attachments ?? [] }));
      setRequests(list);
      setLoadError(null);
      // Sign only images we don't have links for yet, so thumbnails don't reload.
      const missing = list.flatMap((r) => r.attachments.map((a) => a.path)).filter((p) => !signed.current.has(p));
      if (missing.length) {
        missing.forEach((p) => signed.current.add(p));
        data
          .signRequestFiles(db, missing)
          .then((links) => setUrls((current) => ({ ...current, ...links })))
          .catch(() => missing.forEach((p) => signed.current.delete(p)));
      }
    } catch (error) {
      setLoadError(error);
      setRequests([]);
    }
  }, [db, workspaceId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount and when the workspace changes
    void load();
    const refresh = () => void load();
    window.addEventListener(REQUESTS_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(REQUESTS_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  // A link to one request (from Slack or email) opens its tab and scrolls to it.
  const focused = requests?.find((r) => r.id === focusId);
  useEffect(() => {
    if (!focused) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follow the link once the list arrives
    setTab(focused.status);
    requestAnimationFrame(() => document.getElementById(`request-${focused.id}`)?.scrollIntoView({ block: "center" }));
  }, [focused]);

  // With a team picked, show its requests plus any nobody has sorted yet.
  const forTeam = useMemo(
    () => (requests ?? []).filter((r) => !ws.team || !r.team || r.team === ws.team),
    [requests, ws.team],
  );
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { new: 0, accepted: 0, declined: 0, all: forTeam.length };
    forTeam.forEach((r) => c[r.status]++);
    return c;
  }, [forTeam]);
  const shown = tab === "all" ? forTeam : forTeam.filter((r) => r.status === tab);

  const changed = () => window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));

  const patch = async (request: DesignRequest, fields: Partial<Pick<DesignRequest, "status" | "project_id" | "team">>) => {
    const previous = requests;
    setRequests((list) => list?.map((r) => (r.id === request.id ? { ...r, ...fields } : r)) ?? null);
    try {
      await data.updateRequest(db, request.id, fields);
      changed();
    } catch (error) {
      setRequests(previous);
      toast(errorMessage(error, "Couldn't update the request"), "error");
    }
  };

  const accept = async (request: DesignRequest) => {
    setBusy(request.id);
    try {
      const from = request.requester_name || request.requester_email || "someone";
      const asked = new Date(request.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      const project = await ws.createProject(request.title, null, {
        ...(request.team ? { team: request.team } : {}),
        status: "not_started",
        due_date: request.needed_by,
        brief: [`Requested by ${from} on ${asked}.`, request.details].filter(Boolean).join("\n\n"),
      });
      await patch(request, { status: "accepted", project_id: project.id });
      let references = "";
      if (request.attachments.length) {
        try {
          await createReferencesCanvas(db, { workspaceId: project.workspace_id, projectId: project.id }, request.attachments);
          references = " Its reference images are on the References canvas.";
        } catch (error) {
          toast(errorMessage(error, "The project was made, but its reference images couldn't be copied"), "error");
        }
      }
      toast(`Accepted. “${project.name}” is now a project.${references}`, "success");
    } catch (error) {
      toast(errorMessage(error, "Couldn't create the project"), "error");
    } finally {
      setBusy(null);
    }
  };

  const copyLink = async (request: DesignRequest) => {
    try {
      await copyText(`${window.location.origin}/requests?request=${request.id}`);
      toast("Link copied", "success");
    } catch (error) {
      toast(errorMessage(error, "Couldn't copy the link"), "error");
    }
  };

  const projectOf = (request: DesignRequest) => ws.projects.find((p) => p.id === request.project_id);

  const menuItems = (request: DesignRequest) => {
    const project = projectOf(request);
    return (
      <>
        {request.status === "new" && (
          <>
            <MenuItem icon={<Check className="size-3.5" />} onSelect={() => void accept(request)}>
              Accept as project
            </MenuItem>
            <MenuItem icon={<X className="size-3.5" />} onSelect={() => void patch(request, { status: "declined" })}>
              Decline
            </MenuItem>
          </>
        )}
        {project && (
          <MenuItem icon={<ArrowUpRight className="size-3.5" />} onSelect={() => router.push(`/projects/${project.id}`)}>
            Open project
          </MenuItem>
        )}
        {request.status !== "new" && (
          <MenuItem icon={<RotateCcw className="size-3.5" />} onSelect={() => void patch(request, { status: "new" })}>
            Move back to New
          </MenuItem>
        )}
        <MenuItem icon={<Link2 className="size-3.5" />} onSelect={() => void copyLink(request)}>
          Copy link
        </MenuItem>
        <MenuSeparator />
        <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => setDeleting(request)}>
          Delete request…
        </MenuItem>
      </>
    );
  };

  const missing = loadError && isMissingTable(loadError);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 md:px-8 md:py-10">
      <div className="absolute top-5 right-6 z-30">
        <AccountMenu />
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[12.5px] text-muted">
            {ws.workspace?.name}
            {ws.team && ` · ${TEAM_META[ws.team].label}`}
          </p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-tight md:text-[26px]">Requests</h1>
          <p className="mt-1 max-w-lg text-[13.5px] leading-relaxed text-muted">
            What people have asked the design team for. Accept one to turn it into a project.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button icon={<Code2 className="size-4" />} onClick={() => setEmbedOpen(true)} disabled={!!missing} className="max-md:hidden">
            Embed form
          </Button>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={openRequest}>
            New request
          </Button>
        </div>
      </header>

      <div className="mt-8 flex flex-wrap gap-1.5" role="tablist" aria-label="Requests">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition",
              tab === t.key ? "bg-ink text-white" : "text-muted hover:text-ink hl",
            )}
          >
            {t.label}
            {counts[t.key] > 0 && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11px] tabular-nums",
                  tab === t.key ? "bg-white/20" : t.key === "new" ? "bg-inspired text-white" : "bg-hover",
                )}
              >
                {counts[t.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="mt-5">
        {requests === null ? (
          <PageLoader label="Loading requests" />
        ) : missing ? (
          <EmptyState
            icon={<Inbox className="size-5" />}
            title="Requests aren't switched on yet"
            description="Run migration 008 in the Supabase SQL editor, then reload this page."
          />
        ) : loadError ? (
          <EmptyState icon={<Inbox className="size-5" />} title="Couldn't load requests" description={errorMessage(loadError)} />
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<Inbox className="size-5" />}
            title={tab === "new" ? "No new requests" : tab === "all" ? "No requests yet" : `Nothing ${tab}`}
            description={
              tab === "new" || tab === "all"
                ? `When someone sends a request${ws.team ? ` for ${TEAM_META[ws.team].label}` : ""}, it shows up here.`
                : undefined
            }
            action={
              tab === "new" || tab === "all" ? (
                <Button icon={<Plus className="size-4" />} onClick={openRequest}>
                  New request
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {shown.map((r) => {
              const member = r.requester_id ? ws.members.find((m) => m.user_id === r.requester_id) : undefined;
              const project = projectOf(r);
              const open = expanded.has(r.id);
              const long = r.details.length > 180 || r.details.split("\n").length > 2;
              return (
                <li
                  key={r.id}
                  id={`request-${r.id}`}
                  onContextMenu={(event) => contextMenu.open(event, menuItems(r))}
                  className={cn(
                    "group rounded-xl border bg-surface p-4 shadow-soft transition-shadow hover:shadow-lift",
                    r.id === focusId ? "border-inspired/50 ring-3 ring-inspired-wash" : "border-line",
                    r.status === "declined" && "opacity-70",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <Avatar
                      profile={member?.profile ?? { full_name: r.requester_name || r.requester_email, avatar_url: null }}
                      size={32}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-muted">
                        <span className="font-medium text-ink">{r.requester_name || r.requester_email || "Someone"}</span>
                        {r.source === "embed" && (
                          <span className="rounded bg-hover px-1.5 py-px text-[10.5px] font-medium" title={r.requester_email ?? undefined}>
                            Embed
                          </span>
                        )}
                        <span aria-hidden>·</span>
                        <time dateTime={r.created_at} title={formatDateTime(r.created_at)}>
                          {timeAgo(r.created_at, now)}
                        </time>
                        {r.status !== "new" && (
                          <StatusTag status={r.status} />
                        )}
                      </div>
                      <h3 className="mt-1 text-[15px] leading-snug font-semibold tracking-tight">{r.title}</h3>
                      {r.details && (
                        <p className={cn("mt-1 text-[13px] leading-relaxed whitespace-pre-wrap text-muted", !open && "line-clamp-2")}>
                          {r.details}
                        </p>
                      )}
                      {r.details && long && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpanded((set) => {
                              const next = new Set(set);
                              if (next.has(r.id)) next.delete(r.id);
                              else next.add(r.id);
                              return next;
                            })
                          }
                          className="mt-1 text-[12px] font-medium text-ink/70 hover:text-ink"
                        >
                          {open ? "Show less" : "Show more"}
                        </button>
                      )}
                      {r.attachments.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {r.attachments.map((a, index) => (
                            <button
                              key={a.path}
                              type="button"
                              title={a.name}
                              aria-label={`View ${a.name}`}
                              onClick={() =>
                                setViewing({
                                  index,
                                  images: r.attachments.map((x) => ({ url: urls[x.path], name: x.name, width: x.width, height: x.height })),
                                })
                              }
                              className="size-16 overflow-hidden rounded-lg bg-hover ring-1 ring-line transition hover:ring-2 hover:ring-ink/25 focus-visible:ring-2 focus-visible:ring-ink/40"
                            >
                              {urls[a.path] && <img src={urls[a.path]} alt="" className="size-full object-cover" loading="lazy" />}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <TeamSelect team={r.team} onChange={(team) => void patch(r, { team })} />
                        {r.needed_by && (
                          <span className={cn("inline-flex items-center gap-1 text-[12.5px]", dueTone(r.needed_by, r.status !== "new", now))}>
                            <CalendarDays className="size-3.5" />
                            {formatDue(r.needed_by, now)}
                          </span>
                        )}
                        <DeliveryTag request={r} />

                        <div className="ml-auto flex items-center gap-1.5">
                          {r.status === "new" ? (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => void patch(r, { status: "declined" })}>
                                Decline
                              </Button>
                              <Button
                                size="sm"
                                variant="primary"
                                loading={busy === r.id}
                                icon={<Check className="size-3.5" />}
                                onClick={() => void accept(r)}
                              >
                                Accept
                              </Button>
                            </>
                          ) : project ? (
                            <Link
                              href={`/projects/${project.id}`}
                              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-ink hl"
                            >
                              {project.name}
                              <ArrowUpRight className="size-3.5 text-muted" />
                            </Link>
                          ) : null}
                          <Menu
                            trigger={(props) => (
                              <IconButton {...props} label="More" size="sm">
                                <MoreHorizontal className="size-4" />
                              </IconButton>
                            )}
                          >
                            {menuItems(r)}
                          </Menu>
                        </div>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {contextMenu.menu}
      {viewing && (
        <AttachmentViewer
          images={viewing.images}
          index={viewing.index}
          onIndex={(index) => setViewing((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewing(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete request?"
        description={`“${deleting?.title}”${deleting?.attachments.length ? " and its reference images" : ""} will be permanently deleted. A project made from it stays, with its own copies.`}
        confirmLabel="Delete request"
        onConfirm={async () => {
          if (!deleting) return;
          await data.deleteRequest(db, deleting);
          setRequests((list) => list?.filter((r) => r.id !== deleting.id) ?? null);
          changed();
        }}
      />
      {workspaceId && (
        <EmbedDialog
          open={embedOpen}
          onClose={() => setEmbedOpen(false)}
          workspaceId={workspaceId}
          isOwner={ws.workspace?.role === "owner"}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
function StatusTag({ status }: { status: RequestStatus }) {
  return (
    <span
      className={cn(
        "ml-1 rounded-full px-2 py-px text-[11px] font-semibold",
        status === "accepted" ? "bg-status-approved-soft text-status-approved-ink" : "bg-hover text-muted",
      )}
    >
      {status === "accepted" ? "Accepted" : "Declined"}
    </span>
  );
}

function DeliveryTag({ request }: { request: DesignRequest }) {
  const slack = request.channel === "slack";
  const icon = slack ? <Hash className="size-3.5" /> : <Mail className="size-3.5" />;
  const label = slack ? "Slack" : "Email";
  let text: ReactNode;
  let tone = "text-muted";
  let title: string | undefined;
  switch (request.delivery) {
    case "sent":
      text = slack ? "Sent to Slack" : "Emailed";
      break;
    case "failed":
      text = `${label} didn't send`;
      tone = "text-danger";
      title = request.delivery_error ?? undefined;
      break;
    case "not_configured":
      text = "Inbox only";
      tone = "text-faint";
      title = `${label} isn't connected, so only this inbox got it`;
      break;
    default:
      text = "Sending";
      tone = "text-faint";
  }
  return (
    <span className={cn("inline-flex items-center gap-1 text-[12.5px]", tone)} title={title}>
      {icon}
      {text}
    </span>
  );
}

function EmbedDialog({
  open,
  onClose,
  workspaceId,
  isOwner,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  isOwner: boolean;
}) {
  const db = getSupabaseBrowser();
  const toast = useToast();
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    data
      .getRequestKey(db, workspaceId)
      .then((k) => alive && setKey(k))
      .catch((e) => alive && setError(errorMessage(e, "Couldn't load the link")));
    return () => {
      alive = false;
    };
  }, [open, db, workspaceId]);

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = key ? `${origin}/embed/request/${key}` : "";
  const snippet = key
    ? `<iframe src="${url}" title="Design request" width="100%" height="780" style="border:0;border-radius:30px;max-width:560px" loading="lazy"></iframe>`
    : "";

  const copy = async (value: string, what: string) => {
    try {
      await copyText(value);
      toast(`${what} copied`, "success");
    } catch (e) {
      toast(errorMessage(e, "Couldn't copy"), "error");
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        title="Embed the request form"
        description="Put the form on another site, like the intranet. People there add their name and email, and their requests land here."
      >
        {error ? (
          <p className="text-[13px] text-danger">{error}</p>
        ) : !key ? (
          <PageLoader label="Loading link" />
        ) : (
          <div className="flex flex-col gap-4">
            <Field label="Link">
              <div className="flex gap-2">
                <input readOnly value={url} onFocus={(e) => e.target.select()} className={cn(inputClass, "font-mono text-[12px]")} />
                <Button icon={<Copy className="size-3.5" />} onClick={() => void copy(url, "Link")}>
                  Copy
                </Button>
              </div>
            </Field>
            <Field label="Embed code" hint="Paste it into any page that allows HTML.">
              <div className="relative">
                <textarea
                  readOnly
                  rows={4}
                  value={snippet}
                  onFocus={(e) => e.target.select()}
                  className={cn(inputClass, "resize-none pr-24 font-mono text-[12px] leading-relaxed")}
                />
                <Button size="sm" className="absolute top-2 right-2" icon={<Copy className="size-3.5" />} onClick={() => void copy(snippet, "Embed code")}>
                  Copy
                </Button>
              </div>
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-4">
              <a
                href={url}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink hover:underline"
              >
                <ExternalLink className="size-3.5" />
                Open the form
              </a>
              {isOwner && (
                <Button variant="ghost" size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => setResetting(true)}>
                  Reset link
                </Button>
              )}
            </div>
            <p className="text-[12px] leading-relaxed text-faint">
              Anyone with this link can send a request, so share it only where you want requests from. Resetting it stops every
              old copy from working.
            </p>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={resetting}
        onClose={() => setResetting(false)}
        title="Reset the embed link?"
        description="Every site using the current link or embed code stops working until you paste in the new one."
        confirmLabel="Reset link"
        onConfirm={async () => {
          setKey(await data.resetRequestKey(db, workspaceId));
          toast("New link ready", "success");
        }}
      />
    </>
  );
}
