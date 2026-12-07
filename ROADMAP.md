# Canopy roadmap

Ordered from easiest to hardest. Two items move earlier than their size alone suggests: hosting (step 5) comes before Slack and MCP, because both need a public URL. Effort is rough focused build time, not calendar time.

| # | Step | Effort | Needs first |
| --- | --- | --- | --- |
| 1 | ✅ UI polish: avatar footer, hover highlighter (black since 2026-12-06), floating comments card, bright statuses (+ Blocked) | done | — |
| 2 | ✅ Multi-image pages: several images and text labels on one creative's canvas, with pins and a lightbox | done | — |
| 3 | ✅ Install as a Windows / macOS app | done | — |
| 4 | Archive and declutter older projects | 1 day | — |
| 5 | Host it for the team, with teammate invites | 1–2 days | Company accounts + subdomain (decision E) |
| 6 | Slack notifications | 1–3 days | Step 5; decision C |
| 7 | Mobile app without the app stores | 2–4 days | Steps 3 and 5 |
| 8 | Custom MCP + agentic status updates | 3–5 days | Step 5 |
| 9 | Project tracking, tickets, calendar, then Smartsheet | 1–2 weeks, plus 3–5 days for Smartsheet | Step 4; decision D |

## Decisions needed

| | Question | My suggestion |
| --- | --- | --- |
| A | Which status gets which color: yellow, blue, orange, red? | Draft = yellow, In Review = blue, Changes Requested = orange. Red reads as "stop", so it fits a new **Blocked / Rejected** status (or "Overdue" once there are due dates) better than Approved. Approved stays green unless you'd rather drop green entirely. |
| B | What should dropping several images onto one canvas do? | Show a small chooser: **Stack as versions** (v3, v4, v5 in drop order) or **Add as new creatives** in the project. If you meant several images laid out side by side and movable on one canvas (a moodboard), that's a bigger feature (2–3 days). |
| C | Slack: one channel per project, direct messages to people, or both? Can you install a custom Slack app in your workspace? | Start with a channel per project, then add DMs for mentions and approval requests. |
| D | Smartsheet: should Canopy push updates one way, or sync both ways? Which one is the source of truth? | One-way push first (Canopy → Smartsheet), with Canopy as the source of truth for creative status. |
| E | Domain, hosting and sign-in. **Decided 2026-12-01:** Canopy is an internal Inspired Cannabis tool, run on company accounts, and only staff comment, so the Google app stays **Internal**. Still open: the exact subdomain. | `canopy.inspiredcannabis.ca` on Vercel Pro + Supabase Pro. |

---

## 1. UI polish batch (½–1 day)

All four changes are self-contained styling work with no database changes.

- **Avatar-only account button** (`src/components/shell/sidebar.tsx`, footer): show just the Google photo (initials if there's none). Hovering shows a tooltip with the name and email; clicking still opens the Sign out menu. The collapsed rail already works this way, so this just makes the expanded sidebar match.
- **Orange highlighter on hover** (`src/app/globals.css`, `src/components/ui/button.tsx`, `menu.tsx`, link styles):
  - Text links and text buttons get a marker-style swipe: a bright orange band (e.g. `#FF8A1F` at ~40% opacity) that sweeps left-to-right behind the text over ~180 ms.
  - Icon buttons get a soft orange tint instead.
  - Built as one shared utility class (`.hl`), so it's a single switch to tune or turn off.
  - One caution: today the *active pin* is orange too. I'd move the pin accent to the same bright orange so there's one orange in the system, and keep the highlighter off the canvas itself so it never competes with the artwork.
  - **Changed 2026-12-06:** the highlighter is now solid black (`--color-highlight-wash`, ink `#1f1f1e`; dark buttons sweep a lifted charcoal, `--color-highlight`) and the text over it turns white (unlayered rules at the end of `globals.css`). Inline links get a full-height band so the white text reads. Hover only counts on devices with a real hover, so tapped buttons on phones don't stay highlighted. Project tabs keep their Inspired Orange wash and dark text; pins and selection stay orange.
- **Floating comments card** (`src/components/proof/comments-panel.tsx`, `proof-workspace.tsx`, `canvas.tsx`):
  - The drawer becomes a card inset 12px from the top, right and bottom, with `rounded-xl`, a soft shadow, and the notebook grid visible around it.
  - It floats over the canvas, so fit-to-screen gets a right-side inset matching the card's width.
  - The existing comments toggle still hides it, now with a slide-out animation.
- **Bright status colors** (`src/app/globals.css` tokens + `STATUS_META` in `src/lib/utils.ts`): solid bright fills with dark text, because yellow text on white is unreadable. Everything already reads these colors from one place: board columns, cards, pills and the activity feed. Once decision A is made, this is a token swap.

## 2. Multi-image pages — done

Decision B resolved inside the creative itself (a separate Moodboards tab was built first, then folded in). Each creative's canvas is now a **page**:

- Drop, paste or upload any number of images onto it, or copy in other creatives from the project. Drag to arrange, resize from the corner, and double-click to enlarge.
- Text labels for collaborators come in three sizes, five colors and sticky-note backgrounds.
- Pins sit on a specific image and move with it. Guests on share links see the same page and pin onto any image.
- Versions are snapshots of the page. Uploading v2 carries the layout forward and swaps the selected image (or the only one); older versions are read-only. Compare shows two pages side by side.
- Gallery, board and share cards show a composed thumbnail for multi-image pages.

Follow-ups: multi-select (move several items at once), copying a whole composed page as one image, and alignment guides.

### Original note: drop several images on a creative's canvas

- **Today:** the canvas only uses the first dropped or pasted file as the next version (`proof-workspace.tsx`, the `files[0]` calls).
- **Change:** with two or more files, show the chooser from decision B. Uploads go through the existing progress tray.
  - *Stack as versions:* sequential uploads, so the numbering stays v3 → v4 → v5 in drop order.
  - *Add as new creatives:* reuses the gallery's existing upload path.
- The gallery already handles multi-file drops and pastes. One gap there: dropping several files onto a *card* uses only the first, so it gets the same chooser.

## 3. Install as a Windows / macOS app (½ day)

You don't need a separate native build. Canopy becomes an installable web app (PWA):

- **Add an install manifest:** `app/manifest.ts` (built into Next 16), app icons, and a theme color.
- **Install on Windows and macOS:** Chrome and Edge show **Install Canopy** in the address bar. That gives a standalone window, a taskbar/dock icon and a Start-menu/Launchpad entry. Safari on macOS can use **File → Add to Dock**.
- **Built 2026-12-06:** the manifest and icons shipped with the phone work, and an **Install Canopy** button (bottom of the sidebar, and your photo's menu on phones) opens Chrome or Edge's install prompt, or shows the steps for Safari, iPhone, Android and Firefox.
- **Cross-platform checks:**
  - Shortcut labels already switch between ⌘ and Ctrl.
  - Ctrl+scroll zoom on Windows mice already works.
  - Copying images is supported in Chrome, Edge, Safari, and Firefox 127+.
- **Later, only if needed:** wrap it with **Tauri**, not Electron (much smaller downloads), for native-only features — e.g. auto-importing new screenshots or global hotkeys.

## 4. Archive and declutter older projects (1 day)

- **Lifecycle:** add `archived_at` (and later the full project status from step 9). Archived projects leave the sidebar and dashboard by default. They're still reachable through a **Show archived** filter and search, and archiving can optionally turn off their share links.
- **Idle nudge:** a dashboard banner such as "4 projects have had no activity for 30 days — archive them?", with one click to archive all. Or a per-workspace auto-archive rule (30 / 60 / 90 days).
- **Sidebar:**
  - **Pinned** and **Recent** sections at the top; everything else stays in folders, sorted by last activity.
  - A **⌘K / Ctrl+K quick switcher** that searches projects and creatives, so nothing needs to stay visible to be reachable.
- **Board:** the Approved column collapses after a few days, so it doesn't grow forever.
- **Database:** this is the first schema change after launch. From here on, changes go in `supabase/migrations/NNN_name.sql` rather than editing `schema.sql`, because that file isn't safe to re-run on your live project (see Process notes below).

## 5. Host it for the team (1–2 days)

**Decided 2026-12-01: Canopy is an internal Inspired Cannabis tool.** It's a web app on Vercel, with automatic deploys from GitHub and a preview link for every change. Everything runs on company-owned accounts, so it doesn't depend on one person's logins. Billing, public sign-up, and terms and privacy pages aren't needed.

**Accounts and approvals (you, or whoever holds the company accounts):**

- **GitHub:** a private repo under a company GitHub organization, with at least one other admin.
- **Vercel Pro:** a company-owned team, about $20 per month for each person who deploys. People who only use Canopy don't need seats. (The free Hobby plan is for non-commercial use only.)
- **Supabase Pro:** upgrade the existing project in the Inspired Cannabis org, $25 per month. Free projects pause after a week of inactivity and have no daily backups.
- **Domain:** a subdomain such as `canopy.inspiredcannabis.ca`. Whoever manages the inspiredcannabis.ca DNS adds one record that Vercel provides.

Estimated total: about $45 per month (check current pricing).

**Setup and code (me):**

1. Put the folder under Git and push it to the repo.
2. Import it into Vercel, add the three environment variables, and attach the domain.
3. Add the domain to the Supabase redirect URLs and the Google OAuth JavaScript origins (SETUP.md, step 2).
4. Add a second Supabase project for staging. Migrations then run from the Supabase CLI, on staging first, instead of being pasted into the SQL editor.
5. Add error alerts (for example Sentry). `/demo` is already hidden in production unless `NEXT_PUBLIC_ENABLE_DEMO=1`.

**Security fixes before launch (found 2026-12-05):**

- ✅ **Email sign-up (turned off 2026-12-06):** Supabase → Authentication → Sign In / Providers → **Email** is now off, so the only way to make an account is Google. Keep **Allow new users to sign up** on, or coworkers can't join. Optional second lock: a database check that rejects non-company emails.
- ✅ **Redirect bug (fixed 2026-12-06):** `safeNextPath` in `src/lib/utils.ts` now parses the link the way a browser does and only allows paths on Canopy itself, so `?next=/%09/other-site` and similar tricks go to the dashboard instead.
- ✅ **Security headers (fixed 2026-12-06):** `next.config.ts` sends `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` on every page. The exceptions are `/request`, which only Canopy itself may frame, and `/embed`, which any site may frame.
- **Nice to have:** a default expiry on new share links, member removal (with invites), a Supabase Pro session time limit, and two-factor sign-in on the GitHub, Vercel and Supabase accounts.

**Teammate invites (about 1 day).** Today the only way in is a share link.

- **Invites:** a `workspace_invites` table plus an *Invite people* dialog. Invited emails join the workspace automatically the first time they sign in.
- **Company workspace (optional):** new sign-ups on the company email domain join it automatically.
- **Roles:** owners manage members; members can do everything else (both already exist in the database).

**Sign-in (decided 2026-12-01: staff only).** The Google app stays Internal, so only company Google accounts can sign in and nothing changes in Google Cloud. Share links still reach staff who aren't in a workspace, such as store managers: anyone can view, and they sign in with their company account to comment or approve. If freelancers, agencies or vendors ever need to comment, switch the Google app to External. The app then has to let in only company emails and invited people, because today every new sign-in gets a workspace of its own.

## 6. Slack notifications (1–3 days)

The `activity` table already records every upload, pin, reply, resolve, status change and approval, so it's the natural trigger.

- **Delivery:** a database webhook on new activity calls a small server function (a Supabase Edge Function or a Vercel route), which formats the message with deep links (`…/creatives/<id>?pin=<comment>`) and posts it.
- **Phase 1, channel per project (about 1 day):** paste a Slack *Incoming Webhook* URL into a project's settings. Simple, and needs no Slack app review.
- **Phase 2, a Slack app (1–2 days):**
  - **People:** direct messages by email lookup (the `chat:write` and `users:lookupByEmail` permissions). Messages go to the uploader, thread participants and anyone `@mentioned`. Since 2026-12-06 Canopy already works out who should hear about what (the `notifications` table, migration 013), so the Slack DMs can follow its rows instead of the activity log.
  - **Approval requests:** "Jordan requested changes on Summer poster v2."
  - **Spam control:** bursts are batched into one message per minute, and each user can mute per project.
- **Pairs well with step 7:** the same pipeline can send mobile push notifications.

- **Slack request bot (asked for 2026-12-05):** let people file a design request from Slack, with a `/request` shortcut that opens a short form, or by messaging the bot. It files into the Requests inbox like the web form. Needs hosting first (Slack has to reach a public URL) and a Slack admin to approve the app. Ask Canopy's `create_request` tool can be reused so the bot can also answer "where's my request?".

## 7. Mobile without the app stores (2–4 days)

Recommendation: the **same PWA as step 3**, made mobile-friendly.

**Phase 1 built 2026-12-06:** installable (manifest, home-screen icons, full-screen on iPhone), phone layout with a top bar and bottom tabs, a Projects page, Tasks as two-line rows, long-press for every right-click menu, touch fixes for hover-only buttons, Move to on the project Board, and a one-time install hint. **Phase 2 built 2026-12-06:** reviewing on the phone (full-screen canvas, pinch and double-tap zoom, Comment mode for tap-to-pin, a docked comment box, comments in a bottom sheet, Approve / Request changes in a bar under the canvas, the same on share links). **Phase 3 built 2026-12-06:** Take photo and Choose photos on the Request form's References, and photos shrunk in the browser before upload (2560px JPEG, metadata dropped; oversized PNGs too). Still to do: **phase 4** push notifications (migration 014, a service worker, VAPID keys in Vercel, a per-person switch). In-app notifications came first (2026-12-06, migration 013): phase 4 can send a push for each new row in `notifications`.

- **Installing on iPhone:** Safari → Share → **Add to Home Screen**. It opens full screen like a native app, and since iOS 16.4 home-screen web apps can receive **push notifications**. No App Store needed.
- **Installing on Android:** Chrome shows an install prompt. Android can also install an APK directly if you ever want a packaged app.
- **The work:**
  - **Layout:** phone-sized layouts — a drawer sidebar, the gallery as a single column, and comments as a bottom sheet.
  - **Canvas touch:** two-finger pinch zoom (the canvas currently has mouse and trackpad zoom only) and tap-to-pin with larger hit areas.
  - **Uploads:** the photo picker / camera.
- **Why not native distribution:** going native without the public App Store means Apple's Enterprise program (strict eligibility, yearly fee) or TestFlight (builds expire every 90 days). It's not worth it unless you need features a web app can't provide. If that day comes, **Capacitor** can wrap this same app for both stores.

## 8. Custom MCP + agentic status updates (3–5 days)

- **Started inside the app (2026-12-05):** **Ask Canopy**, a chat panel in Canopy itself, answers questions about projects, feedback, requests and activity, and makes small changes (project fields, canvas status, new requests) after the person confirms. It runs on Claude through Anthropic's Managed Agents and uses the same tool ideas as below, with the person's own access. What's left for this step is the outside half: the MCP server, so Claude Desktop, Claude Code and claude.ai can use Canopy directly.

- **What it is:** a Canopy MCP server at `/api/mcp` (official MCP TypeScript SDK, Streamable HTTP transport, deployed with the app). Claude Desktop, Claude Code and claude.ai can then add it as a connector.
- **Tools:**
  - **Read:** `list_projects`, `list_creatives`, `get_feedback` (threads and approvals)
  - **Act:** `set_status`, `add_comment`, `resolve_comment`, `create_share_link`, `summarize_project`
- **Security:** every tool runs as the person who connected, with the same Row Level Security as the app. Sign-in uses OAuth if Supabase's OAuth server feature is available for your project; otherwise personal access tokens (stored hashed, revocable, one per workspace).
- **Example agent tasks:**
  - "Move every creative with no open pins and a client approval to Approved."
  - "Every morning, list creatives stuck In Review for 3+ days and ping the reviewers in Slack" — combining the Canopy MCP with the Slack connector you already have in Claude.
  - "Summarize this week's client feedback for the Spring campaign."
- **Rules don't need an agent:** predictable ones, like "a client approval sets Approved", stay as plain database triggers (that one already exists). Agents are for judgment calls and summaries.

## 9. Project tracking, tickets and calendar (1–2 weeks), then Smartsheet (3–5 days)

Built in phases:

**Renamed 2026-12-06:** the Tasks page and the Whiteboard became one **Projects** page (`/projects`) with List, Board, Timeline, Calendar and Gallery views. The Whiteboard's feed became its own **Activity** page, Fern's page is **Home** in the sidebar, and a project's Board tab is **Review**. `/tasks` and `/dashboard` redirect. Colours were given one meaning each (the key is in README and `globals.css`), and priority became signal bars.

1. **Project details and tracker (built 2026-12-05 as the Tasks page, migration 005):** projects have a status (Not started, In progress, In review, On hold, Done), a priority, a due date and an assignee. **Tasks** in the sidebar lists every project grouped by status, with inline pickers, an "Assigned to me" filter, sorting, and a side panel holding the brief and links to the project's canvases. The Brief tab has the same fields in a Details card. Also built 2026-12-05 (migration 006, start dates): **Board** and **Timeline** views. The board is a Kanban by status (drag a card to change it); the timeline is a Gantt with Days, Weeks and Months zoom, where you drag a bar to move it, drag its ends to change the start or due date, or click an unscheduled row to give it a week. Projects without a start date start on the day they were created. The chosen view is remembered per device. The timeline's status chips (a legend for the bar colours) also hide and show statuses. Not built yet: dependencies between projects.

   **Teams (built 2026-12-05, migration 007):** a project can belong to Retail, EComm, Operations, Marketing or Cat. Man (Cat. Man added 2026-12-06, migration 011). The workspace switcher filters the one workspace by team (Whiteboard, Tasks and the sidebar all follow it), and new projects join the team you're looking at. The team is set from the Tasks list's Team column, the task panel, or the Brief tab's Details card. The sidebar can group projects by folder or by status (drag a project onto a status to change it). Ideas for later: a default team per person, so each person lands on their own team; a Team option in the right-click menu.
   **Requests (built 2026-12-05, migration 008):** a Request form for anyone to ask the design team for work, in a liquid glass style. It opens in a pop-up iframe from the sidebar, and the same form can be embedded on other sites with a private link (people there add their name and email). The requester picks Slack or Email; the server posts to a Slack incoming webhook or emails through Resend, and every request also lands in the Requests inbox, where the design team accepts it (it becomes a Not started project with its team, due date and details) or declines it. Reference images (migration 009): up to 6 per request, dropped, picked or pasted as screenshots; they show as thumbnails in the inbox, attach to the email, and land on a References canvas when the request is accepted. Ideas for later: other file types (PDF briefs); a cleanup job for images uploaded from embeds that were never sent; telling the requester when it's accepted (a Slack DM or a reply email); a per-team Slack channel.
2. **Tickets:** a `tasks` table (title, assignee, due date, status, priority), with optional links to a creative and a pin. You can **turn any pin comment into a ticket** with one click. Tickets show in a project **Tasks** tab and in a cross-project tracker.
3. **Calendar:** month and week views of project due dates, ticket due dates and review deadlines. A private **iCal feed** URL per user lets due dates show up in Google Calendar or Outlook with no integration work.
4. **4a — linking both ways:**
   - **Tracker → work:** a tracker row opens the project; a ticket opens its creative's canvas zoomed to the linked pin (the existing `?pin=` links).
   - **Work → tracker:** the canvas shows a **Tasks** card listing that creative's tickets, each linking back to the tracker.
5. **Smartsheet (after decision D):** Smartsheet's REST API with a connection per workspace.
   - **Setup:** map sheet columns to Canopy fields once.
   - **Syncing:** status, owner and due-date changes push to the matching row. Two-way sync adds Smartsheet webhooks and conflict rules.

---

## Process notes

- **Database changes:** from here on, every database change is a numbered migration file in `supabase/migrations/`. Never re-run `schema.sql` on the live project; it's for fresh installs only.
- **Two environments:** once step 5 is live, make a second Supabase project for staging so new features can be tried without touching real client work.
- **Testing:** each step ends with a click-through on the deployed preview, plus checks of any new access rules, both as a member and as a share-link guest.
