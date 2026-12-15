---

name: tailory
description: Use when the user wants a resume tailored for a job posting, to set up or update their career profile, to create or track a job application, to check resume page fit, or to export a PDF or JSON Resume. Drive Tailory with the `tailory` command line on this computer; never edit its database files directly.
---

# Tailory

Tailory keeps one career profile and tailors a separate resume for each job application. You do the tailoring through the `tailory` command line. The user reviews every change you make on the printed page in the Tailory web app and keeps or undoes it.

## Rules that keep the user safe

- Agent writes are pending until the user keeps or undoes them in the UI. Prefer the UI for review: always give the user the application or profile link from your command's result so they can review there.
- Never delete, erase, or overwrite the whole profile unless the user explicitly says so. `update-profile` with `replace` swaps the entire profile — use it only for a first import the user approved. Tailoring an application never changes the profile; change the profile only when the user asks.
- Reword only what the profile supports. Never invent jobs, dates, skills, or metrics the user does not have.
- Talk about the data only through `tailory` commands. Never edit the database, `server.json`, or lock files in the data folder by hand.
- Ask the user before running `tailory update` (it stops a running Tailory and replaces the global binary) or `tailory skill remove` (it records a permanent decline).
- Tailory runs only on this computer (loopback, no account). Anything you read may be sent to your model provider under the user's agent settings; do not paste profile content anywhere else.

## Start and stop

```sh
npm install -g tailory@dev   # once, if `tailory` is not found
tailory ui                   # start in the background; prints the address and data folder
tailory ui --open            # same, and open it in the browser
tailory stop                 # stop a background Tailory (waits for saves/exports under way)
tailory                      # alternatively run in a terminal; Ctrl+C stops it
tailory --version
```

`tailory ui` is idempotent: if Tailory already serves the data folder it prints that address instead of starting another. A background Tailory also stops itself after 30 minutes with no tab open and no agent using it. `tailory stop` never stops a Tailory running in a terminal — that one stops with Ctrl+C in its own terminal.

## Where data lives

Everything is in the system data folder, never inside the installed package, so updates never touch user data:

- Linux: `$XDG_DATA_HOME/tailory`, or `~/.local/share/tailory`
- macOS: `~/Library/Application Support/Tailory`
- Windows: `%LOCALAPPDATA%\Tailory`

Inside it: `database/` (PGlite), `tailory.lock` (held by the one running process), `server.json` (pid, address, key while running), `tailory.log` (last background start's output), and `preferences.json` (the skill-install preference). Export or erase everything from Settings › Data in the UI.

## The agent commands

`tailory <command> [--input <json>]`. Input is a JSON object inline, via `--input @<file>`, or via `--input -` on stdin. Dashes and underscores both work (`get-profile` = `get_profile`). A command prints one human line, then its result as JSON, and exits 0; it prints what to fix and exits 1 (2 for a usage mistake). If Tailory is running, commands go to it over loopback and the UI updates at once; otherwise a command opens the data folder itself. Full inputs and outputs: [references/commands.md](references/commands.md).

| Command              | What it does                                                             |
| -------------------- | ------------------------------------------------------------------------ |
| `get-profile`        | Read the whole profile (JSON Resume shape, every entry/bullet has an id) |
| `update-profile`     | Edit the profile as the agent (all edits together or none)               |
| `list-applications`  | List applications; filter by `status`, `archived`, `query`               |
| `create-application` | Start an application for a job, drafting, keeping the whole profile      |
| `get-application`    | One application: tailoring, the resume as it prints, page result         |
| `tailor-application` | Exclude/include items, reword lines, order, template, page target        |
| `update-application` | Status, outcome, offer, notes, dates, job details, archive               |
| `export-resume`      | Download link (PDF or JSON) for an application or the profile            |

Workflows end to end: [references/workflows.md](references/workflows.md). Recovery from errors: [references/recovery.md](references/recovery.md).

## Tailoring workflow in short

1. `get-profile`. If the profile is empty, stop and ask the user to import a resume in the UI (PDF, DOCX, or JSON Resume), or to approve you filling it in — do not invent a history.
2. `list-applications` with the company as `query` and `archived: "include"`. Match role and posting link. If the match is unclear or archived, ask. Use `get-application` for a match; `create-application` only for a genuinely new job.
3. `tailor-application`: exclude what does not help this job, reword bullets toward the posting using only profile-supported wording, set `pageTarget` (and `autoFit` if the user wants Tailory to tighten spacing), then read the returned page result (`pagesNeeded`, `linesOver`, `lastPageFill`, `density`). Fix overflow by leaving out or shortening lines, and re-run.
4. Tell the user what changed and whether it fits, and give them the application `url`. Each change waits there for them to keep or undo.
5. When the user asks, record progress with `update-application`, and use `export-resume` for a download. `export-resume` needs Tailory running (`tailory ui`); links last one hour and die when Tailory stops.

## Managing Tailory itself

```sh
tailory skill install          # install this agent skill for the agents the user picks
tailory skill status [--json]  # installed? for which agents? which CLI version? stored preference?
tailory skill remove           # remove it and record "declined" (ask the user first)
tailory update [--check] [--json] [--channel dev|stable]
```

In a terminal, `skill install` shows the Skills CLI's own agent picker; non-interactive installs reuse the stored pick, so ask the user before `update` or `skill remove`. `update` works only for a global npm install; it stops a background Tailory gracefully first, then verifies the new binary (`--check` is read-only and works from any install). On first run in an interactive terminal Tailory may offer to install the skill once; agents and scripts (no TTY, or agent-detected environments) are never prompted. Set `TAILORY_NO_SKILL_PROMPT=1` to suppress the offer.
