# How Tailory works

## Run it

You need Node.js 24.19 or later. Both of these install Tailory and its agent skill; run them again
to update.

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
```

`-g` installs the skill for every project, not only the current folder.

```sh
tailory ui            # start in the background and open it in your browser
tailory server stop   # stop it
tailory server run    # or run it in this terminal; Ctrl+C stops it
```

`npx tailory@dev ui` tries Tailory without installing it.

Every push to `main` with a pending changeset publishes a dev build to npm under `dev`, versioned
`<next version>-dev.<UTC YYYYMMDD>.<run number>`. Until the first stable release, `latest` points
at it too. Pin one with `tailory@<that version>`.

It listens on port 4413, or the one in `PORT` or `--port`. `tailory --help` lists every command.

One server does all the work: it has the data open, and serves the web app and the agent's commands.
The first command that needs it starts it in the background, or says why it can't.
`tailory server run` runs the same server in your terminal. In the background it prints to
`tailory.log`. `tailory ui` asks the system to open the address (`open`, `xdg-open` or `rundll32`),
and if that fails, says what the address is. `tailory server status` says whether Tailory runs,
where, and where its data is.

The server stops on `tailory server stop`. In a terminal it runs until then or Ctrl+C, and says when another
command stopped it. In the background it also stops once nothing has used it for 30 minutes. A
visible Tailory tab counts as use; a hidden one doesn't. Time the computer spends asleep doesn't
count. Nothing starts Tailory when you log in.

However it stops, it first finishes the requests under way, such as a save or an export, for up to 15
seconds, and answers new ones 503 meanwhile. In a terminal, a second Ctrl+C stops it at once.

A server belongs to one build of Tailory. A command from another build, such as after an update, asks
it to stop, waits for it to finish, and starts its own. Until then the old server keeps working even
though its files are gone: it loads all it needs when it starts.

A command sends its headers first (`Expect: 100-continue`) and its input only once the server has
taken it on. Before that nothing has run, so the command can safely try again. After it, the command
is never sent twice: if the server dies without answering, the command says to check whether the
change was saved.

Tailory binds `127.0.0.1` and has no sign-in. It refuses any request whose `Host` or `Origin` isn't
a loopback address, static files included, so a web page on another site can't reach it through
DNS rebinding or a cross-site request.

## Data

Everything lives in the data folder: `$XDG_DATA_HOME/tailory` or `~/.local/share/tailory` on
Linux, `~/Library/Application Support/Tailory` on macOS, `%LOCALAPPDATA%\Tailory` on Windows.

| Path          | What it is                                                         |
| ------------- | ------------------------------------------------------------------ |
| `tailory.db`  | SQLite. Only the server opens it, and one server at a time         |
| `server.json` | While the server runs: its pid, address, build and a random key    |
| `tailory.log` | What the last background server printed, once it had the data open |

The folder and its files are readable by your account only. The lock on `tailory.db` is the operating
system's, so it goes when the process does, even after a crash. A saved change is on the disk before
Tailory confirms it. A `tailory.db-journal` file beside it holds a save under way, and is empty
otherwise.

The schema (`src/server/db.ts`) is one profile row, the applications, the change log, and what the
last restore replaced. The database records its schema version, and a Tailory older than the data
refuses to open it. Earlier dev builds kept their data in `database/` or `pglite/`. This one can't
read those: it starts empty beside them, leaves them alone, and says once where they are.

Every write goes through the data layer (`src/server/data`) and logs a change, with what was there
before it, in the same transaction. The log keeps the last 30 changes; any of them can be undone, a
Keep or an Undo included, and what changed again since stays.

Beside the profile and each application is the version you last accepted, for as long as an agent
has changed it since, and which agent changed what. What waits for you is the difference between the
two versions, field by field (`src/lib/edits.ts`). Keep moves an agent's edit into the accepted
version; Undo puts the accepted value back. You accept what you write by writing it, and nothing
beside it: fix one line of an entry an agent added, and the rest of the entry still waits. Undoing
an agent's change never takes yours back. Nothing in an application changes the profile unless you
ask.

Settings › Data exports everything as one JSON file: the profile, the applications, what waits for
review and the change log. Restore takes such a file back. The whole file is checked first, with
core's normalizers as the rules, then replaces everything in one transaction, or nothing. An export
is written through the same rules, so what an earlier build stored comes back too. A change to them
must go on taking older exports: `src/server/testing/export-v2.json` holds one.

What a restore replaced stays in the database so that you can undo it. There is one such copy. A
second restore with nothing changed in between keeps it, and otherwise the dialog names the copy it
will delete before you agree. Erase deletes it too, and says so. Restoring is done in the app, and
there is no command for it.

## Open pages

Every page follows what is written elsewhere, by an agent or in another tab. A visible tab checks in
every two seconds, and at once when you return to it (`POST /presence`, `src/lib/live.ts`). The
answer changes with every write, and the page then asks for its data again. A hidden tab doesn't
check in.

Nothing moves under you. While something isn't saved, or a dialog, menu or change is open, the page
stays as it is and catches up after. A field you are in keeps its text until you leave it or go to
another window, and everything around it comes in. It says with `data-path` where in the page's data
its text is (`src/lib/focus.ts`). What the page asked for before it saved something is asked for
again, so it never shows older text than yours.

When you and someone else both changed the profile or an application, Tailory saves both. Only when
it is the same field, or the same line in Tailor, does it ask, with both versions. For the text of an
application, the page sends the versions of it you have seen (`src/lib/seen.ts`), and the server
refuses to write over any other, also when the text was cleared or a line was put back to the
profile's words (`src/server/conflicts.ts`). The change log says who wrote the other version. A
restore, its undo and an erase count too: an open tab shows what they left, and asks before it saves
over it.

When Tailory isn't running, the app says so and keeps what you typed. Leaving a page waits until it
is saved (`src/lib/unsaved.ts`). Once Tailory is back, the page saves and carries on. What Tailory
refuses to save, such as notes that are too long, it says why, and you can leave without it. If an
update replaced Tailory, the tab loads the new build once nothing in it is unsaved, open or being
typed in, or when you go to another page. Until then it says that Tailory was updated.

An application's printed page is kept until something it prints changes (`src/server/prints.ts`). The
board prints one at a time and lets commands go first between layouts.

## The command line

`src/shared/commands.ts` is one table with every command: what it does, its options and an example.
The command line is read by it, `tailory help` is printed from it, and the server checks its input
against it. `tailory guide` prints the agent skill, which says how to do the work with them.

Every command except `help`, `guide` and `--version` prints one JSON object and nothing else on
standard output. Notes for a person go to standard error.

```json
{"ok":true,"data":{}}
{"ok":false,"error":{"reason":"not-found","message":"…","action":"…"}}
```

A failure exits with 1. `reason` is a word from the list in `src/protocol.ts`, `message` says what
happened, and `action` what to do next, with any command to run in backticks. `tailory server run`
prints its JSON once it is ready and then keeps running.

Simple values are options, and an empty value clears a field that can be empty. Lists and edits go in
`--input`, as JSON. `--input`, `--job-description` and `--notes` take `@file`, or `-` for piped text,
with or without a byte order mark. An empty file or pipe is refused: only an empty value typed out,
such as `--notes ""`, clears a text.

A command that changes something refuses piped text that none of its options reads. It can't tell a
pipe that will stay empty from one that is slow, so it waits a tenth of a second for text. When text
comes later but before the command is done, the change is saved and the answer has a `warning`. Text
that comes after that goes unnoticed.

If you started Tailory with npx, use the versioned command from Settings › Agents wherever this guide
says `tailory`.

A command reads `server.json`, starting the server first if there is none, and POSTs to
`/cli/profile/get` and the like with the key. Without the key the server answers 403. The command trusts the file
only when it names `http://127.0.0.1:<port>` and a running process.
A write answers with what it changed, how the page fits and the address where the person reviews it.

The change log names the agent from its environment: `TAILORY_AGENT` if set, otherwise Claude
Code, Codex, Gemini CLI or Cursor when their shells say so, otherwise "Tailory CLI". Settings ›
Agents and the first-run screen show the message to paste into an agent, naming
`npx tailory@<version>` when npx started Tailory, or `tailory`.

`tailory profile export` and `tailory application export` get the file from the server and write it
themselves, never over another file without `--force`. With it, the old file stays until the new one
is whole. The Download buttons in the web app use links (`/download/<token>`) signed with a key made
at start-up. They last an hour, and stop working when Tailory stops.

## Develop

```sh
npm run dev --workspace tailory          # vite dev on :4413, data in apps/app/.data
npm run test --workspace tailory
npm run test:e2e --workspace tailory     # the built app in Chromium; npm run build first
npm run pack:check                       # pack once, then run the three tests below on that file
npm run test:smoke --workspace tailory   # pack, install in an empty folder, start, drive it
npm run test:smoke:launch --workspace tailory  # pack, then check the background server
npm run test:smoke:global --workspace tailory  # pack, install -g into a temp prefix, then over it
```

The code:

- `src/client` is the `tailory` command, built into the one file `dist/cli.js`. It uses Node's own
  modules only, which a lint rule checks, and never opens the data. `connect.ts` finds, starts,
  replaces and stops the server.
- `src/protocol.ts` is what the command and the server agree on. `src/shared` is code both use, the
  table of commands among it.
- `src/server/main.ts` starts the server. `src/server/http.ts` holds the loopback check, the
  browser's files, `/cli/`, and stopping. `src/middleware.ts` answers `/download/` and `/presence`.
- `src/server/*-functions.ts` are the server functions the pages call; each hands its work to a
  plain module (`pages.ts`, `profile-page.ts`, `tailor-page.ts`, `application-page.ts`) that tests
  drive directly.
- `src/server/tools.ts` runs the commands for the profile and the applications.
- `src/server/render.ts` fits, prints and exports resumes with pdfmake, bundled into the build.
  The installed package has no dependencies.
- Profile and Tailor share one section editor (`src/components/editor/SectionEditor.tsx`). The
  preview is the same PDF a download gives, drawn with pdf.js.

In dev, `/dev/components` shows every shared component and the motion demos.

Styles are plain CSS in cascade layers (`reset, tokens, base, layout, components, screens`), one
file per concern, pulled in by `src/styles/index.css`. Every colour, duration and curve is a token
in `tokens.css`; the colours match the website's. Cobalt (`--color-primary`) means "where you are"
or "the main action". With `prefers-reduced-motion`, the tokens drop movement and keep short fades.
Pages swap at once; motion is for feedback inside a page (`src/lib/motion.ts`, `src/lib/toast.ts`).

`*.test.tsx` renders components on the server and queries the HTML. `*.dom.test.tsx` mounts them
in jsdom for focus, keys and timers. `src/client/commands.test.ts` drives the whole resume flow
through the command line.
