"use client";

import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { Seg } from "@/lib/fern";

// How Fern's sentences are drawn, on Home and in the Activity feeds: plain
// words, with project, canvas and request names as links.

const LINK = "font-medium text-ink hl-text";

/** One piece of a sentence. `children` stands in for its text (the Reveal's words). */
function SegNode({ seg, children }: { seg: Seg; children?: ReactNode }): ReactNode {
  if (typeof seg === "string") return seg;
  const text = children ?? seg.text;
  switch (seg.kind) {
    case "project":
      return (
        <Link href={`/projects/${seg.id}`} className={LINK}>
          {text}
        </Link>
      );
    case "creative":
      return (
        <Link href={seg.id ? `/projects/${seg.projectId}/creatives/${seg.id}` : `/projects/${seg.projectId}`} className={LINK}>
          {text}
        </Link>
      );
    case "link":
      return (
        <Link href={seg.href} className={LINK}>
          {text}
        </Link>
      );
    case "strong":
      return <strong className="font-semibold text-ink">{text}</strong>;
    case "person":
      return <span className="font-semibold text-ink">{text}</span>;
  }
}

export function SegText({ segs }: { segs: Seg[] }) {
  return segs.map((seg, i) => <SegNode key={i} seg={seg} />);
}

/** How far apart the words of a revealed sentence start, in ms. */
export const WORD_STEP = 24;

/** How many words a Reveal animates, to time what comes after it. */
export function countTokens(segs: Seg[]): number {
  return segs.reduce((n, seg) => n + (typeof seg === "string" ? seg : seg.text).split(/\s+/).filter(Boolean).length, 0);
}

/**
 * A sentence that settles in word by word. Re-key it to play again. Names
 * are split into words too (inside their link), so a long one wraps like
 * the rest of the sentence instead of jumping to its own line.
 */
export function Reveal({ segs, delay = 0 }: { segs: Seg[]; delay?: number }) {
  let index = 0;
  const words = (text: string, key: number) =>
    text.split(/(\s+)/).map((part, j) =>
      part.trim() ? (
        <span key={`${key}-${j}`} className="inline-block motion-safe:animate-fern-word" style={{ animationDelay: `${delay + index++ * WORD_STEP}ms` }}>
          {part}
        </span>
      ) : (
        part
      ),
    );
  return segs.map((seg, i) =>
    typeof seg === "string" ? (
      <Fragment key={i}>{words(seg, i)}</Fragment>
    ) : (
      <SegNode key={i} seg={seg}>
        {words(seg.text, i)}
      </SegNode>
    ),
  );
}

/** Three dots, while Fern is reading. */
export function Typing() {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 rounded-full bg-fern motion-safe:animate-fern-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}
