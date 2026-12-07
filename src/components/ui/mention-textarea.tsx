"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "@/components/ui/avatar";
import type { Member, PublicProfile } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Someone who can be @mentioned (a workspace member). */
export interface MentionPerson {
  id: string;
  name: string;
  profile: PublicProfile;
  email?: string | null;
}

/** Workspace members as mention choices, named the way the rest of Canopy names them. */
export function peopleFromMembers(members: Member[]): MentionPerson[] {
  return members
    .map((m) => ({
      id: m.user_id,
      name: m.profile.full_name?.trim() || m.profile.email?.split("@")[0] || "",
      profile: m.profile,
      email: m.profile.email,
    }))
    .filter((p) => p.name);
}

const WORD = /[\p{L}\p{N}_]/u;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Comments keep mentions as plain "@Name" text, so they read the same in the
 * Activity feed, notifications and copied summaries. Who was named is worked
 * out from the text: anyone whose "@Name" is in it, as a whole name.
 */
function mentionPattern(people: MentionPerson[]): RegExp | null {
  const names = [...new Set(people.map((p) => p.name))].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}_])@(${names.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`, "giu");
}

/** Ids of everyone named in a comment. */
export function mentionsIn(body: string, people: MentionPerson[]): string[] {
  const pattern = mentionPattern(people);
  if (!pattern) return [];
  const named = new Set(Array.from(body.matchAll(pattern), (m) => m[1].toLowerCase()));
  return people.filter((p) => named.has(p.name.toLowerCase())).map((p) => p.id);
}

/** A comment's text with its @mentions picked out. */
export function MentionText({ body, people }: { body: string; people?: MentionPerson[] }) {
  const pattern = people?.length ? mentionPattern(people) : null;
  if (!pattern) return <>{body}</>;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of body.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(body.slice(last, at));
    parts.push(
      <span key={at} className="rounded-[4px] bg-press px-0.5 font-medium text-ink">
        {match[0]}
      </span>,
    );
    last = at + match[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return <>{parts}</>;
}

/** The "@query" being typed just before the caret, if any. */
function activeQuery(value: string, caret: number): { start: number; query: string } | null {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  // "name@example.com" isn't a mention.
  if (at > 0 && WORD.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n@]/.test(query) || /^\s|\s\s/.test(query)) return null;
  return { start: at, query };
}

function matchPeople(people: MentionPerson[], query: string): MentionPerson[] {
  const q = query.toLowerCase();
  const scored = people
    .map((p) => {
      const name = p.name.toLowerCase();
      const words = name.split(/\s+/);
      const email = (p.email ?? "").toLowerCase();
      const rank = name.startsWith(q) ? 0 : words.some((w) => w.startsWith(q)) ? 1 : email.startsWith(q) ? 2 : -1;
      return { p, rank };
    })
    .filter((s) => s.rank >= 0);
  scored.sort((a, b) => a.rank - b.rank || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, 6).map((s) => s.p);
}

type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">;

interface MentionTextareaProps extends TextareaProps {
  value: string;
  onChange: (value: string) => void;
  /** People the @ list offers. Empty: a plain text box. */
  people?: MentionPerson[];
}

/**
 * A text box where typing @ lists teammates. Arrow keys move, Enter or Tab
 * picks, Escape closes the list (and only the list). Focus stays in the box
 * the whole time; the list is drawn over the page so scroll areas can't clip it.
 */
export function MentionTextarea({ value, onChange, people = [], onKeyDown, onBlur, onSelect, className, ...rest }: MentionTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [place, setPlace] = useState<{ left: number; top: number; width: number; above: boolean } | null>(null);

  const query = caret === null || !people.length ? null : activeQuery(value, caret);
  const matches = query && query.start !== dismissedAt ? matchPeople(people, query.query) : [];
  const open = matches.length > 0;
  const active = Math.min(index, Math.max(0, matches.length - 1));

  // Sit under the box, or over it when there's no room below (the phone composer).
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(Math.max(box.width, 220), 300);
      const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
      const above = window.innerHeight - box.bottom < 240 && box.top > window.innerHeight - box.bottom;
      setPlace({ left, width, above, top: above ? box.top - 6 : box.bottom + 6 });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, value]);

  const track = () => setCaret(ref.current?.selectionStart ?? null);

  const pick = (person: MentionPerson) => {
    if (!query || caret === null) return;
    const insert = `@${person.name} `;
    const next = value.slice(0, query.start) + insert + value.slice(caret);
    const at = query.start + insert.length;
    onChange(next);
    setCaret(at);
    requestAnimationFrame(() => ref.current?.setSelectionRange(at, at));
  };

  const handleKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && !event.nativeEvent.isComposing) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setIndex((active + step + matches.length) % matches.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        pick(matches[active]);
        return;
      }
      if (event.key === "Escape") {
        // Close the list without closing the composer or pop-up around it.
        event.preventDefault();
        event.stopPropagation();
        setDismissedAt(query?.start ?? null);
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <>
      <textarea
        {...rest}
        ref={ref}
        value={value}
        className={className}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setIndex(0);
        }}
        onSelect={(event) => {
          track();
          onSelect?.(event);
        }}
        onKeyDown={handleKey}
        onBlur={(event) => {
          setCaret(null);
          onBlur?.(event);
        }}
        {...(people.length
          ? {
              role: "combobox",
              "aria-autocomplete": "list" as const,
              "aria-expanded": open,
              "aria-controls": open ? listId : undefined,
              "aria-activedescendant": open ? `${listId}-${active}` : undefined,
            }
          : {})}
      />
      {open &&
        place &&
        createPortal(
          <ul
            id={listId}
            role="listbox"
            aria-label="People to mention"
            data-ui
            data-focus-trap-allow
            style={{ left: place.left, top: place.top, width: place.width }}
            className={cn(
              "fixed z-[80] animate-pop-in rounded-xl border border-line bg-surface p-1 shadow-pop",
              place.above && "-translate-y-full",
            )}
            // Keep focus (and the caret) in the text box.
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {matches.map((person, i) => (
              <li
                key={person.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setIndex(i)}
                onClick={() => pick(person)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px]",
                  i === active ? "bg-hover text-ink" : "text-ink",
                )}
              >
                <Avatar profile={person.profile} size={20} />
                <span className="truncate font-medium">{person.name}</span>
                {person.email && <span className="ml-auto truncate text-[11.5px] text-faint">{person.email}</span>}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
