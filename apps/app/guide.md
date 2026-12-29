# How Tailory works

For installing and first use, see the [README](../../README.md#start). `npx tailory@dev ui` tries
Tailory without installing it. Commands below say `tailory`; if you run it with npx, type
`npx tailory@dev` in its place.

## The server

One server has the data open and serves both the web app and the agent's commands. The first
command that needs it starts it in the background, or says why it can't.

```sh
tailory ui            # start it and open the app in your browser
tailory server status # whether it runs, where, and where its data is
tailory server stop
tailory server run    # or run it in this terminal; Ctrl+C stops it
```

It listens on port 4413, or the one in `PORT` or `--port`. `tailory ui` opens the address with
`open`, `xdg-open` or `rundll32`, and prints it if that fails.

A background server stops once nothing has used it for 30 minutes. A visible Tailory tab counts as
use, a hidden one doesn't, and time the computer spends asleep doesn't count. Nothing starts it when
you log in. However it stops, it first finishes the requests under way, for up to 15 seconds, and
answers new ones 503. In a terminal, a second Ctrl+C stops it at once.

A server belongs to one build. A command from another build, such as after an update, asks it to
stop, waits, and starts its own on the same port, unless `PORT` or `--port` names one. It loads all
it needs when it starts, so it keeps working after its files are replaced.

A command sends its headers first (`Expect: 100-continue`) and its input only once the server has
taken it on. Before that nothing has run, so the command can safely try again. After it, the command
is never sent twice: if the server dies without answering, the command says to check whether the
change was saved.

It binds `127.0.0.1` and has no sign-in. It refuses any request whose `Host` or `Origin` isn't a
loopback address, static files included, so a web page on another site can't reach it through DNS
rebinding or a cross-site request.

## Data

The [data folder](../../README.md#where-your-data-lives) holds:

| Path          | What it is                                                         |
| ------------- | ------------------------------------------------------------------ |
| `tailory.db`  | SQLite. Only the server opens it, and one server at a time         |
| `server.json` | While the server runs: its pid, address, build and a random key    |
| `tailory.log` | What the last background server printed, once it had the data open |

Only your account can read the folder and its files. The lock on `tailory.db` is the operating
system's, so it goes when the process does, even after a crash. A saved change is on the disk before
Tailory confirms it. `tailory.db-journal` holds a save under way, and is empty otherwise.

The schema (`src/server/db.ts`) is one profile row, the applications, the change log, and what the
last restore replaced. The database records its schema version, and a Tailory older than the data
refuses to open it. Earlier dev builds kept their data in `database/` or `pglite/`. This one can't
read those: it starts empty beside them, leaves them alone, and says once where they are.

## Changes and review

Every write goes through the data layer (`src/server/data`) and logs a change, with what was there
before it, in the same transaction. The log keeps the last 30 changes. Any of them can be undone, a
Keep or an Undo included, and what changed again since stays.

An import, or an agent's write of the website or the links, that leaves one address as both the
website (`basics.url`) and a link keeps it once (`withOneWebsite` in core): a site with a name, such
as GitHub, stays with the links, and any other stays the website. What the person types in the
browser is kept as typed, but a web address typed without a scheme gets `https://` once the field is
left (`withHttps`), and "Porto, Portugal" typed as a city is split into city and country. The
profile's Website field shows `basics.url`, or else the first link to a personal site, which keeps
its place in the links.

While an agent's change waits for review, the profile or application also keeps the version you last
accepted. What waits is the difference between the two, field by field (`src/lib/edits.ts`). Keep
moves a change into the accepted version, and Undo puts the accepted value back. What you write
yourself is accepted as you write it, and nothing beside it: fix one bullet of an entry an agent
added, and the rest of the entry still waits. Undoing an agent's change never takes yours back.

Profile and an application review what waits in the same way (`src/components/review`), step by step
over the resume:

- A step is one place: a bullet, an entry's own fields, everything left out or removed at one gap, a
  new entry, or a section that is new as a whole (`profile-spots.ts`, `application-page.ts`). So an
  agent's first setup of a profile is a step for each section.
- A changed text is highlighted. A new entry has a bar beside it, and what is gone a tab in the
  margin where it was, with a line across the page at the gap while its change is open. An order is
  marked on the heading or title of what moved. What never prints, such as the notes, the next step
  or the page target, is a step after those, opened from the bar.
- An application an agent started is the last step. Its undo is Delete application, by that button
  and no key. Undo all leaves it to be answered, and an Undo never goes on to it. With a change in
  it that the page didn't show, nothing is deleted: the page shows the change, to choose again.
- The bar says who changed what, whole at every width, then has the answers. Once the review has
  begun the arrows are where Review was, and nothing else moves. The second click of a double click
  answers nothing.
- "Looked at" means its change was opened since the page was, in the version it has now. Until one
  was, Review is the main button. Once all were, Keep all is.
- On a phone a change shows its new words too, as the page is too small to read there.
- While a change is open, ↑ and ↓ step, K keeps and U undoes, except in a field. Each answer goes on
  to the next step. What arrives meanwhile isn't part of it.
- A "new fact" is a number, date, name, employer or skill the accepted profile doesn't have. It is a
  comparison of text (`src/lib/facts.ts`): it can miss one, and says nothing of a first profile or a
  section that is new.
- Tailor marks the sections with something waiting, as Profile does, and says what waits over the
  resume. Review there goes to the application's page and opens the first change.

## Sent resumes

While an application is drafting, its resume is the profile, cut by what the application leaves out
and rewords. When it leaves Drafting, for any other status and whoever moves it, what it prints then
is kept with it: the text, template, section order and page fit (`sent`, in `keepResume` in core).
From then on every page, card, file and command shows that one (`printedResume`), and no change to
the profile reaches it.

- A sent resume isn't edited. The status, next step, notes and job details still are. The data layer refuses
  the rest and says to move it back to Drafting.
- Back in Drafting it follows the profile again, with its own tailoring, and the resume that was
  sent and the applied date go. The next move out keeps a new one.
- The kept resume is part of the status, so Undo and Keep treat the two as one change. Undoing the
  move out is as if it never moved. Undoing a move back brings the same resume back.
- Changes that wait for review are in the resume when it is sent, as they are in what it prints.
  They go on waiting. Keep takes them. Undo is refused until it is back in Drafting, or is undone
  together with an agent's move.
- A rewording whose profile text changed is pointed out only while drafting.
- Applications sent before Tailory kept resumes get one when their data folder is first opened, or
  their export restored: what they print then.

## An application's details

"Edit details", in the menu on an application's page and on its card, has the company, role, posting
link and dates (`src/components/application/EditDetails.tsx`). It saves what was changed and nothing
else, in one write that its toast undoes.

- The applied and closed dates are days of the person's calendar, the same in every time zone
  (`day.ts` in core). A move sets them: leaving Drafting the applied date, closing the closed date.
  The browser says which day it is there.
- One rule, in the data layer, refuses a date for the page and the commands alike: one still to
  come, a closed date before the applied date, or a date the status has none of (`checkDates`).
- Clearing a date leaves the status as it is, and the date stays empty until the move that sets it
  is made again.

An application's page has one main button, for what comes next: `src/lib/main-action.ts` says which.

## The next step

An application has at most one next step: a short text and, if there is one, its day. It is set,
changed and cleared at the top of the job pane and from a card's menu
(`src/components/application/EditNextStep.tsx`), and by agents with `application update`. There is no
calendar, no reminder and no list of earlier steps.

- The text and the day are one thing everywhere: one change to keep or undo, and one question when
  you and an agent both changed it. A day without a text is refused. The day can be any, and is one
  of the person's calendar, like the dates above.
- In a command, a new text is a new step, so it has no day unless one is given with it. A day alone
  moves the step there is.
- Closing an application clears its next step in the same change, so undoing that brings it back, and
  a closed application can't be given one. When an agent closes or reopens an application, the step
  that goes or comes is part of that change in review (`waitingIn` in `src/server/data/review.ts`).
- Applied and Interviewing are ordered by it (`src/lib/board.ts`): the soonest day first, passed ones
  at the top, then steps without a day, then the rest by when they last moved. Drafting and Closed are
  by when they last moved.
- Once its day has passed, the card and the job pane say so. The browser says which day it is, also
  after midnight on an open page (`src/lib/today.ts`).
- A card without a next step says when the application was applied for or, once closed, when it
  closed, if that date is known. While drafting it says how the resume fits.

## Export and restore

Settings exports everything as one JSON file: the profile, the applications, what waits for
review and the change log. Restore takes such a file back. It checks the whole file first, with
core's normalizers as the rules, then replaces everything in one transaction, or nothing. An export
is written through the same rules, so what an earlier build stored comes back too. A change to them
must go on taking older exports: `src/server/testing/export-v2.json` holds one.

What a restore replaced stays in the database so that you can undo it. There is one such copy. A
second restore with nothing changed in between keeps it, and otherwise the dialog names the copy it
will delete before you agree. Erase deletes it too, and says so. There is no command for restoring.

## Open pages

A visible tab checks in every two seconds, and at once when you return to it (`POST /presence`,
`src/lib/live.ts`). The answer changes with every write, and the page then asks for its data again.

Nothing moves under you. While something isn't saved, or a dialog, menu or change is open, the page
waits. A field you are in keeps its text until you leave it, and everything around it comes in. It
says with `data-path` where in the page's data its text is (`src/lib/focus.ts`). What the page asked
for before it saved something is asked for again, so it never shows older text than yours.

When you and someone else change the same profile or application, both are saved. Only for the same
field, or the same bullet in Tailor, does it ask, with both versions. For an application's text the
page sends the versions you have seen (`src/lib/seen.ts`), and the server refuses to write over any
other (`src/server/conflicts.ts`). A restore, its undo and an erase count as changes too.

When Tailory isn't running, the app says so and keeps what you typed; leaving a page waits until it
is saved (`src/lib/unsaved.ts`), and the page saves once Tailory is back. When Tailory refuses to
save something, the page says why and lets you leave without it. After an update, a tab loads the
new build once nothing in it is unsaved, open or being typed in.

Back on an application's page from its Tailor or Profile, or with the browser's Back, you are where
you were, with the job description open if it was (`src/lib/place.ts`). From the board it starts at
the top.

An application's printed page is kept until something it prints changes (`src/server/prints.ts`). The
board prints one at a time and lets commands go first.

## The command line

`src/shared/commands.ts` is one table with every command: what it does, its options and an example.
The command line is read by it, `tailory help` is printed from it, and the server checks its input
against it. `tailory guide` prints the agent skill.

Every command except `help`, `guide` and `--version` prints one JSON object and nothing else on
standard output. Notes for a person go to standard error.

```json
{"ok":true,"data":{}}
{"ok":false,"error":{"reason":"not-found","message":"…","action":"…"}}
```

A failure exits with 1. `reason` is a word from the list in `src/protocol.ts`, `message` says what
happened, and `action` what to do next, with any command to run in backticks. `tailory server run`
prints its JSON once it is ready and then keeps running.

Simple values are options, and an empty value clears a field that can be empty. Lists and changes go
in `--input`, as JSON. `--input`, `--job-description` and `--notes` take `@file`, or `-` for piped
text, with or without a byte order mark. An empty file or pipe is refused: only an empty value typed
out, such as `--notes ""`, clears a text.

A command that changes something refuses piped text that none of its options reads. It can't tell a
pipe that will stay empty from one that is slow, so it waits a tenth of a second. When text comes
later but before the command is done, the change is saved and the answer has a `warning`. Text that
comes after that goes unnoticed.

A command reads `server.json`, starting the server first if there is none, and POSTs to
`/cli/profile/get` and the like with the key. Without the key the server answers 403. The command
trusts the file only when it names `http://127.0.0.1:<port>` and a running process. A write answers
with what it changed, how the page fits and the address where the person reviews it.

The change log names the agent from its environment: `TAILORY_AGENT` if set, otherwise Claude Code,
Codex, Gemini CLI or Cursor when their shells say so, otherwise "Tailory CLI".

`tailory profile export` and `tailory application export` get the file from the server and write it
themselves, never over another file without `--force`, and keep the old file until the new one is
whole. The Download buttons in the app use links (`/download/<token>`) signed with a key made at
start-up. They last an hour, and stop working when Tailory stops.

## Develop

```sh
npm run dev --workspace tailory          # vite dev on :4413, data in apps/app/.data or $TAILORY_DEV_HOME
npm run test --workspace tailory
npm run test:e2e --workspace tailory     # the built app in Chromium; npm run build first
npm run pack:check                       # pack once, then run the three tests below on that file
npm run test:smoke --workspace tailory   # pack, install in an empty folder, start, drive it
npm run test:smoke:launch --workspace tailory  # pack, then check the background server
npm run test:smoke:global --workspace tailory  # pack, install -g into a temp prefix, then over it
```

- `src/client` is the `tailory` command, built into the one file `dist/cli.js`. It uses Node's own
  modules only, which a lint rule checks, and never opens the data. `connect.ts` finds, starts,
  replaces and stops the server.
- `src/protocol.ts` is what the command and the server agree on. `src/shared` is code both use, the
  table of commands among it.
- `src/server/main.ts` starts the server. `src/server/http.ts` holds the loopback check, the
  browser's files, `/cli/` and stopping. `src/middleware.ts` answers `/download/` and `/presence`.
- `src/server/*-functions.ts` are the server functions the pages call. Each hands its work to a
  plain module (`pages.ts`, `profile-page.ts`, `tailor-page.ts`, `application-page.ts`) that tests
  drive directly.
- `src/server/tools.ts` runs the commands for the profile and the applications.
- `src/server/render.ts` fits, prints and exports resumes with pdfmake, bundled into the build. The
  installed package has no dependencies.
- Profile and Tailor share one section editor (`src/components/editor/SectionEditor.tsx`).

Every page has the same frame: the header with its two tabs and the gear for Settings, then one to
three panes (`src/styles/layout.css`). A pane, a page or a dialog starts with a `Bar`
(`src/components/Bar.tsx`): its name, a way back, its buttons. The page's name is the `h1` and
starts at the same place on every page, at the gutter: 24 px from the left, 16 on a phone. A name
too long for its bar is cut short, with the whole of it as its tooltip; on a phone, a bar with
buttons under the name wraps it instead. In Profile and Tailor, from 64rem, the panes scroll;
elsewhere the window does, and the bars stick. The job beside an application's resume is a pane that
stays and scrolls by itself; under 64rem it goes under the resume. Room for the scrollbar is always
kept, so nothing moves from page to page. The header and the page keep it, not the window, so that
the header's line reaches the edge; `src/lib/scrollbar.ts` measures a scrollbar before the first
paint. `e2e/frame.spec.ts` holds the pages to this.

Profile, Tailor and an application show the resume with one component
(`src/components/resume/Resume.tsx`): the PDF a download gives, drawn with pdf.js, every page whole
and at its real size at most. In Profile and Tailor a click on the page opens that part in the form,
as the server says where each section, entry and bullet starts (`print-map.ts`), and a line in the
margin marks the section being edited. Under 64rem they open the resume over the form from a button.
The form is what the keyboard uses, so nothing on the pages is a tab stop. The agents' marks
(`MarkLayer.tsx`) are a layer passed to `Resume`; a click on one is the mark's. Pages that print the
same keep their canvas, and only what the person edits here may scroll them.

The list of sections in Profile and Tailor is one component, `src/components/SideNav.tsx`, and it is
where they are put in order: drag a row (a finger by its grip), use the menu on the grip, or press
Alt and the up or down arrow. On a phone the list is a strip of chips, and ⋯ has "Reorder sections",
the same list in a dialog. Basics, and Job in Tailor, stay first. The order in Profile is the one a
new application starts with; Tailor's is that application's own.

Profile lists the sections with something in them, the one that is open and those with a change
waiting. The rest are under "Add section". Each keeps its place in the order while it is empty, so it
comes back there. An entry's courses, roles or keywords are a line an application leaves out or
rewords as it does a bullet (`listLines` in core), those of a skill group or an interest too. A group
without a name is only its list, so leaving that out leaves out the group.

Tailor lists what the profile has something in, and says "1 left out" or "Left
out" beside a section when that is true, counting entries, and bullets of those that print.

Text to copy, such as the data folder, is shown by `src/components/Copyable.tsx`.

Settings is one page. `/settings/general`, `/settings/agents` and `/settings/data`, which it once
had, lead to it. Nothing in the app says how to set up an agent: the website's setup page does.

In dev, `/dev/components` shows every shared component and the motion demos.

Styles are plain CSS in cascade layers (`reset, tokens, base, layout, components, screens`), one
file per concern, pulled in by `src/styles/index.css`. `tokens.css` has one scale: the colours, which
match the website's, five text styles, seven spaces, four corner sizes and two control heights, 36 and
28 px, both 44 px under 45rem or on a touch screen. The bar's height, the gutter, the widths of the
columns, and the durations and curves of what moves are tokens too. The layout changes at 45rem
(phone) and 64rem (panes side by side) and nowhere else. A file in `screens/` can place a shared
component but not restyle it: a class that `components/` or `layout.css` defines is styled there and
nowhere else. `src/styles/styles.test.ts` holds the stylesheets to this.

Motion shows where you went, and nothing waits for it (`src/lib/motion.ts`, `src/lib/toast.ts`):

- The mark of where you are slides there in 220 ms: the line under a tab, the tint on a side bar row,
  the surface in a segmented control. Each item holds its own mark and CSS shows the current one, so
  the server draws it in place; `glide` slides it from the last one. To and from the gear it fades
  across, as the way is the width of the window.
- A dragged row follows the pointer while the others slide out of its way (`flip`), and slides into
  its place when let go. Escape, or anything else that calls the drag off, puts it back.
- A page stays until the next one has its data (one `Loading` boundary in `App.tsx`), so none is
  empty in between, and a resume seen before shows as it was until it is drawn again. What a new
  page or section brings fades in over 150 ms (`arrive`), from part way. Bars don't fade, and
  nothing fades on load or when data is read again. There are no View Transitions.
- With `prefers-reduced-motion`, the tokens drop movement and keep short fades.

`*.test.tsx` renders components on the server and queries the HTML. `*.dom.test.tsx` mounts them
in jsdom for focus, keys and timers. `src/client/commands.test.ts` drives the whole resume flow
through the command line.
