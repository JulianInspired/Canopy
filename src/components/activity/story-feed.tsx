"use client";

import { Check, Inbox, PartyPopper, RefreshCw, RotateCcw, RotateCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";
import { FernAvatar } from "@/components/fern/fern-mark";
import { Reveal, SegText, Typing } from "@/components/fern/fern-text";
import { Avatar } from "@/components/ui/avatar";
import { IconButton } from "@/components/ui/button";
import { plainText, type Seg } from "@/lib/fern";
import { clock, dayLabel, timeLead, type Moment, type MomentTone } from "@/lib/story";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

// The Activity page and a project's Activity tab, told by Fern: a short
// recap up top, then what happened, day by day, as a few sentences per
// moment, with what people wrote quoted underneath. See src/lib/story.ts
// for how events become sentences.

// ---------------------------------------------------------------------------
// When you were last here (per device), for the "new since" line
// ---------------------------------------------------------------------------
export function readLastVisit(key: string): number | null {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeLastVisit(key: string, time: number) {
  try {
    window.localStorage.setItem(key, String(time));
  } catch {
    // Private mode: every visit is a first visit.
  }
}

// ---------------------------------------------------------------------------
// Fern's recap
// ---------------------------------------------------------------------------
export function FernRecap({
  segs,
  subtitle,
  busy,
  failed,
  onRefresh,
  action,
  className,
}: {
  /** Null while the first load is out. */
  segs: Seg[] | null;
  subtitle: ReactNode;
  busy: boolean;
  /** The first load failed: offer a retry instead of a recap. */
  failed?: boolean;
  onRefresh?: () => void;
  /** Buttons on the right (the filter). */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("relative overflow-hidden rounded-2xl border border-line bg-surface px-5 pt-4 pb-5 shadow-soft md:px-6", className)}>
      <div aria-hidden className="pointer-events-none absolute -top-24 -left-24 size-72 rounded-full bg-fern-soft opacity-70 blur-3xl" />
      <div className="relative">
        <div className="flex items-center gap-3">
          <FernAvatar size={34} busy={busy} />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">Fern</p>
            <p className="truncate text-[12px] text-muted">{subtitle}</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {action}
            {onRefresh && segs && (
              <IconButton label="Check again" onClick={onRefresh} disabled={busy}>
                <RefreshCw className={cn("size-4", busy && "animate-spin")} />
              </IconButton>
            )}
          </div>
        </div>
        {segs ? (
          <p className="mt-3.5 max-w-[68ch] text-[16.5px] leading-[1.6] text-ink/75" aria-live="polite">
            <Reveal key={plainText(segs)} segs={segs} delay={80} />
          </p>
        ) : failed ? (
          <div className="mt-3.5">
            <p className="text-[16.5px] text-ink/75">I couldn&apos;t reach Canopy&apos;s activity just now.</p>
            {onRefresh && (
              <button type="button" onClick={onRefresh} className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-fern-ink hl-text">
                <RotateCw className="size-3.5" /> Try again
              </button>
            )}
          </div>
        ) : (
          <p className="mt-3.5 flex items-center gap-3 text-[15.5px] text-muted" role="status">
            <Typing /> Catching up on what&apos;s happened…
          </p>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The story
// ---------------------------------------------------------------------------
/** How a moment arrived: with the page, after a refresh, or with something new added to it. */
interface Mark {
  kind: "intro" | "new" | "changed";
  delay: number;
}

type Seen = { scope: string; signature: string; newest: number; marks: Record<string, { fingerprint: string; mark: Mark }> };

/** Only real news animates on a refresh; switching filters plays the intro again. */
function useMarks(moments: Moment[], scope: string): Record<string, Mark> {
  const signature = moments.map((m) => m.fingerprint).join("|");
  const [seen, setSeen] = useState<Seen | null>(null);
  if (seen === null || seen.scope !== scope || seen.signature !== signature) {
    const first = seen === null || seen.scope !== scope;
    const marks: Seen["marks"] = {};
    moments.forEach((m, order) => {
      const prev = first ? undefined : seen?.marks[m.id];
      let mark: Mark;
      if (prev && prev.fingerprint === m.fingerprint) mark = prev.mark;
      else if (first) mark = { kind: "intro", delay: 140 + Math.min(order, 12) * 55 };
      // Newer than anything on screen before: news. Older (Show older): it just appears.
      else if (m.end > (seen?.newest ?? 0)) mark = { kind: prev ? "changed" : "new", delay: 0 };
      else mark = prev?.mark ?? { kind: "intro", delay: 0 };
      marks[m.id] = { fingerprint: m.fingerprint, mark };
    });
    setSeen({ scope, signature, newest: Math.max(0, ...moments.map((m) => m.end)), marks });
    return Object.fromEntries(Object.entries(marks).map(([id, v]) => [id, v.mark]));
  }
  return Object.fromEntries(Object.entries(seen.marks).map(([id, v]) => [id, v.mark]));
}

export function StoryFeed({
  moments,
  now,
  since,
  scope,
  footer,
  className,
}: {
  /** Newest first. */
  moments: Moment[];
  now: number;
  /** When you were last here: a line marks where the news ends. */
  since: number | null;
  /** Changes when the feed is swapped for another (filters, team): replays the intro. */
  scope: string;
  footer?: ReactNode;
  className?: string;
}) {
  const marks = useMarks(moments, scope);

  // Where "new since your last visit" ends: after the last moment that's news to you.
  let divider = -1;
  if (since !== null) {
    const fresh = moments.filter((m) => m.end > since);
    if (fresh.some((m) => !m.mine) && fresh.length < moments.length) divider = fresh.length - 1;
  }

  // Day by day; each moment opens with when it happened, relative to the one above it.
  const days: Array<{ label: string; items: Array<{ moment: Moment; index: number; lead: string }> }> = [];
  moments.forEach((moment, index) => {
    const label = dayLabel(moment.end, now);
    const last = days[days.length - 1];
    const above = last?.label === label ? last.items[last.items.length - 1] : undefined;
    const item = { moment, index, lead: timeLead(moment, above?.moment, now, above?.lead) };
    if (above && last) last.items.push(item);
    else days.push({ label, items: [item] });
  });

  return (
    // overflow-clip keeps the sticky day labels inside the rounded corners (and, unlike hidden, keeps them sticky).
    <section className={cn("overflow-clip rounded-2xl border border-line bg-surface px-4 pb-4 shadow-soft md:px-6", className)}>
      {days.map((day) => (
        <div key={day.label}>
          <h3 className="sticky top-0 z-10 -mx-4 bg-surface/95 px-4 pt-4 pb-1.5 text-[11px] font-medium tracking-wide text-faint uppercase backdrop-blur-sm md:-mx-6 md:px-6">
            {day.label}
          </h3>
          <ol className="space-y-0.5">
            {day.items.map(({ moment, index, lead }) => (
              <Fragment key={moment.id}>
                <MomentRow moment={moment} lead={lead} mark={marks[moment.id] ?? { kind: "intro", delay: 0 }} />
                {index === divider && <SinceLine since={since as number} now={now} />}
              </Fragment>
            ))}
          </ol>
        </div>
      ))}
      {footer}
    </section>
  );
}

function SinceLine({ since, now }: { since: number; now: number }) {
  return (
    <li className="flex items-center gap-3 py-2.5 text-[12px] text-fern-ink">
      <span className="h-px flex-1 bg-fern/25" />
      <span className="shrink-0">That&apos;s what&apos;s new since you were last here, {timeAgo(new Date(since).toISOString(), now)}.</span>
      <span className="h-px flex-1 bg-fern/25" />
    </li>
  );
}

const TONE_MARK: Record<Exclude<MomentTone, null>, { icon: ReactNode; className: string; label: string }> = {
  approved: { icon: <Check className="size-2.5" strokeWidth={3.5} />, className: "bg-status-approved text-status-approved-on", label: "Approved" },
  done: { icon: <PartyPopper className="size-2.5" strokeWidth={2.5} />, className: "bg-status-approved text-status-approved-on", label: "Completed" },
  changes: { icon: <RotateCcw className="size-2.5" strokeWidth={3} />, className: "bg-status-changes text-status-changes-on", label: "Changes requested" },
  blocked: { icon: <TriangleAlert className="size-2.5" strokeWidth={3} />, className: "bg-status-blocked text-status-blocked-on", label: "Blocked" },
  request: { icon: <Inbox className="size-2.5" strokeWidth={3} />, className: "bg-ink text-white", label: "New request" },
};

function MomentRow({ moment, lead: when, mark }: { moment: Moment; lead: string; mark: Mark }) {
  const iso = new Date(moment.end).toISOString();
  const tone = moment.tone ? TONE_MARK[moment.tone] : null;
  const [lead, ...others] = moment.people;
  return (
    <li
      className={cn(
        "-mx-3 flex gap-3 rounded-xl px-3 py-2.5",
        mark.kind === "intro" && "motion-safe:animate-fern-note",
        mark.kind === "new" && "animate-fern-flash motion-safe:animate-fern-new",
        mark.kind === "changed" && "animate-fern-flash",
      )}
      style={mark.kind === "intro" && mark.delay ? { animationDelay: `${mark.delay}ms` } : undefined}
    >
      {/* Who was in it: the first to act, with the moment's mark, then anyone who joined in, smaller. */}
      <span className="flex w-7 shrink-0 flex-col items-center gap-1.5 pt-0.5">
        <span className="relative">
          <Avatar profile={lead?.person} size={28} />
          {tone && (
            <span
              title={tone.label}
              className={cn("absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full ring-2 ring-surface", tone.className)}
            >
              {tone.icon}
            </span>
          )}
        </span>
        {others.length > 0 && (
          <span className="flex flex-col items-center -space-y-1.5">
            {others.slice(0, 2).map((p, i) => (
              <span key={p.id ?? i} className="rounded-full ring-2 ring-surface" style={{ zIndex: 2 - i }}>
                <Avatar profile={p.person} size={18} />
              </span>
            ))}
            {others.length > 2 && <span className="pt-2 text-[10.5px] font-medium text-faint tabular-nums">+{others.length - 2}</span>}
          </span>
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-3">
          <p className="min-w-0 flex-1 text-[14.5px] leading-relaxed break-words text-ink/80">
            {when}, <SegText segs={moment.text} />
          </p>
          <span className="mt-[3px] flex shrink-0 items-center gap-2">
            {mark.kind !== "intro" && (
              <span className="rounded-full bg-fern px-1.5 py-px text-[10.5px] font-semibold text-white animate-fern-chip">
                {mark.kind === "new" ? "New" : "Updated"}
              </span>
            )}
            <time dateTime={iso} title={formatDateTime(iso)} className="text-[11.5px] text-faint tabular-nums">
              {clock(moment.end)}
            </time>
          </span>
        </div>

        {moment.quotes.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {moment.quotes.map((q) => {
              const bubble = (
                <>
                  <Avatar profile={q.person} size={20} className="mt-0.5" />
                  <span
                    className={cn(
                      "min-w-0 rounded-2xl rounded-tl-md px-3 py-1.5",
                      q.tone === "approved" ? "bg-status-approved-soft" : q.tone === "changes" ? "bg-status-changes-soft" : "bg-canvas-deep",
                    )}
                  >
                    <span className="line-clamp-3 text-[13px] leading-snug break-words text-ink/85">{q.text}</span>
                    <span className="mt-0.5 block text-[11px] text-faint">{q.label}</span>
                  </span>
                </>
              );
              return (
                <li key={q.key}>
                  {q.href ? (
                    <Link href={q.href} className="group flex w-fit max-w-full items-start gap-2 rounded-2xl transition hover:opacity-80">
                      {bubble}
                    </Link>
                  ) : (
                    <div className="flex w-fit max-w-full items-start gap-2">{bubble}</div>
                  )}
                </li>
              );
            })}
            {moment.moreQuotes > 0 && (
              <li className="pl-7">
                {moment.moreHref ? (
                  <Link href={moment.moreHref} className="text-[12px] font-medium text-muted hl-text">
                    and {moment.moreQuotes} more on the canvas
                  </Link>
                ) : (
                  <span className="text-[12px] text-muted">and {moment.moreQuotes} more</span>
                )}
              </li>
            )}
          </ul>
        )}
      </div>
    </li>
  );
}
