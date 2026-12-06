"use client";

import Link from "next/link";
import { Fragment, type ReactNode } from "react";

// A small, safe Markdown subset for Ask Canopy's replies: paragraphs, "- " and
// "1." lists, **bold**, `code` and [links](...). Everything renders as React
// text, never as HTML. Links go only to Canopy pages or https sites.

const INLINE = /(\*\*[^*\n]+?\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;

function inline(text: string, onNavigate?: () => void): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-ink">
          {inline(part.slice(2, -2), onNavigate)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="rounded bg-hover px-1 py-px font-mono text-[12px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      const [, label, href] = link;
      const className = "font-medium text-ink underline decoration-line underline-offset-2 transition hover:decoration-ink";
      if (href.startsWith("/") && !href.startsWith("//")) {
        return (
          <Link key={i} href={href} className={className} onClick={onNavigate}>
            {label}
          </Link>
        );
      }
      if (/^https:\/\//i.test(href)) {
        return (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer" className={className}>
            {label}
          </a>
        );
      }
      return <Fragment key={i}>{label}</Fragment>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

type Block = { kind: "p"; lines: string[] } | { kind: "ul" | "ol"; items: string[] };

function blocks(source: string): Block[] {
  const out: Block[] = [];
  for (const raw of source.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const last = out[out.length - 1];
    if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      const text = (bullet ?? numbered)![1];
      if (last?.kind === kind) last.items.push(text);
      else out.push({ kind, items: [text] });
    } else if (!line.trim()) {
      out.push({ kind: "p", lines: [] });
    } else {
      // Headings aren't expected, but show them as bold lines if they come.
      const text = line.replace(/^#{1,6}\s+(.*)$/, "**$1**");
      if (last?.kind === "p" && last.lines.length) last.lines.push(text);
      else out.push({ kind: "p", lines: [text] });
    }
  }
  return out.filter((b) => (b.kind === "p" ? b.lines.length > 0 : b.items.length > 0));
}

export function Markdown({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  return (
    <div className="space-y-2">
      {blocks(text).map((block, i) => {
        if (block.kind === "p") {
          return (
            <p key={i}>
              {block.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(line, onNavigate)}
                </Fragment>
              ))}
            </p>
          );
        }
        const List = block.kind;
        return (
          <List key={i} className={List === "ul" ? "space-y-1 pl-4 [list-style:disc]" : "space-y-1 pl-5 [list-style:decimal]"}>
            {block.items.map((item, j) => (
              <li key={j} className="pl-0.5 marker:text-faint">
                {inline(item, onNavigate)}
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
