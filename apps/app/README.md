# tailory (server app)

The Tailory server app: a Solid 2 start-mode app with its own database. It runs in two modes and
handles sign-in. Agents get the resume tools through the `tailory` command line on your own
computer, and over MCP when Tailory runs on a server. The main
navigation has Applications, Profile and Settings; connecting an agent lives in Settings › Agents.
Dev builds only; no stable release yet.

## Try the dev build

Every change to this app or `packages/core` on `main` publishes a dev build to npm under the `dev`
tag, versioned `0.0.0-dev.<UTC timestamp>`, and to GHCR as `dev` and the same version. Dev builds
are untested snapshots, not releases. Until the first stable release, npm's `latest` tag also
points at the newest dev build.

```sh
npx tailory@dev
# or install it:
npm i -g tailory@dev
tailory
```

The image runs in server mode, so it needs a secret, its public URL, and a sign-in method:

```sh
docker run --rm -p 127.0.0.1:4413:4413 -v tailory-data:/data \
  -e TAILORY_AUTH_SECRET="$(openssl rand -hex 32)" \
  -e TAILORY_PUBLIC_URL=http://127.0.0.1:4413 \
  -e TAILORY_AUTH_EMAIL_PASSWORD=true \
  ghcr.io/abijith-suresh/tailory:dev
```

A new secret on each run signs everyone out; reuse one to keep sessions. Pin a build with
`tailory@0.0.0-dev.<timestamp>` or the image tag of the same name.

## Run it on your computer

From the repository root:

```sh
npm ci
npm run build --workspace tailory
node apps/app/bin/tailory.mjs
```

`tailory` starts in **local mode** and prints its address (default `http://127.0.0.1:4413`). Local
mode has no sign-in, so it listens on loopback only and refuses requests whose `Host` or `Origin`
isn't a loopback address. Data lives in PGlite in your system's standard data folder (`~/.local/share/tailory` or `$XDG_DATA_HOME/tailory` on Linux, `~/Library/Application Support/Tailory` on macOS, `%LOCALAPPDATA%\Tailory` on Windows); only one Tailory can use a data
folder at a time.

```text
-p, --port <port>  Port to listen on (default 4413, env PORT)
-h, --help         Show the help
-v, --version      Show the version
```

| Variable              | Meaning                                                                      |
| --------------------- | ---------------------------------------------------------------------------- |
| `TAILORY_MODE`        | `local` (default) or `server`                                                |
| `TAILORY_HOST`        | Address to bind. Local mode accepts loopback only; server: `0.0.0.0`         |
| `PORT`                | Port (default 4413)                                                          |
| `DATABASE_URL`        | Postgres connection string. Without it, PGlite in the data folder            |
| `TAILORY_TRUST_PROXY` | `true` behind a reverse proxy: take the client IP from its `X-Forwarded-For` |

## Sign-in (server mode)

Local mode has no sign-in: every request acts as one local user, created on first start. Server
mode needs a secret, the public URL, and at least one sign-in method, or it refuses to start.

| Variable                                                   | Meaning                                                                                       |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `TAILORY_AUTH_SECRET`                                      | Random string of 32+ characters (`openssl rand -hex 32`)                                      |
| `TAILORY_PUBLIC_URL`                                       | Where people reach Tailory, such as `https://tailory.example.com`. HTTPS, except on localhost |
| `TAILORY_AUTH_EMAIL_PASSWORD`                              | `true` for email and password accounts (self-hosting)                                         |
| `TAILORY_GITHUB_CLIENT_ID`, `TAILORY_GITHUB_CLIENT_SECRET` | Both set: GitHub sign-in. Callback `<public URL>/api/auth/callback/github`                    |
| `TAILORY_GOOGLE_CLIENT_ID`, `TAILORY_GOOGLE_CLIENT_SECRET` | Both set: Google sign-in. Callback `<public URL>/api/auth/callback/google`                    |

Signed-out page requests go to `/sign-in`. Settings › Account deletes your account and everything
Tailory keeps for it.

## Screens

**First run** (`/` on a fresh install). With an empty profile and no applications, the home screen
shows two ways in over a faint empty board: **Connect your agent**, with a message to copy into your
agent (in server mode, the Claude Code command) and a live "Waiting for your agent" line that turns into "Claude Code connected" once the
agent makes its first call, and **Import a resume**, which opens the file picker on Profile
(`/profile?import`). The board comes back as soon as the profile has anything in it.

**Applications** (`/`) is a board with four columns: Drafting, Applied, Interviewing and Closed.
Each card shows page one of the resume as it prints, the company and role, the page result ("1
page", "3 lines over 1 page") and when it last moved. A closed card shows how it ended, and an
open offer shows an Offer tag. When the agent has changes waiting for review, a cobalt strip
names it and says how many and when ("Claude changed 5 · 5 minutes ago").

Drag a card to another column to change its status; on a phone, hold it first, so a swipe still
scrolls the columns. With the keyboard, Space on a card picks it up, the left and right arrows
carry it, Space drops it and Escape puts it back. The card's menu moves it too, and archives or
unarchives it. Dropping on Closed asks how it ended. A move shows at once and saves in the
background, with Undo in a toast; if the save fails, the card goes back and the toast says why.
Cards in a column are in the order they last moved.

Search (`/` to focus it) matches the company or role as you type. View › Show archived brings
archived cards back. "New application" asks for the company, role, and optionally the posting
link and job description, for when you aren't using an agent, then opens the new application.
Thumbnails are drawn with pdf.js once a card comes into view, a few at a time.

**Application** (`/applications/<id>`) is the resume as it will print, large, with the job beside
it (below it on phones). The header has the status (a menu: drafting, applied, interviewing, closed
with its outcome, and the Offer flag), the page count, Tailor (`/applications/<id>/tailor`),
Download PDF, and a menu with Download JSON, Archive and Delete (which asks first). The column
beside the page has the status again as a select (choosing Closed asks how it ended before it
saves), page fit (pages and Tighten), the posting link, the job description (six lines until
"Show all"), notes that save on their own after a pause and say so only when saving fails, and
when it was created, applied and last moved. There is no change log on the page.

The agent's pending changes are drawn on the page. A reworded line is highlighted with a bar in
the margin; a left-out line or entry gets a scissors tab in the margin where it was. Clicking or
tapping one opens what it said before, with Undo (or Put it back), Edit (rewords the line for
this application only) and Keep. Keep keeps the whole change, so a change of three lines says
"Keep all 3". One line above the page says what the agent did and when ("Claude reworded 3 lines
and left out 2 · 5 minutes ago"), with Hide marks, Undo all and Keep all. Undo and Undo all offer
Redo in a toast, Keep all offers Undo. Downloading doesn't keep anything.

Undo works line by line (`reviseLines` in `src/server/data/lines.ts`): it puts back what that one
line printed before the change, so a later note or status move doesn't get in the way, and it
refuses only when that line itself reads differently since, saying what it reads now. Once
nothing of a change shows, the change is marked undone. Undo all reverts every marked line in one
write, newest change first, and keeps the change that created the application.

The pages are the PDF the server prints, drawn with pdf.js onto canvases, so they are exactly
what downloads. pdf.js also reads where every run of text sits on each page, and the marks are
placed by finding the line's text in those runs (`src/lib/pdf-marks.ts`): a reworded line by its
new wording, a left-out item just after the nearest line before it that still prints (the server
works that out in `src/server/application-page.ts`, using the template's own entry titles). A
mark whose text can't be found is listed under the line above the page instead.

Past the page target, a dashed line marks where the last page ends and the text that runs over is
hatched, with Tighten to fit while tightening is off; on target, a green seam sits under the
last page.

**Profile** (`/profile`) edits the whole career history in the section editor (below): Basics,
Summary, Work, Projects, Education, Volunteering, Awards, Certificates, Skills and Languages, each
with its count; Publications, Interests and References show too once they have entries. The
sidebar lists them in the order the page prints them, and the arrows beside a section's title
move it up or down: that is the profile's `sectionOrder`, which new applications start from.
`?sec=work` opens a section, so a reload or a link lands there.

- **Basics** is a form: name, headline, email, phone, city, the country picker, website, and
  links that name their site from the address. **Summary** is one text box.
- **Every other section** is a list of compact rows, newest first (ongoing, then by end date,
  then start date). A row opens in place to edit; Escape or Done closes it, and says what's
  missing in the field's label ("Start is needed"). Dates use the month picker, with a "Current"
  switch on the end date. Changing a date re-sorts the rows, which slide to their places.
- **Add** opens a dialog with the same fields. On saving, the rows slide to make room and the new
  one lands in date order with a cobalt wash and a stitch outline that fades.
- **Delete** removes an entry at once, with Undo in the toast.
- **Saving** is silent: edits save 0.8 s after you stop typing (`src/lib/autosave.ts`), each as one
  change in the log, by you. A save that fails is a red toast with Retry. A save sends the profile
  the page last saw; if an agent or another tab changed it since, nothing is written and a dialog
  asks whether to load the latest or keep your version.
- **Import a resume** (the sidebar's foot, or the start screen of an empty profile) reads a PDF,
  DOCX or JSON Resume file in the browser (`src/lib/import`): pdf.js and mammoth turn PDF and DOCX
  into text, and core's text parser reads it, best effort; JSON goes through core's JSON Resume
  import. The dialog says what it found. Confirming replaces the profile as one change, with Undo
  in the toast. An import keeps the profile's section order.

The preview prints the profile as it is in the editor, saved or not, about 0.3 s after an edit
(`previewProfile`; nothing is written).

**Tailor** (`/applications/<id>/tailor`) shapes one application from the profile in the section
editor. Nothing in Tailor changes the profile unless you ask it to. The header names the company
and role and links back to the application; the sidebar lists **Job** first, then the sections in
this application's order, each with what it keeps out of its total ("3/4"), and **Download PDF** at
its foot. `?sec=` opens a section, as on Profile.

- **Job** edits the company, role, posting link and job description, each saved 0.8 s after you
  stop typing. The description is also a collapsible panel at the top of every section, which
  stays open or closed as you move between them.
- **Basics** has the headline for this application and a tick per contact detail: email, phone,
  location, website and each link by its site. **Summary** has "Include a summary" and the summary
  for this application.
- **Every other section** has a keep tick on each entry, newest first. A left-out entry stays in
  the list, struck through, and says "Left out". Sections with lines open a row to show them,
  each with its own tick. Click a line to reword it for this application: the profile's words
  show under it ("Profile: …"), flagged when the profile has changed since, with **Use profile
  wording** and a **Save to profile too** checkbox, off by default, that puts the new words in the
  profile instead. Enter, Escape or clicking away closes it and saves.
- The arrows beside a section's title move it up or down the page for this application only.
  Entries within a section stay newest first.
- **The fit bar** over the preview picks the page count (1, 2 or 3), has the **Tighten** switch, and
  says where the resume stands: "6 lines over 1 page", "Fits on 1 page", or, past the tightest
  spacing, "at the tightest. Leave a line or two out." With Tighten off and the resume over,
  **Fit to 1 page** turns it on. With Tighten on, the resume always prints at the smallest density
  that fits, down to 9.5 pt body text and 10 mm margins.
- **The fit moment** plays when you turn Tighten on, press Fit, or change the page count with
  Tighten on: the preview scrolls to the cut line, the server measures the page at each step
  from as designed until one fits (`fitTrail` in core), and the readout counts down through those
  real numbers before the fitted page lands and the dashed cut line turns into a green seam. A
  toast says "Fits on 1 page" with Undo. Reduced motion skips the count. Content edits refit
  silently.
- **Saving** is silent: every tick, rewording and move saves at once in the background, in order
  (`src/lib/edit-queue.ts`), each logged as your change. A save that fails is a red toast with
  Retry, and nothing after it is sent until it goes through. The preview prints the tailoring as
  the page has it, saved or not, about 0.3 s after an edit.
- On phones the sections are chips, the section is the page, and the preview opens full screen
  from a button that shows the fit ("Preview · 2 over").

**Settings** (`/settings/*`) has its own navigation, a row of chips on phones:

- **General:** the theme, System, Light or Dark. It is kept in this browser (localStorage) and set
  before the first paint.
- **Agents:** in local mode, the message to give your agent, which names the command line
  (`npx tailory@<version> help` when npx started Tailory, so the agent runs the same version, or
  `tailory help`). In server mode, the MCP address (`TAILORY_PUBLIC_URL` + `/mcp`) with Copy and
  one tab per client with one line of setup to copy: Claude Code, Codex, Cursor, VS Code,
  Claude.ai and ChatGPT. **Check connection** reads the agent's last tool call ("Connected: Claude Code, 2 minutes ago", or "No
  agent has connected yet") and keeps listening for a minute. A link goes to the full setup guide
  (`SETUP_GUIDE_URL` in `src/components/AgentSetup.tsx`, a placeholder until the docs site
  exists).
- **Data:** where the data lives (the data folder in local mode, with Copy; the database
  otherwise), **Export everything** as one JSON file, and **Erase all data**, which asks you to type
  "erase" first. In server mode erasing also deletes the account.
- **Account:** server mode only. Name and email, Sign out, and Delete account, which asks you to
  type "delete" first. Local mode has no account, so no Account page.

`/connect`, the old Connect an agent page, redirects to `/settings/agents`.

## The section editor

Profile and Tailor share one shell, `src/components/editor/SectionEditor.tsx`. It owns the
layout, the section list, and how the preview opens on smaller screens; each mode fills the panes.

```tsx
<SectionEditor
  label="Profile sections"          // names the section list
  head={<h1>Profile</h1>}           // top of the left pane (Tailor: a link back to the application)
  foot={<Button>Import a resume</Button>} // bottom of the left pane; beside the head on phones
  sections={[{ key: "work", label: "Work", count: 4 }]} // in print order; count may be "3/4"
  current="work"
  onSelect={(key) => …}             // the caller keeps `?sec=` and the middle pane in step
  class="tailor"                     // optional, for the mode's own styles
  previewButton="Preview · 2 pages" // the button that opens the preview under 64rem
  preview={<ResumePreview … />}
>
  {/* the middle pane for the current section */}
</SectionEditor>
```

| Width       | Sections                        | Middle   | Preview                                  |
| ----------- | ------------------------------- | -------- | ---------------------------------------- |
| 64rem+      | sidebar (14rem, 12.5rem ≤80rem) | flexible | beside it, scrolling on its own          |
| 45–64rem    | sidebar                         | the rest | a drawer from the right, from the button |
| under 45rem | chips along the top, sticky     | the page | full screen, from the button             |

Each pane scrolls on its own above 45rem. Escape, the scrim and `PreviewClose` close the drawer
and give focus back to the button. `flipSections(change)` runs a change to the section order
through FLIP, so the sidebar's items slide.

`ResumePreview` (`src/components/editor/ResumePreview.tsx`) draws a `PrintedPreview` with pdf.js:
the same PDF a download gives, with where each part of it starts. Core marks every block it
prints with its section and entry (`basics`, `work`, `work/<entry id>`; see `readBlockAnchor`),
and the page measure reports where each block starts. The preview scrolls to `target.section`
when it changes and tints `target.item` with a bar in the margin, from its first block to under
its last line of text. **Whole page** and **Close up** (the page width, never above its real
size) set the zoom. Props: `preview` (undefined while the first print is on its way, null for
nothing to print), `target`, `label`, `status` ("2 pages"), `bar` (more of the bar: Tailor's fit
controls), `emptyText`, and `pageOverlay(page, printed)`, drawn over each page (Tailor's cut line
and seam).

Pass a JSX slot once and render it once: reading a JSX prop twice (in a `<Show when>` and again
inside it) builds it twice, and the second copy misses its server-rendered element on hydration,
which detaches everything after it. Make effects on the server too, even when they only matter in
the browser: each takes a hydration id.

## Data

The data layer (`src/server/data`) holds one user's profile, applications and change log. The
MCP tools and the web app both go through it, and every write logs a change in the same
transaction. The model lives in `packages/core`.

- **Statuses:** `drafting`, `applied`, `interviewing`, `closed`. A closed application has an
  `outcome` (`accepted`, `declined`, `rejected` or `withdrawn`); closing without one is refused,
  and an open application has none. `offer` flags an offer waiting on an answer, usually while
  interviewing, and clears on closing. `archived` hides an application from every view unless
  asked for. `statusChangedAt` moves with the status or outcome; `appliedAt` is set on the first
  move past drafting, and `closedAt` on closing, cleared on reopening.
- **Review:** each change has a `review` state. The user's own changes are born `kept`; an
  agent's are born `pending` until the user keeps or undoes them, with `reviewedAt` and the
  reviewer recorded. Undo marks the change `undone` and reverts it, and refuses when the target
  has changed since. Undo all is all or none. Downloading a PDF doesn't count as keeping. A user
  edit that changes every line a pending change reworded or left out counts as reviewing it.
  `listPendingChanges` gives each pending change with what it still shows on the page: each
  reworded line (item id, field, old and new text) and each left-out entry, bullet or contact
  detail (its id, and `afterId`, the item before it, for a margin mark).
- **Leaving things out:** an application's `excluded` list holds entry and bullet ids, contact
  keys (`contact:email`, `contact:phone`, `contact:location`, `contact:url`, and
  `contact:profile:<link id>` for each profile link), and `basics:summary`. Rewordings of the
  `basics` item cover the headline (`label`) and the summary.
- **Section order:** the profile has a default `sectionOrder`, which an import keeps and new
  applications copy. Each application then keeps its own, moving whole sections.
- **Profile links:** each `profiles[]` link has an id, and its `network` is read from the URL on
  save: GitHub, LinkedIn, X, GitLab, Dribbble, Behance, Mastodon, or Website for any other site.
- **Fit:** the page result has `pagesNeeded`, `linesOver`, `lastPageFill` (0 to 1) and the
  `density` it prints at (`level` 0 to 1, body text size, narrowest margin). With tightening on it
  always uses the smallest density that fits. It stops at 9.5 pt body text and 10 mm margins and
  reports what is still over.
- **Connection status:** every MCP tool call records the user's agent's last call (client name,
  tool, time) in `mcp_activity`.

The web app calls these server functions:

| Function                                       | Does                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `getBoard()`                                   | Every application, archived too, with its pending agent changes in brief                                |
| `getPageResults(ids)`                          | The page result of each application                                                                     |
| `getCardPdf(id)`                               | An application's PDF, for its card's thumbnail                                                          |
| `newApplication(input)`                        | Creates an application: company, role, posting URL, job description                                     |
| `changeApplication(id, edit)`                  | One edit, including `{ type: "status", status, outcome, offer }`; says which change it logged, for Undo |
| `getPendingChanges(applicationId)`             | The agent's pending changes, with reworded lines and left-out items to mark                             |
| `getApplicationPageView(id)`                   | The Application page: PDF, fit, job, and the agent's changes as marks                                   |
| `undoChangeLines(id, lines)`                   | Undoes single lines of the agent's changes; `redoChangeLines` does them again                           |
| `undoAllChangeLines(id)`                       | Undoes every marked line, all or none                                                                   |
| `keepAllChanges(id)`, `reopenChanges(id, ids)` | Keeps every pending change, and takes that back                                                         |
| `deleteApplicationById(id)`                    | Deletes an application                                                                                  |
| `keepAgentChange(changeId)`                    | Keeps one change                                                                                        |
| `undoAgentChange(changeId)`                    | Undoes one change and marks it undone                                                                   |
| `keepAllAgentChanges(applicationId)`           | Keeps every pending change to an application                                                            |
| `undoAllAgentChanges(applicationId)`           | Undoes every pending change to an application, all or none                                              |
| `exportAllData()`                              | The profile and every application as one JSON file (`fileName`, `data`)                                 |
| `eraseAllData()`                               | Local mode: erases the local user's rows. Server mode: deletes the account                              |
| `getAgentConnection()`                         | The agent's last MCP call, for Settings › Agents to poll                                                |
| `getDataInfo()`                                | Where the data lives, and how many applications erasing removes                                         |
| `isFirstRun()`                                 | True with an empty profile and no applications: the home shows first run                                |
| `getTailorState(id)`                           | Tailor: the application and the profile it takes from                                                   |
| `previewTailored(id, draft, trail)`            | Tailor: the tailoring as the page has it, printed, with its page result; `trail` adds the fit steps     |
| `saveRewordToProfile(id, line)`                | Tailor's "Save to profile too": new words in the profile, and the application's own wording dropped     |

## The command line (local mode)

On your own computer, agents run the tools as commands: `tailory help` lists them, `tailory help
<command>` prints one's input as JSON Schema, and `tailory <command> --input <json>` runs one
(`--input @file` reads a file, `--input -` reads stdin). Commands are the tool names with dashes
(`tailor-application`); underscores work too. A command prints the tool's answer, a line and then
JSON, and exits 0, or prints what to fix and exits 1 (2 for a usage mistake).

While `tailory` is running, it writes `server.json` (its pid, address and a random key, readable by
this user only) to the data folder and removes it when it stops. A command finds it and POSTs to
`/cli/<tool>` with the key, so the web app sees the change at once; without the key the server
answers 403, and the loopback Host and Origin check still applies. With no server running, the
command opens the data folder itself (taking the same lock) and lets it go when done.

The change log names the agent from its environment: `TAILORY_AGENT` if set, otherwise Claude
Code, Codex, Gemini CLI or Cursor when their shells say so, otherwise "Tailory CLI". There is no
MCP endpoint in local mode. The code is `src/server/agent-cli.ts`; `src/server/agent-cli.test.ts`
drives the whole resume flow through it.

## MCP (server mode)

Agents connect to `<address>/mcp` over Streamable HTTP. Local mode has no MCP endpoint; agents
there use the command line. It is stateless: no `Mcp-Session-Id`, so
any instance can answer any request.

- **Protocol revisions:** 2026-07-28 only. The list is `MCP_PROTOCOL_VERSIONS` in
  `src/server/mcp.ts`. A request for any other revision, including a 2025 `initialize`
  handshake, gets error -32022 naming the supported ones.
- **Sign-in:** OAuth through Tailory's own authorization server (`/api/auth`), with the
  `tailory` scope. Clients identify themselves with a Client ID Metadata Document (CIMD), or
  register with Dynamic Client Registration, which 2026-07-28 deprecates but still allows.
  Discovery: `/.well-known/oauth-protected-resource/mcp` and
  `/.well-known/oauth-authorization-server/api/auth`. Authorization responses carry `iss`
  (RFC 9207).

### Tools

Agents work through eight tools (`src/server/tools.ts`), over MCP or as commands. Every write
acts as the agent: the change log records it with the OAuth client's registered name, or in local
mode the agent's name from its environment, and waits as pending for the user to keep or undo. Every call is recorded as the agent's
last, for the connection check. Every write answers with the page result from
`src/server/render.ts` (a short message such as "1 page, fits" or "about 3 lines over 1 page",
with `pagesNeeded`, `linesOver`, `lastPageFill` and `density`) and the application's link in the
web app (`<address>/applications/<id>`). Each tool answers with a short line of text plus structured
content; a bad id or input answers with an error (`isError` over MCP) and what to do instead.

| Tool                 | Does                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `get_profile`        | The profile, with an id on every entry and bullet                                                                  |
| `update_profile`     | `replace` the whole profile, merge `basics`, `add`, `change` or `remove` entries and bullets, `sectionOrder`       |
| `list_applications`  | Filter by `status`, `archived` (`exclude` by default, `include`, `only`) and a text `query`                        |
| `create_application` | Company, role, posting URL, job description; starts from the whole profile                                         |
| `get_application`    | Job details, tailoring, the resume as it will print, stale rewordings, the page result, pending count              |
| `tailor_application` | `exclude`/`include` item ids and contact keys, `reword` lines, `sectionOrder`, `template`, `pageTarget`, `autoFit` |
| `update_application` | `status`, `outcome`, `offer`, notes, dates, job details, archive or unarchive                                      |
| `export_resume`      | A download link for an application's or the profile's PDF or JSON Resume                                           |

Download links (`/download/<token>`) carry a token signed with a key derived from
`TAILORY_AUTH_SECRET` (in local mode, a key made at start-up, so links end when Tailory stops). The
token names the user, the resume and the format, and lasts an hour. It works in a browser that
isn't signed in, which is where a person opens a link their agent hands them, and the download
reads the resume with the token's user id, so it can't open anyone else's.

`src/server/mcp-flow.test.ts` drives the endpoint with the official SDK client
(`@modelcontextprotocol/client`, protocol 2026-07-28): discovery, CIMD and DCR sign-in, token,
`tools/list`, -32022 for 2025-11-25, and no `/mcp` in local mode. It drives the whole flow over
MCP (`src/server/testing/resume-flow.ts`): set up a profile with
every section and links, set its section order, create an application, tailor it to one page,
leave contact details out, flag an offer, close it with an outcome, list it, and download the PDF;
it checks that the writes wait for review, that the last call is recorded, and that a second user
can't reach the first user's application by id.
It runs on PGlite in every test run and on Postgres in CI's app-postgres job. CI's app-package job
also runs the DCR flow against the Docker image (`src/server/remote.test.ts`).

## Run it with Docker

The image installs the same tarball as the npm package. To build it from source, build the
tarball, then start the app with Postgres:

```sh
npm ci
npm run pack:tarball --workspace tailory
docker compose -f apps/app/compose.yaml up --build
```

Set `TAILORY_AUTH_SECRET` first (`export TAILORY_AUTH_SECRET="$(openssl rand -hex 32)"`). The app
answers on `http://127.0.0.1:4413` with email and password sign-in on. The compose file publishes
the port on this computer only; to put it online, run it behind an HTTPS reverse proxy and set
`TAILORY_PUBLIC_URL` and `TAILORY_TRUST_PROXY=true`. Set `POSTGRES_PASSWORD` to change the
database password. Without `DATABASE_URL`, the image keeps a PGlite database in its `/data` volume.

## Develop

```sh
npm run dev --workspace tailory          # vite dev on :4413, data in apps/app/.data
npm run test --workspace tailory
npm run test:smoke --workspace tailory   # pack, install in an empty folder, start, check
npm run db:generate --workspace tailory  # after editing src/server/db/schema.ts
npm run auth:generate --workspace tailory  # after changing Better Auth plugins, then db:generate
```

In dev, `/dev/components` shows every shared component for design review, with the motion demos;
production builds leave it out.

Styles are plain CSS in cascade layers (`reset, tokens, base, layout, components, screens`),
one file per concern, all pulled in by `src/styles/index.css`:

- `tokens.css`: colour (each a `light-dark()` pair), type, spacing, radii, shadows and motion. The
  colours are the marketing site's (`apps/site/src/styles/global.css`); change both together.
- `base.css`, `layout.css`, `motion.css`: element defaults, the page frame, press feedback.
- `components/*.css`: one file per shared component family.
- `screens/*.css`: one file per screen. A screen change touches only its own file.

The page follows the system theme; `data-theme="light"` or `"dark"` on `<html>` pins one. Hover
and press use the same two tints everywhere (`--color-tint-hover`, `--color-tint-press`). Cobalt
(`--color-primary`) means "where you are" or "the main action", nothing else.

Tests come in two kinds. `*.test.tsx` renders components on the server and queries the HTML.
`*.dom.test.tsx` mounts them in jsdom for behaviour: focus, keys, timers (`src/testing/dom.ts`).
`npm run test:e2e --workspace tailory` builds nothing: it starts the built app (`npm run build`
first) and checks the shell in Chromium at 1440 and 390 px, light and dark. It moves between every
page and fails if anything from the last page is still there or still animating.

### Motion

Motion is for feedback inside one page. Pages swap at once: there are no page transitions and no
view transitions, and nothing a page starts outlives it. Every duration and curve is a token:

| Token                                                       | Use                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------ |
| `--duration-press`                                          | a control going down (90 ms)                           |
| `--duration-hover`                                          | colour and tint changes (150 ms)                       |
| `--duration-exit`                                           | menus, dialogs and toasts leaving (150 ms)             |
| `--duration-enter`                                          | menus, dialogs and toasts arriving (220 ms)            |
| `--duration-move`                                           | things changing place: rows, switches, sheets (320 ms) |
| `--duration-settle`                                         | a pressed control springing back (480 ms)              |
| `--ease-out`, `--ease-in`, `--ease-in-out`, `--ease-spring` | the curves                                             |

With `prefers-reduced-motion`, the tokens drop movement (`--motion-rise`, `--motion-press-y` and
the rest become 0) and keep short fades, so nothing needs its own media query.

- **Press.** `Button` already has it. For anything else that presses, add the `press` class, or
  list `var(--press-transition)` in its own `transition` and set `translate`/`scale` on `:active`
  (see `components/button.css`). It goes down fast and springs back.
- **Dialogs and menus.** `Dialog` and `Menu` enter and leave in CSS (`@starting-style`, and
  `display`/`overlay` transitions) in `components/overlay.css`. Don't add script for it.
- **Toasts.** Call `toast(message, { action: { label: "Undo", run } })` from `src/lib/toast.ts`.
  The shell's `Toaster` plays the entrance and exit and clears toasts when the page changes.
- **Lists that re-sort.** Give each child a stable `data-flip-key`, then make the change through
  `flip` from `src/lib/motion.ts`. Rows slide to their new places and new rows rise in. For items
  that move between lists, such as board cards between columns, pass the element holding the
  lists and `{ deep: true }`. `land(row)`
  marks the row someone just added:

  ```ts
  const added = await flip(list, () => setEntries(sorted));
  const row = list.querySelector(`[data-flip-key="${added[0]}"]`);
  if (row) land(row);
  ```

- **Anything else scripted.** Use `play(element, keyframes, { duration: "move", easing: "out" })`,
  which reads the tokens, respects reduced motion and replaces whatever it was already playing.

`npm run dev` starts local mode. For server mode, set `TAILORY_MODE=server` and the sign-in
variables above, with `TAILORY_PUBLIC_URL=http://localhost:4413`.

Migrations in `drizzle/` run at startup, on PGlite and on Postgres. The Postgres tests run when
`TAILORY_TEST_DATABASE_URL` points at a scratch database; they drop and recreate the `public`
schema. Both drivers must build the columns in `src/server/db/__snapshots__/columns.txt`.

The server build bundles every dependency except PGlite, which loads its WASM files from its own
package folder, so the installed package depends on PGlite alone. That includes pdfmake:
`src/server/render.ts` loads its minified browser build and Roboto once per process to fit, print
and export resumes, and the build emits it as `dist/server/render.js` so the smoke test can print
from the installed package. Bundling also keeps Better Auth's
optional `solid-js@^1` peer out of installs. In the browser, use `better-auth/client`, never
`better-auth/solid`, which is written for Solid 1.
