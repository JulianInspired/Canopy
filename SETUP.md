# Canopy setup

About 15 minutes from zero to signing in. You need a Supabase project, a Google Cloud project for OAuth, and (later) a Vercel account.

## 1. Create the Supabase project

1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. Open **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**.
   It creates the tables, Row Level Security policies, triggers, share-link functions and the private `creatives` storage bucket in one go. Run it once on a fresh project.
3. Then run each file in [`supabase/migrations/`](supabase/migrations) **in number order** (`001_…`, `002_…`), one query each. New features ship as new migration files; never re-run `schema.sql` on a live project.
4. **Realtime:** leave public channel access on (the default). Canopy sends data-free "something changed" pings on a per-project channel; every viewer then refetches through its own access path.

## 2. Google OAuth

**In Google Cloud Console** ([console.cloud.google.com](https://console.cloud.google.com/)):

1. **APIs & Services → OAuth consent screen** — choose *External*, set the app name and support email, and add the `openid`, `email` and `profile` scopes.
2. **Credentials → Create credentials → OAuth client ID → Web application**
   - Authorized JavaScript origins: `http://localhost:3000` and later your production URL (e.g. `https://canopy.vercel.app`)
   - Authorized redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback` (copy it from the Supabase Google provider page)
3. Copy the **Client ID** and **Client secret**.

**In Supabase:**

1. **Authentication → Sign In / Providers → Google** — enable it and paste the Client ID and secret.
2. **Authentication → URL Configuration**
   - Site URL: your production URL (use `http://localhost:3000` until you deploy)
   - Redirect URLs: add `http://localhost:3000/**` and `https://<your-domain>/**`
     (for Vercel preview deploys, also add `https://*-<your-team>.vercel.app/**`)

The app sends people back to `/auth/callback?next=…`, so the wildcard entries are what let sign-in return to the exact canvas or share link the person started from.

## 3. Environment variables

```bash
cp .env.example .env.local
```

Fill in from **Supabase → Project Settings → API Keys**:

| Variable | Value | Exposed to browser |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (or the legacy `anon` key) | yes |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` (or the legacy `service_role` key) | **no — server only** |

The secret key is used in two places: `/api/share/[token]`, which mints short-lived signed image URLs for share-link guests *after* the database has validated the token and the email allow-list, and `/api/requests`, which files requests from the embedded Request form after checking its private link key. Members never need it.

### Requests by Slack or email (optional)

The Request form (sidebar → Requests, or the **+** next to it) lets the requester pick Slack or Email. Every request lands in the Requests inbox either way. These settings make it also post or email; leave them out and the form says that channel isn't connected yet. Restart `npm run dev` after changing them.

**Slack** (a Slack admin may need to approve the app):

1. Go to https://api.slack.com/apps → **Create New App** → **From scratch**. Name it Canopy and pick your Slack workspace.
2. Open **Incoming Webhooks**, switch it on, then **Add New Webhook to Workspace** and pick the channel requests should post to.
3. Copy the webhook URL (`https://hooks.slack.com/services/…`) into `SLACK_REQUESTS_WEBHOOK_URL`. Treat it like a password: anyone with it can post to that channel.

**Email** (through Resend):

1. Sign up at https://resend.com and verify your sending domain under **Domains** (it gives you DNS records to add).
2. **API Keys** → **Create API Key** with *Sending access*, and put it in `RESEND_API_KEY`.
3. Set `REQUESTS_EMAIL_TO` to the design team's address (several can be separated by commas) and `REQUESTS_EMAIL_FROM` to a sender on the verified domain, for example `Canopy <requests@yourdomain.com>`. The requester is set as the reply-to, so replying goes straight to them.

Until a domain is verified, Resend only delivers from `onboarding@resend.dev` to the address you signed up with, which is handy for a first test.

### Invite emails (optional)

**Invite to Collab** (step 5) emails each new person a link to Canopy, through the same Resend account as request emails.

1. Verify your domain in Resend and set `RESEND_API_KEY`, as above.
2. Set `INVITES_EMAIL_FROM` to a sender on that domain, for example `Canopy <canopy@yourdomain.com>`. Without it, invites use `REQUESTS_EMAIL_FROM`. Replies go to whoever sent the invite.
3. Optional: set `NEXT_PUBLIC_SITE_URL` to Canopy's public address, for example `https://canopy.yourdomain.com`. Without it, the link is the address Canopy is open at when you invite. It's built into the app, so restart `npm run dev` or redeploy after changing it.

Until this is set up, and whenever Canopy runs on localhost, Canopy doesn't send the email itself. The dialog offers **Email in Gmail** instead, which opens the same message as a draft in your own Gmail.

**Embedding the form elsewhere:** Requests → **Embed form** gives a link and an iframe snippet for another site (an intranet page, for example). People there add their name and email, and can attach reference images too. The link carries a private key; anyone with it can send a request, and a workspace owner can reset it from the same dialog. This needs `SUPABASE_SECRET_KEY` on the server.

### Ask Canopy (optional)

Ask Canopy is the chat panel (sidebar → **Ask Canopy**, or ⌘J / Ctrl+J anywhere, including the full-screen canvas). It answers questions about projects, feedback, requests and recent activity, and can create a project or file a design request from a description typed in plain words, change a project's status, priority, team, dates or assignee, or set a canvas's review status. Every change shows a card first and is saved only when the person presses **Confirm**. It runs on Claude (Claude Opus 5.5 through Anthropic's Managed Agents, a beta API) and looks things up with the signed-in person's own access, so it never sees more than they can.

1. **Get a Claude API key.** Sign in at https://platform.claude.com (a Claude Console account, separate from claude.ai), add billing, then **Settings → API keys → Create key**. Paste it into `.env.local` yourself as `ANTHROPIC_API_KEY=...`. Don't share it in chat or commit it.
2. **Create the agent.** This registers Ask Canopy's instructions and tools with Anthropic, once:

   ```bash
   node --env-file=.env.local scripts/setup-ask-canopy.mjs --dry-run
   ```

   ```bash
   node --env-file=.env.local scripts/setup-ask-canopy.mjs
   ```

   It writes the IDs to `agents/ask-canopy/lock.json`, which the app reads. Run it again after editing `agents/ask-canopy/agent.json` or `system.md`; it updates the same agent to a new version.
3. Restart `npm run dev`.

**Cost.** Each question costs roughly 5 to 15 US cents in Claude usage (more for long feedback summaries), plus $0.08 per hour while Claude is actually working. Each chat stops at a spend cap, $2.00 by default (`ASSISTANT_CHAT_BUDGET_CENTS`); the person then starts a new chat. Each person can send up to 30 messages per 10 minutes. Usage and spend show in the Claude Console.

**Data.** Questions, the project details Claude looks up, and its answers are sent to Anthropic. Chats are stored there (Console → Sessions) until deleted; in Canopy, a chat lasts for the browser tab and **New chat** starts over.

## 4. Run it

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and continue with Google. Your first sign-in automatically creates a profile and a personal workspace ("<First name>'s Studio"), unless someone already invited your email (step 5).

Want to see the proofing canvas without any setup? Open http://localhost:3000/demo — it runs on sample data in memory (development only).

## 5. Invite your team

Needs migration 012 (`012_workspace_invites.sql`).

1. Press **Invite to Collab**, the dark square icon next to your photo at the top right of any page, or choose it in the workspace switcher at the top of the sidebar (owners only; members see **People**, a read-only list).
2. Type one or more emails, separated by commas, pick **Member** or **Owner**, and press **Invite**. Owners can also invite and remove people; members can do everything else.
3. Canopy emails each new person a link to Canopy, if invite emails are set up (step 3). If not, press **Email in Gmail** to send the same message from your own Gmail, or **Copy link** to share it another way.

The link only works for coworkers once Canopy is hosted (step 6); while it runs on localhost, the dialog says so. They open it, choose **Continue with Google** and use the email you invited.

What happens next depends on whether they've signed in before:

- **Never signed in:** they show under **Invited**. The first time they sign in with Google using that email, they join the workspace and don't get an empty workspace of their own. Invites don't expire; cancel one with its **×**.
- **Signed in before** (for example from a share link): they join straight away. The empty "<First name>'s Studio" they got back then is removed, as long as nobody else is in it and it has no projects, folders or requests. If they did use it, it stays and they can switch between the two.

Invites only match a confirmed email address, which Google sign-ins always are. To take someone out, press the remove icon next to their name: they lose access to every project, their comments and approvals stay, and inviting them again brings them straight back. A workspace always keeps at least one owner.

## 6. Deploy to Vercel

1. Push the folder to a Git repository and import it in Vercel (framework preset: Next.js).
2. Add the environment variables above to the Vercel project (the request and invite ones too, if you use them; set `NEXT_PUBLIC_SITE_URL` to the address coworkers will use). For Ask Canopy, add `ANTHROPIC_API_KEY`, plus `CANOPY_AGENT_ID` and `CANOPY_ENVIRONMENT_ID` from `agents/ask-canopy/lock.json`.
3. Deploy, then add the production URL to the Supabase redirect URLs and the Google OAuth JavaScript origins (see step 2).

## Troubleshooting

- **"Couldn't reach Google"** — the Google provider isn't enabled in Supabase, or the client secret is wrong.
- **Sign-in loops back to /login** — the site's origin is missing from Supabase *Redirect URLs*.
- **Share link says "Image access isn't configured"** — `SUPABASE_SECRET_KEY` isn't set on the server.
- **"Invalid API key" / "Invalid Compact JWS" from the server** — `SUPABASE_SECRET_KEY` is truncated. The dashboard shows a masked preview (`sb_secret_abcde•••`); use the copy icon next to it to get the full key.
- **"permission denied for table …"** — the API roles have no table grants. This happens on projects set up with an older copy of `schema.sql`. Run the four `grant` lines from the *Data API access* section of the schema.
- **Teammates don't see live updates** — Realtime public channel access has been disabled for the project.
- **A request shows "Slack didn't send" or "Email didn't send":** hover the tag in the Requests inbox to see the service's answer. Usually the Slack webhook was removed or its channel archived, or the Resend sender isn't on a verified domain.
- **Requests page says "Requests aren't switched on yet":** run `supabase/migrations/008_requests.sql` in the SQL editor.
- **Sending a request with images says "Requests need a database update (migration 009)":** run `supabase/migrations/009_request_attachments.sql`.
- **The Activity feed never shows status, assignee, due date or priority changes, or who accepted a request:** run `supabase/migrations/010_project_activity.sql`.
- **Invite to Collab says "Invites need a database update (migration 012)":** run `supabase/migrations/012_workspace_invites.sql`.
- **No bell at the top right, or @mentions don't notify anyone:** run `supabase/migrations/013_notifications.sql`, then reload Canopy.
- **The bell only updates after a minute or a reload:** the `notifications` table isn't in Realtime. Migration 013 adds it to the `supabase_realtime` publication; check it's ticked under **Database → Publications → supabase_realtime**.
- **Invite to Collab says "Canopy can't send email yet":** `RESEND_API_KEY` or a sender (`INVITES_EMAIL_FROM` or `REQUESTS_EMAIL_FROM`) is missing, or Canopy is running on localhost, where the link wouldn't open for anyone else. Use **Email in Gmail** meanwhile.
- **Invite to Collab says "Canopy's email didn't send":** hover the message to see Resend's answer. Usually the sender isn't on a domain verified in Resend.
- **A coworker you invited still lands in an empty workspace of their own:** they signed in with a different Google account than the email you invited, or used their own studio before. Invite the exact email they signed in with (hover their photo, top right, to see it); they're added straight away.
- **Ask Canopy says it isn't set up yet:** `ANTHROPIC_API_KEY` is missing, or the setup script hasn't been run (there's no `agents/ask-canopy/lock.json` and no `CANOPY_AGENT_ID`). Restart the dev server after adding them.
- **Ask Canopy says the server's API key was refused, or that it's out of Claude credit:** check the key and the billing page in the Claude Console.
- **Ask Canopy says its agent wasn't found:** the agent was deleted or the key belongs to a different Console workspace. Remove `agent_id` from `lock.json` and run the setup script again.
