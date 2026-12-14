# tailory

The Tailory app: a Solid 2 app with its own PGlite database, run on your own computer. It serves
the web app on loopback and gives agents on the same computer a command line. Dev builds only; no
stable release yet.

## Run it

```sh
npx tailory@dev
# or install it:
npm i -g tailory@dev
tailory
```

Every change to this app or `packages/core` on `main` publishes a dev build to npm under `dev`,
versioned `0.0.0-dev.<UTC timestamp>`. Until the first stable release, `latest` points at it too.
Pin one with `tailory@0.0.0-dev.<timestamp>`.

```text
-p, --port <port>  Port to listen on (default 4413, env PORT)
-h, --help         Show the help
-v, --version      Show the version
```

Tailory binds `127.0.0.1` and has no sign-in. It refuses any request whose `Host` or `Origin` isn't
a loopback address, static files included, so a web page on another site can't reach it through
DNS rebinding or a cross-site request.

## Data

Everything lives in the data folder: `$XDG_DATA_HOME/tailory` or `~/.local/share/tailory` on
Linux, `~/Library/Application Support/Tailory` on macOS, `%LOCALAPPDATA%\Tailory` on Windows.

| Path           | What it is                                                                    |
| -------------- | ----------------------------------------------------------------------------- |
| `database/`    | PGlite. `drizzle/` migrations run at start-up                                 |
| `tailory.lock` | Held by the one process using the folder; a second `tailory` refuses to start |
| `server.json`  | While Tailory runs: its pid, address and a random key, readable by you only   |

The schema (`src/server/db/schema.ts`) is one profile row, the applications, and the change log.
Earlier dev builds kept a different schema in `pglite/`; this build doesn't read it.

Every write goes through the data layer (`src/server/data`) and logs a change, with the value
before and after it, in the same transaction. Your own changes are born `kept`. An agent's are
`pending` until you keep or undo them on the Application page, line by line or all at once
(`src/server/data/lines.ts`). Undo refuses when a line reads differently since the change, and
says what it reads now. Nothing in an application changes the profile unless you ask.

Settings › Data exports the profile and every application as one JSON file, and erases them.

## The command line

Agents run the resume tools as commands. `tailory help` lists them and explains how to work with
Tailory, `tailory help <command>` prints one command's input as JSON Schema, and
`tailory <command> --input <json>` runs one (`--input @file` reads a file, `--input -` reads
stdin). Dashes and underscores both work. A command prints a line, then its result as JSON, and
exits 0, or prints what to fix and exits 1 (2 for a usage mistake).

| Command              | Does                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `get-profile`        | The profile, with an id on every entry and bullet                                         |
| `update-profile`     | Replace it, merge `basics`, add, change or remove entries and bullets, set `sectionOrder` |
| `list-applications`  | Filter by status, archived and a text query                                               |
| `create-application` | Company, role, posting link and job description; starts from the whole profile            |
| `get-application`    | Job details, tailoring, the resume as it will print, the page result, pending changes     |
| `tailor-application` | Leave out or put back items, reword lines, section order, template, page target, fit      |
| `update-application` | Status, outcome, offer, notes, dates, job details, archive                                |
| `export-resume`      | A download link for an application's or the profile's PDF or JSON Resume                  |

While Tailory runs, a command reads `server.json` and POSTs to `/cli/<command>` with the key, so
the web app shows the change at once. Without the key the server answers 403. With no Tailory
running, the command opens the data folder itself, taking the lock, and lets it go when done.
Every write answers with the page result and the application's link, and waits for review.

The change log names the agent from its environment: `TAILORY_AGENT` if set, otherwise Claude
Code, Codex, Gemini CLI or Cursor when their shells say so, otherwise "Tailory CLI". Settings ›
Agents and the first-run screen show the message to paste into an agent, naming
`npx tailory@<version>` when npx started Tailory, or `tailory`.

Download links (`/download/<token>`) are signed with a key made at start-up and last an hour, so
they stop working when Tailory stops.

## Develop

```sh
npm run dev --workspace tailory          # vite dev on :4413, data in apps/app/.data
npm run test --workspace tailory
npm run test:e2e --workspace tailory     # the built app in Chromium; npm run build first
npm run test:smoke --workspace tailory   # pack, install in an empty folder, start, drive it
npm run db:generate --workspace tailory  # after editing src/server/db/schema.ts
```

The code:

- `src/main.ts` starts the server or runs a command. `src/middleware.ts` holds the loopback
  check, `/cli/` and `/download/`.
- `src/server/*-functions.ts` are the server functions the pages call; each hands its work to a
  plain module (`pages.ts`, `profile-page.ts`, `tailor-page.ts`, `application-page.ts`) that tests
  drive directly.
- `src/server/tools.ts` defines the commands; `src/server/agent-cli.ts` runs them.
- `src/server/render.ts` fits, prints and exports resumes with pdfmake, bundled into the build.
  The installed package depends on PGlite alone.
- Profile and Tailor share one section editor (`src/components/editor/SectionEditor.tsx`). The
  preview is the same PDF a download gives, drawn with pdf.js.

In dev, `/dev/components` shows every shared component and the motion demos.

Styles are plain CSS in cascade layers (`reset, tokens, base, layout, components, screens`), one
file per concern, pulled in by `src/styles/index.css`. Every colour, duration and curve is a token
in `tokens.css`; the colours match the website's. Cobalt (`--color-primary`) means "where you are"
or "the main action". With `prefers-reduced-motion`, the tokens drop movement and keep short fades.
Pages swap at once; motion is for feedback inside a page (`src/lib/motion.ts`, `src/lib/toast.ts`).

`*.test.tsx` renders components on the server and queries the HTML. `*.dom.test.tsx` mounts them
in jsdom for focus, keys and timers. `src/server/agent-cli.test.ts` drives the whole resume flow
through the command line.
