# How Tailory works

## Run it

```sh
npm install -g tailory@dev   # install it (Node 24.19+)
tailory ui --open            # start in the background and open it in your browser
tailory stop                 # stop it
tailory                      # or run it in this terminal; Ctrl+C stops it
```

On first run in an interactive terminal, Tailory offers once to install the agent skill (or run
`tailory skill install`). Update a global install with `tailory update`. `npx tailory@dev` still
works for trying Tailory without installing, but `update` refuses npx runs and prints the install
command instead.

Every push to `main` with a pending changeset publishes a dev build to npm under `dev`, versioned
`<next version>-dev.<UTC YYYYMMDD>.<run number>`. Until the first stable release, `latest` points
at it too. Pin one with `tailory@<that version>`.

```text
-p, --port <port>  Port to listen on (default 4413, env PORT)
    --open         With ui: open the address in your browser
-h, --help         Show the help
-v, --version      Show the version
```

`tailory skill install|remove|status [--json]` manages the agent skill bundled in this package
(`skills/tailory`) through the pinned Vercel Skills CLI. In a terminal, install shows the Skills
CLI's own agent picker and the skill is installed for the agents the user picks (cancelling the
picker fails the install and stores nothing); non-interactive installs reuse the stored pick, or a
bounded fallback of the universal target plus the host agent — never every agent. The choice is
recorded in `preferences.json` in the data folder as
`{ "skill": { "choice": "installed" | "declined", "version": "<cli version>", "at": "<ISO>", "agents": [...] } }`;
`remove` records `declined` and clears `agents`. The first-run offer appears only with no stored
preference, on a TTY stdin and stdout, with `CI` unset and not inside a coding agent, after a
successful command other than `stop`, and never for `--json`, `--help`, `--version`, `skill`,
`update`, or the background entry point; it waits at most 60 seconds, and EOF/timeout store no
answer. `TAILORY_NO_SKILL_PROMPT=1` (also `true`/`yes`) suppresses it.

`tailory update [--channel dev|stable] [--check] [--json]` updates a global npm install and
refuses every other install method. The channel defaults from the installed version (`-dev.`
means `dev`, else `stable` maps to npm `latest`). It looks the target up with `npm view`
(strictly validated), refuses a placeholder (`0.0.0…`) stable target (`no-stable-release`) or a
silent downgrade (`downgrade`, allowed with an explicit `--channel`), stops a running Tailory
through the `tailory stop` path, installs the exact target with `npm install -g`, verifies the
installed shim's `--version`, refreshes the skill when the preference is `installed`, and prints `old → new` with the channel. `--check` is
read-only, works from any install, and reports `{ from, to, channel, updateAvailable,
installMethod }` plus a refusal note. `--json` prints one object:
`{ ok, channel, from, to, updated, skillRefreshed, code? }`.

One server does all the work: it has the data open, and serves the web app and the agent's commands.
The first command that needs it starts it in the background, or says why it can't. `tailory` runs the
same server in your terminal. In the background it prints to `tailory.log`. `tailory ui` prints its
address and data folder; `--open` asks the system to open the address (`open`, `xdg-open` or
`rundll32`), and if that fails, `tailory ui` says so and Tailory keeps running.

The server stops on `tailory stop`. In a terminal it runs until then or Ctrl+C, and says when another
command stopped it. In the background it also stops once nothing has used it for 30 minutes. A
visible Tailory tab checks in every minute (`POST /presence`); a hidden one doesn't. Time the computer
spends asleep doesn't count. Nothing starts Tailory when you log in.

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

| Path               | What it is                                                            |
| ------------------ | --------------------------------------------------------------------- |
| `tailory.db`       | SQLite. Only the server opens it, and one server at a time            |
| `server.json`      | While the server runs: its pid, address, build and a random key       |
| `tailory.log`      | What the last background server printed, once it had the data open    |
| `preferences.json` | The skill preference (`installed`/`declined`, CLI version, timestamp) |

The folder and its files are readable by your account only. The lock on `tailory.db` is the operating
system's, so it goes when the process does, even after a crash. A saved change is on the disk before
Tailory confirms it. A `tailory.db-journal` file beside it holds a save under way, and is empty
otherwise.

The schema (`src/server/db.ts`) is one profile row, the applications, and the change log. The database
records its schema version, and a Tailory older than the data refuses to open it. Earlier dev builds
kept their data in `database/` or `pglite/`. This one can't read those: it starts empty beside them,
leaves them alone, and says once where they are.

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

Settings › Data has separate controls to export everything as JSON or erase the data.

## The command line

Agents run the resume tools as commands. `tailory help` lists them and explains how to work with
Tailory, `tailory help <command>` prints one command's input as JSON Schema, and
`tailory <command> --input <json>` runs one (`--input @file` reads a file, `--input -` reads
stdin). Dashes and underscores both work. A command prints a line, then its result as JSON, and
exits 0, or prints what to fix and exits 1 (2 for a usage mistake).

`tailory help` builds the command list and each input schema from the tool definitions in
`src/server/tools.ts`, so that file is the command reference. If you started Tailory with npx, use
the versioned command from Settings › Agents wherever this guide says `tailory`.

A command reads `server.json`, starting the server first if there is none, and POSTs to
`/cli/<command>` with the key. Without the key the server answers 403. The command trusts the file
only when it names `http://127.0.0.1:<port>` and a running process.
Each write returns the page fit and a link to the profile or application you changed.
Agent edits wait for the person to review them.

The change log names the agent from its environment: `TAILORY_AGENT` if set, otherwise Claude
Code, Codex, Gemini CLI or Cursor when their shells say so, otherwise "Tailory CLI". Settings ›
Agents and the first-run screen show the message to paste into an agent, naming
`npx tailory@<version>` when npx started Tailory, or `tailory`.

The download links of `export-resume` (`/download/<token>`) are signed with a key made at start-up and
last an hour, so they also stop working when Tailory stops.

## Develop

```sh
npm run dev --workspace tailory          # vite dev on :4413, data in apps/app/.data
npm run test --workspace tailory
npm run test:e2e --workspace tailory     # the built app in Chromium; npm run build first
npm run pack:check                       # pack once, then run the three tests below on that file
npm run test:smoke --workspace tailory   # pack, install in an empty folder, start, drive it
npm run test:smoke:launch --workspace tailory  # pack, then check the background server
npm run test:smoke:global --workspace tailory  # pack, install -g into a temp prefix, check the bin
```

The code:

- `src/client` is the `tailory` command, built into the one file `dist/cli.js`. It uses Node's own
  modules only, which a lint rule checks, and never opens the data. `connect.ts` finds, starts,
  replaces and stops the server; `skill.ts` and `update.ts` run `tailory skill` and `tailory update`.
- `src/protocol.ts` is what the command and the server agree on. `src/shared` is code both use.
- `src/server/main.ts` starts the server. `src/server/http.ts` holds the loopback check, the
  browser's files, `/cli/`, `/presence`, and stopping. `src/middleware.ts` answers `/download/`.
- `src/server/*-functions.ts` are the server functions the pages call; each hands its work to a
  plain module (`pages.ts`, `profile-page.ts`, `tailor-page.ts`, `application-page.ts`) that tests
  drive directly.
- `src/server/tools.ts` defines the agent's commands.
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
