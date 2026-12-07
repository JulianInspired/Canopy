# Canopy

A calm studio for sharing, reviewing and approving creative work. Drop or paste designs, collect numbered pin feedback on a gridded notebook canvas, stack versions, compare them side by side, and send clients a link that they can view instantly. To leave feedback or approve, they continue with Google.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS v4 · Lucide · Supabase (Postgres, Auth with Google, Storage, Realtime) · Vercel

Setup instructions are in **[SETUP.md](SETUP.md)**. The full database schema is in **[supabase/schema.sql](supabase/schema.sql)**.

## Routes

| Route | What it is |
| --- | --- |
| `/login` | Continue with Google (`?next=` returns you where you were) |
| `/home` | **Home**: Fern's briefing for you (what's due, what's late, what's waiting on you) |
| `/projects` | **Projects**: every project with status, priority, start and due dates and assignee, in five views. **List** (grouped by status). **Board** (Kanban, drag between statuses). **Timeline** (Gantt, drag bars to reschedule). **Calendar** (month grid; drag bars to move them, drop projects from the "No due date" tray onto a day, + on a day adds one due then). **Gallery** (projects with an image as picture cards showing their latest upload, and the rest as compact tiles under "No images yet", with its own search, filters for status, assignee, priority, due, folder and team, and sorting). The chosen view is remembered per device. `?project=<id>` opens a project's brief and canvas links; `?view=gallery` (or `list`, `board`, `timeline`, `calendar`) picks the view |
| `/activity` | **Activity**: Fern's recap of the last day, then who did what across the workspace, told as short paragraphs, newest first |
| `/requests` | **Requests** inbox: design requests from the Request form. Accept one to make it a project, or decline it. **Embed form** gives a link and iframe code for other sites |
| `/request` | The Request form on its own; Canopy shows it in a pop-up iframe (`?in=panel`) |
| `/embed/request/[key]` | Public Request form for other sites to embed (`[key]` is the workspace's private request key) |
| `/projects/[id]` | **Canvas** tab: every canvas in the project. Drop or paste files for new ones, **+** for a blank canvas, drop onto a card for a new version |
| `/projects/[id]/board` | **Review**: drag canvases between Draft → In Review → Changes Requested → Blocked → Approved |
| `/projects/[id]/brief` | **Brief**: autosaving project notes, the project's task details, and an approval breakdown |
| `/projects/[id]/activity` | **Activity**: Fern's recap of the project and its story so far, plus an approvals log with reviewer identity and time |
| `/projects/[id]/creatives/[assetId]` | Full-screen canvas: images and text labels with pins (`?pin=` deep-links to a pin, `?v=` to a version). The URL keeps the original `creatives` name so old links work |
| `/share/[token]` | Public review page (`?asset=`, `?pin=`, `?v=`) |
| `/api/share/[token]` | Validates a share token and returns the bundle and signed image URLs |
| `/api/requests` | Files a request (as the signed-in member, or with an embed key) and sends it by Slack or email |
| `/api/assistant` | Ask Canopy: streams Claude's replies (newline-delimited JSON), runs its lookups as the signed-in member, and saves changes they confirm |
| `/api/requests/upload` | Embedded forms only: a one-time signed link to upload a reference image |
| `/api/invites/email` | Invite to Collab: emails the people an owner just invited, through Resend |
| `/auth/callback`, `/auth/signout` | OAuth return leg and sign-out |
| `/demo` | Sample-data canvas preview (development only) |
| `/demo/tasks` | Sample-data Projects preview: List, Board, Timeline and Calendar (development only) |

`/tasks` and `/dashboard` were the Tasks page and the Whiteboard before they became views of Projects. They redirect there (`next.config.ts`), so old links and bookmarks still work.

**Names.** Pages are named for what's on them, and each thing has one home: **Home** (Fern's briefing; Fern is still the name of the assistant on it), **Projects** (every view of every project), **Requests** and **Activity**. A project's own tabs are **Canvas**, **Review** (canvases by review status), **Brief** and **Activity**.

**Colours.** Each colour means one thing, for projects and canvases alike (the key is at the top of `globals.css`):

| Colour | Means |
| --- | --- |
| Light grey | Not started |
| Dark grey | On hold (paused on purpose) |
| Yellow | Underway: In progress, Draft |
| Blue | In review |
| Orange | Changes requested, due within two days |
| Red | Act now: Blocked, overdue, Urgent priority |
| Green | Done: Completed, Approved |

Priority is drawn as signal bars (one, two or three for Low, Medium and High; Urgent is a red square with an exclamation mark), so yellow and orange only ever mean a status. A team shows as a small coloured dot by its name, never as a filled pill. Inside a status group of the List view, the status column is a dot and a word rather than a solid pill, since the group heading already says it. On-hold and completed projects never show their due date as late or close.

**Teams.** Projects belong to a team: Retail, EComm, Operations, Marketing or Cat. Man (migrations 007 and 011). The workspace switcher picks a team, and Projects, Activity and the sidebar then show only that team's projects (All teams shows everything). The choice is remembered per device. The sidebar groups projects by status (drag a project onto another status to change it), and the Projects timeline has status chips that double as its colour legend and filter.

**Sidebar.** It remembers whether you left it expanded or collapsed (per device). In the project list, only **In progress** starts open on each page load; the other status groups start folded, and you can open them as needed. Hovering the card lifts it slightly.

**Phones and installing.** Below 768px wide the sidebar gives way to a top bar (team switcher, search, the notifications bell, Invite to Collab, your photo) and bottom tabs: Home, Projects, **+** (new request), Requests and Activity. Projects offers the List view (two lines per project) and the Gallery on phones; the board, timeline and calendar need room and dragging. Holding a finger on anything with a right-click menu opens that menu (`shell/touch.ts`); the project Review tab's menu also has **Move to** for each review status, since phones can't drag. Canopy is installable: `app/manifest.ts` and the icons (from `scripts/generate-app-icons.mjs`, which draws them from the logo) let people add it to the iPhone home screen (Safari → Share → **Add to Home Screen**) or install it from Chrome. **Install Canopy** sits at the bottom of the sidebar and in your photo's menu (`shell/install.tsx`), until Canopy runs as an installed app: in Chrome and Edge it opens the browser's own install prompt (caught early by a tiny script in `app/layout.tsx`); in Safari, on iPhone, on Android and in Firefox it shows that browser's steps. A one-time hint above the phone tabs says the same; dismissing it is remembered per device.

**Reviewing on a phone.** A canvas (and a share link) fills the screen: pinch to zoom, drag to look around, double-tap to zoom in on a spot or back out to fit. Taps only drop pins while **Comment** is on in the bar under the canvas, so looking around never leaves stray pins; the new comment is written in a box docked at the bottom. The comments list rises as a sheet over the lower half (tap the speech bubble, or tap a pin to open its thread); pull its handle down or tap the design to close it, and the pin you're on slides into the part still showing. **Approve** sits in the same bar, with Request changes in its menu. Copy link, feedback summary, Share and Show pins are in the header's **⋯**, along with Previous / Next canvas. Moving and adding images stays on computers. On phones every text box types at 16px, so iPhone doesn't zoom the page when you tap into one. Not built yet: push notifications (ROADMAP step 7).

**People and invites.** **Invite to Collab** is the dark rounded-square icon next to your photo at the top right of every page (drawn like the Canopy mark). It opens a popover with the invite form, the pending invites and everyone in the workspace. It's also in the workspace switcher. Members see the same icon as **People**, a read-only list. Owners invite coworkers by email as a member or an owner (migration 012). Anyone who has signed in to Canopy before joins straight away, and the empty personal workspace they got on that first sign-in is removed if they never used it. Everyone else is listed under **Invited** and joins the first time they sign in with Google, without getting a workspace of their own. With Resend set up (`INVITES_EMAIL_FROM`), Canopy emails each new person a link to the site, and the inviter is the reply-to. Without it, or on localhost, the dialog offers **Email in Gmail**, a ready-made draft in the owner's own Gmail; **Copy link** copies the link. The link is `NEXT_PUBLIC_SITE_URL`, or the address Canopy is open at. Owners can cancel invites and remove members; a workspace always keeps one owner. Steps are in SETUP.md, step 5.

**Requests.** Anyone can ask the design team for work from **Requests** in the sidebar (or its **+**): a short glass-style form with what they need, the team, a needed-by date and details, sent by Slack or Email as they choose (migration 008). **References** takes up to 6 images (PNG, JPG, WebP or GIF, 10 MB each): drop them, browse, or paste a screenshot with ⌘V. On phones and tablets the drop zone becomes **Take photo** (straight to the back camera) and **Choose photos**. Before uploading, photos are redrawn at most 2560px on the long side as JPEG (`lib/shrink-image.ts`), so a 4000px phone photo sends in a second or two instead of several MB, and the photo's metadata (including where it was taken) is left behind. A PNG over 10 MB, like a big screenshot, is shrunk the same way instead of being turned away; smaller PNGs and GIFs go as they are. HEIC photos are converted where the browser can read them (Safari). Canvas uploads are never shrunk: proofing needs the original file. They upload straight away into `<workspace>/requests/<request>/` in the private bucket (migration 009); embedded forms get one-time signed upload links from the server. The form runs in an iframe, so the same form can sit on other sites through **Embed form**, where people add their name and email. Every request lands in the Requests inbox, which follows the team filter (requests with no team show for every team). **Accept** turns one into a Not started project with its team, due date and details as the brief, and puts any reference images on a **References** canvas in it. Click a thumbnail in the inbox to see it full size. The email attaches the images; the Slack message says how many there are. Slack and email are optional server settings (SETUP.md); without them requests stay in the inbox.

**Ask Canopy** (parked 2026-12-05: hidden while `ASK_CANOPY_ENABLED` in `src/lib/assistant/protocol.ts` is false). A chat panel on the right (sidebar → **Ask Canopy**, the sparkle on the full-screen canvas, or ⌘J / Ctrl+J). People ask about deadlines, open feedback, requests, recent activity or who is on what; Claude looks it up with Canopy's tools and answers with links. It can also turn a description typed in plain words into a new project or a design request with the right fields filled in, update a project (status, priority, team, dates, assignee), or set a canvas's review status, but only after the person presses **Confirm** on a card showing the change. Lookups and changes run in `/api/assistant` with the person's own Supabase session, so Row Level Security applies as everywhere else. The agent itself (Claude Opus 5.5 on Anthropic's Managed Agents) is defined in `agents/ask-canopy/` and created with `scripts/setup-ask-canopy.mjs`; each chat has a spend cap. Setup, cost and data notes are in SETUP.md. The chat keeps streaming while you move between pages, and lasts for the browser tab.

**Activity feed.** Both Activity feeds (the Activity page, `dashboard-activity.tsx`, and a project's Activity tab, `project/activity-log.tsx`) read like someone catching you up rather than a log. They draw on the activity log (canvas uploads, pins, replies, status changes and approvals, plus changes to a project's status, assignee, due date and priority), and the Activity page adds new projects and requests coming in, accepted and declined. `lib/story.ts` folds those events into **moments**: what happened in one project in one sitting (steps under 45 minutes apart, two hours at most), written as a few sentences in the order it happened ("About 20 minutes ago, Ana uploaded v3 of Tote bag in Holiday Swag, left two pins and sent it for review. Sam then approved it."). Each moment opens with when ("Just now", "This morning", "Earlier"), names each canvas once and says "it" after that, and quotes what people wrote (the last three comments or review notes) as speech bubbles linking to the pin. Several people commenting on one canvas read as a conversation ("Ana, Sam and you went back and forth on Poster: five comments on pin 1"). One person's changes to several projects become one sentence per kind of change ("You put four projects on hold: …"). Changes that end where they started are left out. Above the story, Fern sums up the last day (who's been busy, where, how many comments, new canvases, approvals and so on, then the most recent thing), or says how long it's been quiet. On a project's tab she also says how many canvases are approved. A green line marks what's new since your last visit (remembered per device, separately for each project). Moments that arrive while the page is open flash green with a **New** chip, as on Home. Like Fern, it's plain code with no AI service or API key, and the wording (`fern-text.tsx` draws it) varies a little but holds still between refreshes. The Activity page follows the team filter, can be narrowed to one kind of event or one person, and refreshes every minute and when you come back to the tab. Project changes and request decisions need migration 010; quick changes by one person within 10 minutes fold into one entry, and changes made outside the app (scripts, the Supabase dashboard) aren't logged.

**Notifications** (migration 013). The bell left of Invite to Collab, on every page including the full-screen canvas, shows how many are unread and lists the latest 40 for the current workspace. You hear when someone @mentions you, replies in a thread you're part of, leaves a new pin on a canvas you added or on a project assigned to you, approves or requests changes on one of those, or assigns you a project. Never for your own actions, at most one per person per comment (a mention beats the rest), and share-link guests have no inbox. Database triggers write them (`notify_on_comment`, `notify_on_assign`, `notify_on_approval`), so comments from share links count too. Each row links to the pin, the canvas or the project; **Mark all read** clears the count. New ones arrive live: the bell listens with Realtime Postgres Changes, which only sends people their own rows, and it also refreshes every minute and when you come back to the tab. Deleting a comment removes its notifications; being taken off a project before you read the "assigned" one removes it; anything older than 120 days is dropped. Before migration 013 the bell stays hidden. `providers/notifications.tsx` holds the list for the page; `shell/notifications.tsx` draws it.

**@mentions** (migration 013). In any comment or reply box on a canvas, typing **@** lists your teammates (not yourself). Arrow keys move, Enter or Tab picks, Escape closes only the list. The name goes into the comment as plain "@Name" text, so it reads the same in the Activity feed, notifications and copied summaries, and it's picked out in grey in the comments list. Who was named is worked out from the text when you post (`mentionsIn` in `ui/mention-textarea.tsx`) and saved in `comments.mentions`. The database only notifies people in the workspace, whatever the browser sends. Share-link guests don't get the @ list. Before migration 013 the comment still posts; nobody is notified.

**Search.** ⌘K (Ctrl+K on Windows), **Search** at the top of the sidebar, or the magnifier in the phone top bar, from any page including the full-screen canvas. With nothing typed it shows your recent projects and every page (Projects' five views, New request). Typing finds projects by name, or by words in their brief (all teams, not just the one picked), and, from two letters on, canvases by title, comments by their text, and requests by title. Every search runs with your own session, so Row Level Security means you only find what you could already open. Arrow keys and Enter, or click; Escape closes. Results open the pin, the canvas, the project's details or the request. `components/search/search.tsx`; the queries are `searchWorkspace` in `lib/data.ts`.

**Keyboard focus in pop-ups.** Dialogs, the photo viewers, the Request pop-up, search, and the Invite to Collab and Notifications popovers all share `ui/focus-trap.ts` (the two popovers also share `ui/popover.ts`). When one opens, focus moves into it: a field marked autoFocus, else the first control (skipping the header ✕). Tab and Shift+Tab stay inside it. Escape closes only the top pop-up when they stack, and leaves it open while a menu inside it is open. On close, focus goes back to what opened it. Menus hand focus back to their own button when they close, so a dialog opened from a ⋯ menu returns focus to that button.

**Right-click menus.** Projects (sidebar and every Projects view), folders (sidebar), canvas cards (Canvas and Review tabs) and items on a canvas each have a right-click menu with their actions: open, copy link, rename, mark complete, move, delete, and on a canvas enlarge, copy image, replace, edit text, bring to front, send to back. Empty canvas space offers Add text here and Fit to screen. Shift + right-click, and right-clicking in a text field, still give the browser's own menu. Project actions live in `shell/project-actions.tsx` and canvas actions in `project/canvas-actions.tsx`, so the "⋯" menus and right-click menus stay the same.

## Folder structure

```
supabase/schema.sql          Base install: tables, RLS, triggers, share RPCs, storage bucket + policies
supabase/migrations/         Numbered changes applied after the base install (run in order)
agents/ask-canopy/           Ask Canopy's agent: agent.json (model, tools), system.md (instructions), environment.json, lock.json (IDs)
scripts/setup-ask-canopy.mjs Creates or updates that agent on the Claude Platform
src/
  proxy.ts                   Session refresh + route guard (Next 16's renamed middleware)
  app/
    (app)/                   Signed-in shell with the left sidebar
      home/, projects/, requests/, activity/
      projects/[id]/         Project header + subtle tabs (layout) and the four tabs
    (proof)/                 Full-screen routes (no sidebar)
      projects/[id]/creatives/[assetId]/
    share/[token]/           Public review page
    api/share/[token]/       Share bundle + signed URLs
    auth/, login/, demo/
  components/
    ui/                      Button, Modal, Menu, Avatar, StatusPill/Select, Toast, dialogs, focus trap, top-bar popover, MentionTextarea (the @ list)…
    shell/                   AppShell, Sidebar (workspaces · projects by status), phone top bar and tabs, long-press menus (touch.ts), Install Canopy (install.tsx) and the phone install hint, AccountMenu (bell, Invite to Collab icon and popover + your photo, top right), Notifications (the bell's list), PeopleDialog (Invite to Collab, members), Logo
    search/                  ⌘K search: the shortcut, the window, matching and ranking
    providers/               Workspace, Notifications (the bell's list, live), Project (assets, live sync, uploads), Uploads tray
    project/                 Gallery (Canvas tab), Board (Review tab), Brief, Activity, ShareDialog, ProjectFrame
    activity/                The Activity page, and the story feed both Activity feeds share (Fern's recap, moments, quotes)
    fern/                    Home (Fern's briefing), her mark, and how her sentences are drawn (fern-text.tsx)
    tasks/                   The Projects page: TaskList (header, views), List, Board, Timeline, Calendar, Gallery, the shared pickers (fields.tsx: status, priority bars, team, assignee, dates)
    proof/                   PageCanvas (images, labels, pins, zoom/pan, pinch), ProofWorkspace, CommentsPanel, phone review (sheet, composer, bar), MemberProof, page thumbnails
    share/                   ShareView (guest gallery and canvas, sign-in gate)
    requests/                RequestForm (liquid glass), ReferenceImages, RequestPanel (pop-up iframe), RequestsInbox, AttachmentViewer
    assistant/               Ask Canopy panel, its chat store (survives page changes) and a safe Markdown renderer
  lib/
    data.ts                  Member data access (RLS)
    share.ts                 Guest data access (SECURITY DEFINER RPCs)
    requests.ts              Request validation shared by the form and the API
    request-delivery.ts      Server only: Slack webhook and Resend email for new requests
    invite-message.ts        Invite wording, the link to Canopy and the Gmail draft link
    invite-email.ts          Server only: Resend email for invites
    rate-limit.ts            Server only: in-memory limits for the public request endpoints
    assistant/               Ask Canopy: tools (server only), config (server only), protocol shared with the panel
    creatives.ts, upload.ts  Uploads with progress and version stacking
    clipboard.ts             Copy image bitmap, rich text and links
    feedback.ts              "#1 [Open] Comment — Author" summaries
    fern.ts                  Fern's briefing on Home, worked out from the workspace (no AI)
    story.ts                 The Activity feeds as a story: events folded into moments and sentences, and the recap
    realtime.ts              Broadcast-based live sync
    navigate.ts              Opening links in the app (a full load when only ?pin= or ?project= changes)
    supabase/                Browser, server, proxy and admin clients
```

## How access works

- **Members** belong to a workspace (`workspace_members`). Every table read and write goes through RLS helpers (`is_workspace_member`, `can_access_project`, `can_access_asset`). Storage objects live at `<workspace>/<project>/<asset>/<version>.<ext>` (images added to a page: `…/<asset>/items/<item>.<ext>`) and use the same check.
- **Invites** (`workspace_invites`): only owners can read or cancel them, and new ones go through `invite_to_workspace()`, which checks the caller is an owner. Invitees never read the table: on sign-in, `handle_new_user` (or `handle_user_confirmed`, if the email is confirmed a moment later) uses up the invites for their confirmed email. Owners remove members through the existing `workspace_members` delete rule, and a trigger keeps the last owner from being removed. `/api/invites/email` runs with the owner's own session and only emails addresses invited to that workspace or already in it, so it can't send mail to anyone else.
- **Pages**: each version of a creative is a page of `canvas_items` (images and text labels, in page units where 1 = 1px at 100%). Pins anchor to an image (`comments.item_id`, x/y as percentages of it), so they move with it. Only the latest version's page can change; `add_version` carries the page forward and swaps in the new file.
- **Guests** never query tables. `get_share_bundle(token)` and the `share_*` functions validate the token, its expiry, the email allow-list (checked against the Google email in the JWT) and the permission level on every call. Viewing works anonymously. Commenting and approving require sign-in, so every pin and approval is tied to a real Google identity.
- **Images** stay in a private bucket. Members sign URLs with their own session. Guests get one-hour signed URLs from `/api/share/[token]`, issued only for links the database has just validated.
- **Live updates**: after any write, the client sends a data-free ping on `canopy:project:<id>` (Supabase Realtime Broadcast). Teammates and guests refetch through their own access path, so a ping can never leak content.
- **Notifications** (`notifications`, migration 013): each row belongs to one person, who can read it (while still in that workspace), mark it read (only `read_at` can change) or clear it. Nobody can write one over the API; the triggers that do run as the database and check the recipient is in the workspace. The bell's live updates use Realtime Postgres Changes on that table, which applies the same read rule per subscriber.

## Canvas shortcuts

| Key | Action |
| --- | --- |
| `V` | Select tool: click to select, drag to move, corner handle to resize |
| `C` | Comment tool: click an image to drop a pin |
| `T` / double-click empty space | New text label |
| Double-click an image / `Enter` | Enlarge in the lightbox (`←` `→` to step through) |
| Double-click a label | Edit it (`Esc` or ⌘/Ctrl+Enter to finish) |
| `Delete` / `Backspace` | Remove the selected item |
| Scroll / trackpad | Pan |
| Pinch or ⌘/Ctrl + scroll | Zoom around the cursor |
| Space + drag | Pan |
| `+` `-` `0` `1` | Zoom in, zoom out, fit, 100% |
| `P` | Show/hide pins |
| `Shift` + `C` | Compare versions |
| `←` `→` | Previous/next creative |
| `Esc` | Cancel pin, deselect, exit compare |
| `@` in a comment | Mention a teammate (↑ ↓, Enter or Tab to pick) |
| ⌘/Ctrl + K | Search Canopy (works on every page) |
| ⌘/Ctrl + V | Gallery: paste a screenshot or Figma frame as a new creative. Canvas: add pasted images (or text, as a label) to the page |
| Drop files | Gallery: new creatives, or onto a card for a new version. Canvas: add them to the page where you drop |
| ⌘/Ctrl + Z | Undo the last canvas edit: moving, resizing, layer order, label text and style, adding or deleting. Each canvas keeps its own history while it's open |
| ⇧⌘Z / Ctrl + Shift + Z / Ctrl + Y | Redo |

Undo also works outside the canvas: ⌘/Ctrl + Z undoes project edits made in Projects, the sidebar or a project page (name, status, priority, team, dates, assignee, folder and order). A toast says what was undone. While you're typing in a field, the keys are left to that field. Not undoable: creating or deleting projects, folders and canvases, comments, approvals, new versions, deleting an image that has comment pins, and brief text (the brief box has the browser's own undo).

## Scripts

```bash
npm run dev        # local development
npm run build      # production build
npm run lint       # ESLint
npx tsc --noEmit   # type-check
```
