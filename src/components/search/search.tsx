"use client";

import {
  Activity,
  CalendarDays,
  ChartGantt,
  FileImage,
  FolderOpen,
  Inbox,
  Kanban,
  LayoutGrid,
  List,
  MessageSquare,
  Plus,
  Search,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { FernMark } from "@/components/fern/fern-mark";
import { useWorkspace } from "@/components/providers/workspace";
import { useRequestPanel } from "@/components/requests/request-panel";
import { Avatar } from "@/components/ui/avatar";
import { useFocusTrap } from "@/components/ui/focus-trap";
import { Spinner } from "@/components/ui/misc";
import * as data from "@/lib/data";
import { useNow } from "@/lib/hooks";
import { openInApp } from "@/lib/navigate";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { Project } from "@/lib/types";
import { cn, displayName, PROJECT_STATUS_META, timeAgo } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Opening it: ⌘K / Ctrl+K anywhere, the sidebar's Search, the phone top bar.
// ---------------------------------------------------------------------------
const SearchContext = createContext<() => void>(() => {});

/** Opens search. */
export function useOpenSearch() {
  return useContext(SearchContext);
}

const noSubscribe = () => () => {};
const shortcutLabel = () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl+K");

/** "⌘K" on a Mac, "Ctrl+K" elsewhere (⌘K while the page hydrates). */
export function useSearchShortcut() {
  return useSyncExternalStore(noSubscribe, shortcutLabel, () => "⌘K");
}

/** Mounts search for a signed-in member: the ⌘K shortcut and the search window. Inside the workspace provider. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const show = useMemo(() => () => setOpen(true), []);

  return (
    <SearchContext.Provider value={show}>
      {children}
      {open && createPortal(<SearchWindow onClose={() => setOpen(false)} />, document.body)}
    </SearchContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------
const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

/** Every typed word starts a word in `text` (so "spr fly" finds "Spring flyer"). */
function wordsMatch(text: string, query: string[]): boolean {
  const have = words(text);
  return query.every((q) => have.some((w) => w.startsWith(q)));
}

/** The first place the typed text appears, in bold. */
function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-inherit">{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

/** Some words either side of the match, so long comments still show why they came up. */
function snippet(text: string, query: string, around = 48): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0 || flat.length <= around * 2) return flat;
  const start = Math.max(0, at - around);
  const end = Math.min(flat.length, at + query.length + around);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}

function rankProject(project: Project, q: string, query: string[]): number {
  const name = project.name.toLowerCase();
  if (name.startsWith(q)) return 0;
  if (wordsMatch(project.name, query)) return 1;
  if (name.includes(q)) return 2;
  if (`${project.brief} ${project.description}`.toLowerCase().includes(q)) return 3;
  return -1;
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------
interface Option {
  key: string;
  icon: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** Where it goes, or what it does. */
  href?: string;
  run?: () => void;
}

interface Section {
  label: string;
  options: Option[];
}

const REQUEST_STATUS_LABEL = { new: "New", accepted: "Accepted", declined: "Declined" } as const;

function SearchWindow({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const db = getSupabaseBrowser();
  const router = useRouter();
  const openRequest = useRequestPanel();
  const now = useNow();
  const panel = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<(data.SearchResults & { q: string }) | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useFocusTrap(panel, true, { onEscape: onClose });

  const q = query.trim();
  const workspaceId = ws.workspace?.id ?? null;

  // Canvases, comments and requests come from the database, a moment after typing stops.
  useEffect(() => {
    if (q.length < 2 || !workspaceId) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      data
        .searchWorkspace(db, workspaceId, q)
        .then((results) => {
          if (!alive) return;
          setRemote({ ...results, q });
          setFailed(null);
        })
        .catch(() => alive && setFailed(q));
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [db, q, workspaceId]);

  const results = remote?.q === q ? remote : null;
  const searching = q.length >= 2 && !results && failed !== q;

  const sections = useMemo<Section[]>(() => {
    const lower = q.toLowerCase();
    const query = words(q);
    const pages: Array<Option & { label: string; keywords: string }> = [
      { key: "p:home", label: "Home", keywords: "fern today briefing", icon: <FernMark className="size-4" />, href: "/home" },
      { key: "p:projects", label: "Projects", keywords: "list tasks", icon: <FolderOpen className="size-4" />, href: "/projects" },
      { key: "p:list", label: "List", keywords: "projects view", icon: <List className="size-4" />, href: "/projects?view=list" },
      { key: "p:board", label: "Board", keywords: "projects view kanban", icon: <Kanban className="size-4" />, href: "/projects?view=board" },
      { key: "p:timeline", label: "Timeline", keywords: "projects view gantt schedule", icon: <ChartGantt className="size-4" />, href: "/projects?view=timeline" },
      { key: "p:calendar", label: "Calendar", keywords: "projects view due dates", icon: <CalendarDays className="size-4" />, href: "/projects?view=calendar" },
      { key: "p:gallery", label: "Gallery", keywords: "projects view whiteboard images", icon: <LayoutGrid className="size-4" />, href: "/projects?view=gallery" },
      { key: "p:requests", label: "Requests", keywords: "inbox", icon: <Inbox className="size-4" />, href: "/requests" },
      { key: "p:activity", label: "Activity", keywords: "feed history", icon: <Activity className="size-4" />, href: "/activity" },
      { key: "a:request", label: "New request", keywords: "file ask brief create", icon: <Plus className="size-4" />, run: openRequest },
    ].map((page) => ({ ...page, title: <Highlight text={page.label} query={q} /> }));
    const goTo = q ? pages.filter((p) => wordsMatch(`${p.label} ${p.keywords}`, query)) : pages;

    const projectOption = (project: Project): Option => {
      const status = PROJECT_STATUS_META[project.status];
      const inBrief = q && !project.name.toLowerCase().includes(lower) && !wordsMatch(project.name, query);
      return {
        key: `project:${project.id}`,
        icon: <span className={cn("size-2.5 rounded-full", status.dot)} />,
        title: <Highlight text={project.name} query={q} />,
        meta: inBrief ? `Brief: ${snippet(`${project.brief} ${project.description}`, q, 36)}` : status.label,
        href: `/projects?project=${project.id}`,
      };
    };
    const projects = q
      ? ws.projects
          .map((p) => ({ p, rank: rankProject(p, lower, query) }))
          .filter((x) => x.rank >= 0)
          .sort((a, b) => a.rank - b.rank || b.p.updated_at.localeCompare(a.p.updated_at))
          .slice(0, 8)
          .map((x) => projectOption(x.p))
      : [...ws.visibleProjects].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5).map(projectOption);

    const list: Section[] = [];
    if (!q) {
      list.push({ label: "Recent projects", options: projects }, { label: "Go to", options: goTo });
      return list.filter((s) => s.options.length);
    }
    list.push({ label: "Projects", options: projects });
    if (results) {
      list.push({
        label: "Canvases",
        options: results.canvases.map((c) => ({
          key: `canvas:${c.id}`,
          icon: <FileImage className="size-4" />,
          title: <Highlight text={c.title} query={q} />,
          meta: c.project.name,
          href: `/projects/${c.project.id}/creatives/${c.id}`,
        })),
      });
      list.push({
        label: "Comments",
        options: results.comments.map((c) => ({
          key: `comment:${c.id}`,
          icon: c.author ? <Avatar profile={c.author} size={18} /> : <MessageSquare className="size-4" />,
          title: <Highlight text={snippet(c.body, q)} query={q} />,
          meta: `${displayName(c.author)} on ${c.asset.title} · ${c.asset.project.name} · ${timeAgo(c.created_at, now)}`,
          href: `/projects/${c.asset.project_id}/creatives/${c.asset.id}?pin=${c.parent_id ?? c.id}`,
        })),
      });
      list.push({
        label: "Requests",
        options: results.requests.map((r) => ({
          key: `request:${r.id}`,
          icon: <Inbox className="size-4" />,
          title: <Highlight text={r.title} query={q} />,
          meta: [REQUEST_STATUS_LABEL[r.status], r.requester_name, timeAgo(r.created_at, now)].filter(Boolean).join(" · "),
          href: `/requests?request=${r.id}`,
        })),
      });
    }
    list.push({ label: "Go to", options: goTo });
    return list.filter((s) => s.options.length);
  }, [now, openRequest, q, results, ws.projects, ws.visibleProjects]);

  const options = sections.flatMap((s) => s.options);
  /** Where each section's rows start in `options`. */
  const starts = sections.map((_, at) => sections.slice(0, at).reduce((sum, s) => sum + s.options.length, 0));
  const current = Math.min(active, Math.max(0, options.length - 1));

  // Keep the highlighted row in view while arrowing through.
  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current, listId]);

  const choose = (option: Option | undefined) => {
    if (!option) return;
    onClose();
    if (option.run) option.run();
    else if (option.href) openInApp(router, option.href);
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-start justify-center px-3 pt-[max(env(safe-area-inset-top),12px)] md:pt-[12vh]">
      <div className="absolute inset-0 animate-fade-in bg-[#1f1f1e]/20 backdrop-blur-[3px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Search Canopy"
        className="relative flex max-h-[min(620px,calc(100dvh-24px))] w-[640px] max-w-full animate-pop-in flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop md:max-h-[min(620px,76vh)]"
      >
        <div className="flex items-center gap-2.5 border-b border-line-soft px-4">
          {searching ? <Spinner className="size-[18px] shrink-0" /> : <Search className="size-[18px] shrink-0 text-faint" />}
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!options.length) return;
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive((current + step + options.length) % options.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(options[current]);
              }
            }}
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={options.length ? `${listId}-${current}` : undefined}
            placeholder="Search projects, canvases, comments, requests…"
            spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <kbd className="hidden rounded-md border border-line px-1.5 py-0.5 font-sans text-[11px] text-faint md:inline">Esc</kbd>
        </div>

        <div id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {sections.map((section, at) => (
            <div key={section.label} role="group" aria-label={section.label} className="pb-1">
              <div className="px-2.5 pt-2 pb-1 text-[11.5px] font-medium tracking-wide text-faint uppercase">{section.label}</div>
              {section.options.map((option, n) => {
                const i = starts[at] + n;
                return (
                  <div
                    key={option.key}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === current}
                    onMouseMove={() => i !== current && setActive(i)}
                    onClick={() => choose(option)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-[13.5px]",
                      i === current ? "bg-ink text-white" : "text-ink",
                    )}
                  >
                    <span className={cn("flex size-5 shrink-0 items-center justify-center", i === current ? "text-white" : "text-muted")}>
                      {option.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.title}</span>
                      {option.meta && (
                        <span className={cn("block truncate text-[12px]", i === current ? "text-white/70" : "text-faint")}>{option.meta}</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
          {q.length >= 2 && results && options.length === 0 && (
            <p className="px-4 py-10 text-center text-[13px] text-muted">Nothing matches &ldquo;{q}&rdquo;.</p>
          )}
          {failed === q && q.length >= 2 && (
            <p className="px-4 py-3 text-center text-[12.5px] text-muted">Couldn&rsquo;t search canvases and comments just now. Projects still show.</p>
          )}
          {q.length === 1 && (
            <p className="px-4 pt-1 pb-3 text-[12px] text-faint">Type one more letter to search canvases, comments and requests.</p>
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-line-soft px-4 py-2 text-[11.5px] text-faint md:flex">
          <span>
            <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> to move
          </span>
          <span>
            <kbd className="font-sans">↵</kbd> to open
          </span>
          <span className="ml-auto">Searches everything in {ws.workspace?.name ?? "this workspace"}</span>
        </div>
      </div>
    </div>
  );
}
