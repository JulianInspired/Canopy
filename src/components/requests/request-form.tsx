"use client";

import { ArrowLeft, ArrowUp, Hash, Loader2, Mail, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  parseRequest,
  REQUEST_FRAME_MESSAGE,
  REQUEST_LIMITS,
  type RequestField,
  type RequestFrameMessage,
  type RequestResponse,
} from "@/lib/requests";
import { storedString } from "@/lib/stored";
import { filesFrom, ReferenceImages, useFileDrop, useReferenceImages } from "./reference-images";
import { PROJECT_TEAMS, type ProjectTeam, type RequestChannel, type RequestDelivery } from "@/lib/types";
import { cn, initials, TEAM_META, toDay } from "@/lib/utils";

/**
 * Where the form is showing:
 * - panel: in Canopy's request pop-up (an iframe over the app)
 * - page: opened on its own at /request
 * - embed: on another site, with the workspace's private request key
 */
export type RequestFormMode = "panel" | "page" | "embed";

interface RequestFormProps {
  mode: RequestFormMode;
  workspace: { id?: string; name: string };
  /** Embedded forms: the workspace's private request key. */
  embedKey?: string;
  /** Members: who is asking. */
  requester?: { name: string; avatarUrl: string | null };
  /** Which channels the server can send to. */
  channels: Record<RequestChannel, boolean>;
  defaultTeam?: ProjectTeam | null;
}

const useStoredChannel = storedString<RequestChannel>(
  "canopy.request.channel",
  (raw) => (raw === "email" ? "email" : "slack"),
  "slack",
);

const CHANNEL_LABEL: Record<RequestChannel, string> = { slack: "Slack", email: "Email" };

function tellParent(message: RequestFrameMessage, mode: RequestFormMode) {
  if (window.parent === window) return;
  // The panel is always Canopy itself; an embed can sit on any site, and only
  // ever hears "closed" or "sent" with the request's id.
  window.parent.postMessage(message, mode === "panel" ? window.location.origin : "*");
}

export function RequestForm({ mode, workspace, embedKey, requester, channels, defaultTeam = null }: RequestFormProps) {
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState<ProjectTeam | null>(defaultTeam);
  const [neededBy, setNeededBy] = useState("");
  const [details, setDetails] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot, embeds only
  const [channel, setChannel] = useStoredChannel();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ field?: RequestField; message: string } | null>(null);
  const [sent, setSent] = useState<{ delivery: RequestDelivery; title: string; channel: RequestChannel; images: number } | null>(null);
  // Chosen up front so reference images can upload into the request's folder before it's sent.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const embed = mode === "embed";
  const references = useReferenceImages({ embedKey: embed ? embedKey : undefined, workspaceId: workspace.id, requestId });
  const addReferences = references.add;
  const drop = useFileDrop(addReferences);

  // A file dropped beside the card would otherwise open in place of the form.
  useEffect(() => {
    const stop = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  // ⌘V anywhere on the form adds a copied screenshot.
  useEffect(() => {
    if (sent) return;
    const onPaste = (event: ClipboardEvent) => {
      const images = filesFrom(event.clipboardData).filter((f) => f.type.startsWith("image/"));
      if (!images.length) return;
      event.preventDefault();
      addReferences(images);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [sent, addReferences]);

  // Esc closes the pop-up. The iframe has focus, so Canopy can't hear the key itself.
  useEffect(() => {
    if (mode !== "panel") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) tellParent({ type: REQUEST_FRAME_MESSAGE, event: "close" }, mode);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const focusField = (field?: RequestField) => {
    const el = field ? formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`) : null;
    el?.focus();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending) return;
    if (references.uploading || references.failed) {
      setError({
        field: "attachments",
        message: references.uploading ? "Wait a moment for the images to finish uploading." : "Retry or remove the images that didn't upload.",
      });
      return;
    }
    const raw = { title, details, team, needed_by: neededBy, channel, name, email, id: requestId, attachments: references.attachments };
    const parsed = parseRequest(raw, { needContact: embed });
    if (!parsed.ok) {
      setError({ field: parsed.field, message: parsed.error });
      focusField(parsed.field);
      return;
    }
    setError(null);
    setSending(true);
    try {
      const response = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed.value, ...(embed ? { key: embedKey, website } : { workspace_id: workspace.id }) }),
      });
      const result = (await response.json().catch(() => null)) as RequestResponse | null;
      if (!result?.ok) {
        const failure = result && !result.ok ? result : null;
        setError({ field: failure?.field, message: failure?.error ?? "Couldn't send the request. Try again." });
        focusField(failure?.field);
        return;
      }
      setSent({
        delivery: result.delivery,
        title: parsed.value.title,
        channel: parsed.value.channel,
        images: parsed.value.attachments.length,
      });
      tellParent({ type: REQUEST_FRAME_MESSAGE, event: "submitted", id: result.id, delivery: result.delivery }, mode);
    } catch {
      setError({ message: "You seem to be offline. Check your connection and try again." });
    } finally {
      setSending(false);
    }
  };

  const reset = () => {
    setTitle("");
    setDetails("");
    setNeededBy("");
    setTeam(defaultTeam);
    references.reset();
    setRequestId(crypto.randomUUID());
    setSent(null);
    setError(null);
    requestAnimationFrame(() => titleRef.current?.focus());
  };

  const close = () => tellParent({ type: REQUEST_FRAME_MESSAGE, event: "close" }, mode);
  const invalid = (field: RequestField) => error?.field === field || undefined;

  return (
    <GlassScene className={mode === "panel" ? "h-dvh" : "min-h-dvh"}>
      <div
        className={cn(
          "flex w-full justify-center",
          mode === "panel" ? "h-full p-3" : "min-h-dvh items-center px-4 py-8 sm:py-12",
        )}
      >
        <div
          className={cn(
            "glass-card glass-rise flex w-full max-w-[540px] flex-col",
            mode === "panel" ? "h-full overflow-hidden" : "",
          )}
        >
          {sent ? (
            <SentView
              sent={sent}
              mode={mode}
              workspaceName={workspace.name}
              onAnother={reset}
              onClose={close}
            />
          ) : (
            <form
              ref={formRef}
              noValidate
              onSubmit={submit}
              {...drop.handlers}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void submit();
                }
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <header className="flex items-start gap-3 px-6 pt-6 sm:px-7 sm:pt-7">
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/70 bg-white/45 px-2.5 py-1 text-[11.5px] font-medium text-ink/70">
                    <span className="size-1.5 rounded-full bg-inspired" />
                    {workspace.name}
                  </span>
                  <h1 className="mt-3 text-[26px] leading-[1.15] font-semibold tracking-[-0.02em] text-ink">New request</h1>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-ink/60">
                    Tell the design team what you need. Short is fine, they will follow up.
                  </p>
                </div>
                {mode === "panel" && (
                  <button
                    type="button"
                    onClick={close}
                    aria-label="Close"
                    className="glass-rim -mt-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-full bg-white/45 text-ink/60 transition-colors hover:bg-white/75 hover:text-ink"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </header>

              <div className={cn("flex flex-col gap-5 px-6 pt-6 pb-2 sm:px-7", mode === "panel" && "min-h-0 flex-1 overflow-y-auto")}>
                <Field label="What do you need?" htmlFor="request-title" error={invalid("title") && error?.message}>
                  <input
                    ref={titleRef}
                    id="request-title"
                    name="title"
                    autoFocus
                    autoComplete="off"
                    maxLength={REQUEST_LIMITS.title}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="A poster for the summer launch"
                    aria-invalid={invalid("title")}
                    className="glass-field text-[16px] font-medium"
                  />
                </Field>

                <Field label="Team" optional>
                  <div role="group" aria-label="Team" className="flex flex-wrap gap-2">
                    {PROJECT_TEAMS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={team === t}
                        onClick={() => setTeam(team === t ? null : t)}
                        style={{ "--chip": TEAM_META[t].hex } as CSSProperties}
                        className="glass-chip"
                      >
                        <span className="size-2 rounded-full" style={{ background: TEAM_META[t].hex }} />
                        {TEAM_META[t].label}
                      </button>
                    ))}
                  </div>
                </Field>

                <Field label="Needed by" htmlFor="request-needed-by" optional error={invalid("needed_by") && error?.message}>
                  <input
                    id="request-needed-by"
                    name="needed_by"
                    type="date"
                    min={toDay(new Date())}
                    suppressHydrationWarning
                    value={neededBy}
                    onChange={(event) => setNeededBy(event.target.value)}
                    aria-invalid={invalid("needed_by")}
                    className={cn("glass-field", !neededBy && "text-ink/40")}
                  />
                </Field>

                <Field label="Details" htmlFor="request-details" optional error={invalid("details") && error?.message}>
                  <textarea
                    id="request-details"
                    name="details"
                    rows={3}
                    maxLength={REQUEST_LIMITS.details}
                    value={details}
                    onChange={(event) => setDetails(event.target.value)}
                    placeholder="Sizes, copy, links, anything that helps"
                    aria-invalid={invalid("details")}
                    className="glass-field field-sizing-content max-h-56 min-h-[92px] resize-none"
                  />
                </Field>

                <Field label="References" optional error={invalid("attachments") && error?.message}>
                  <ReferenceImages state={references} dragging={drop.dragging} />
                </Field>

                {embed && (
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Your name" htmlFor="request-name" error={invalid("name") && error?.message}>
                      <input
                        id="request-name"
                        name="name"
                        autoComplete="name"
                        maxLength={REQUEST_LIMITS.name}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        aria-invalid={invalid("name")}
                        className="glass-field"
                      />
                    </Field>
                    <Field label="Your email" htmlFor="request-email" error={invalid("email") && error?.message}>
                      <input
                        id="request-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        maxLength={REQUEST_LIMITS.email}
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        aria-invalid={invalid("email")}
                        className="glass-field"
                      />
                    </Field>
                    {/* Hidden from people; bots fill it in. */}
                    <input
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={website}
                      onChange={(event) => setWebsite(event.target.value)}
                      aria-hidden
                      className="pointer-events-none absolute size-px overflow-hidden opacity-0"
                    />
                  </div>
                )}

                <Field label="Send it by">
                  <div role="radiogroup" aria-label="Send it by" data-value={channel} className="glass-toggle">
                    <span className="glass-toggle-thumb" aria-hidden />
                    {(["slack", "email"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={channel === c}
                        onClick={() => setChannel(c)}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                            event.preventDefault();
                            const next = c === "slack" ? "email" : "slack";
                            setChannel(next);
                            (event.currentTarget.parentElement?.querySelector(`[data-channel="${next}"]`) as HTMLElement | null)?.focus();
                          }
                        }}
                        data-channel={c}
                        tabIndex={channel === c ? 0 : -1}
                      >
                        {c === "slack" ? <Hash className="size-4" /> : <Mail className="size-4" />}
                        {CHANNEL_LABEL[c]}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 min-h-[18px] text-[12.5px] leading-snug text-ink/50">
                    {channels[channel]
                      ? channel === "slack"
                        ? "Posts to the design team's Slack channel."
                        : "Emails the design team. They can reply to you directly."
                      : `${CHANNEL_LABEL[channel]} isn't connected yet. Your request still reaches the design team's inbox in Canopy.`}
                  </p>
                </Field>
              </div>

              <footer className="mt-auto flex items-center gap-3 px-6 pt-3 pb-6 sm:px-7 sm:pb-7">
                {error && !error.field ? (
                  <p role="alert" className="min-w-0 flex-1 text-[13px] leading-snug text-danger">
                    {error.message}
                  </p>
                ) : requester ? (
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-ink/55">
                    <RequesterAvatar name={requester.name} url={requester.avatarUrl} />
                    <span className="truncate">
                      From <span className="font-medium text-ink/80">{requester.name}</span>
                    </span>
                  </span>
                ) : (
                  <span className="flex-1 text-[12px] text-ink/40">
                    <kbd className="font-sans">⌘</kbd> Enter to send
                  </span>
                )}
                <button type="submit" disabled={sending || references.uploading} className="glass-button shrink-0">
                  {sending || references.uploading ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ArrowUp className="size-4" strokeWidth={2.5} />
                  )}
                  {sending ? "Sending" : references.uploading ? "Uploading" : "Send request"}
                </button>
              </footer>
            </form>
          )}
        </div>
      </div>
      {mode === "page" && !sent && (
        <Link
          href="/requests"
          className="fixed top-4 left-4 inline-flex items-center gap-1.5 rounded-full border border-white/70 bg-white/45 px-3 py-1.5 text-[13px] text-ink/70 backdrop-blur-md transition-colors hover:bg-white/75 hover:text-ink"
        >
          <ArrowLeft className="size-3.5" />
          Canopy
        </Link>
      )}
    </GlassScene>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
/** The drifting colour behind the glass. */
export function GlassScene({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("glass-scene w-full", className)}>
      <div aria-hidden className="glass-lights">
        <span
          className="glass-blob"
          style={{ width: 360, height: 360, left: "-12%", top: "-10%", background: "#e5682e", opacity: 0.55, "--dx": "60px", "--dy": "50px" } as CSSProperties}
        />
        <span
          className="glass-blob"
          style={{ width: 300, height: 300, right: "-10%", top: "22%", background: "#ffb48a", opacity: 0.75, animationDuration: "28s", "--dx": "-50px", "--dy": "40px" } as CSSProperties}
        />
        <span
          className="glass-blob"
          style={{ width: 320, height: 320, left: "8%", bottom: "-14%", background: "#9db0ff", opacity: 0.5, animationDuration: "32s", "--dx": "70px", "--dy": "-40px" } as CSSProperties}
        />
        <span
          className="glass-blob"
          style={{ width: 200, height: 200, right: "18%", bottom: "6%", background: "#ffd27a", opacity: 0.55, animationDuration: "20s", "--dx": "-40px", "--dy": "-30px" } as CSSProperties}
        />
      </div>
      {children}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  optional,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  optional?: boolean;
  error?: string | false | null;
  children: ReactNode;
}) {
  const Label = htmlFor ? "label" : "span";
  return (
    <div>
      <Label htmlFor={htmlFor} className="mb-2 flex items-baseline gap-2 text-[13px] font-medium text-ink/75">
        {label}
        {optional && <span className="text-[12px] font-normal text-ink/35">Optional</span>}
      </Label>
      {children}
      {error && (
        <p role="alert" className="mt-1.5 text-[12.5px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function RequesterAvatar({ name, url }: { name: string; url: string | null }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      <img
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="size-6 shrink-0 rounded-full object-cover ring-2 ring-white/80"
      />
    );
  }
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/70 text-[10px] font-semibold text-ink/60 ring-2 ring-white/80">
      {initials(name)}
    </span>
  );
}

function sentCopy(delivery: RequestDelivery, channel: RequestChannel) {
  if (delivery === "sent") {
    return channel === "slack"
      ? "It's in the design team's Slack channel and their Requests inbox."
      : "The design team has it by email and in their Requests inbox.";
  }
  if (delivery === "not_configured") {
    return `It's in the design team's Requests inbox. ${CHANNEL_LABEL[channel]} isn't connected yet, so no message went out.`;
  }
  return `It's in the design team's Requests inbox, but the ${CHANNEL_LABEL[channel]} message didn't go through.`;
}

function SentView({
  sent,
  mode,
  workspaceName,
  onAnother,
  onClose,
}: {
  sent: { delivery: RequestDelivery; title: string; channel: RequestChannel; images: number };
  mode: RequestFormMode;
  workspaceName: string;
  onAnother: () => void;
  onClose: () => void;
}) {
  return (
    <div role="status" className="glass-rise flex flex-1 flex-col items-center justify-center px-8 py-14 text-center">
      <div className="glass-pop relative flex size-20 items-center justify-center rounded-full bg-[linear-gradient(160deg,#f49a63,#e5682e_60%,#d4561d)] shadow-[inset_0_1px_0_rgba(255,255,255,0.5),0_18px_40px_-12px_rgba(229,104,46,0.75)]">
        <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="white" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
          <path className="glass-check-path" d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h2 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-ink">Request sent</h2>
      <p className="mt-2 max-w-[340px] text-[14px] leading-relaxed text-ink/60">{sentCopy(sent.delivery, sent.channel)}</p>
      <div className="glass-rim mt-6 w-full max-w-[360px] rounded-2xl bg-white/45 px-4 py-3 text-left">
        <div className="text-[11.5px] font-medium tracking-wide text-ink/45 uppercase">{workspaceName}</div>
        <div className="mt-0.5 truncate text-[15px] font-medium text-ink">{sent.title}</div>
        {sent.images > 0 && (
          <div className="mt-0.5 text-[12.5px] text-ink/50">
            {sent.images} reference image{sent.images === 1 ? "" : "s"}
          </div>
        )}
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
        <button type="button" onClick={onAnother} className="glass-ghost">
          Send another
        </button>
        {mode === "panel" && (
          <button type="button" onClick={onClose} className="glass-button">
            Done
          </button>
        )}
        {mode === "page" && (
          <Link href="/requests" className="glass-button">
            See requests
          </Link>
        )}
      </div>
    </div>
  );
}
