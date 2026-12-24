# Tailory command reference

Exact flags and inputs for every `tailory` command. This is the contract: `tailory help <command>` prints the same inputs as JSON Schema, generated from the tool definitions.

## Running Tailory

```sh
tailory [--port <port>]            # run in this terminal (default port 4413, env PORT); Ctrl+C stops
tailory ui [--open] [--port <p>]   # start in the background, or find the running one; print address + data folder
tailory stop                       # stop a background Tailory; no-op (exit 0) when none runs
tailory --help | -h
tailory --version | -v
```

- `ui` returns once Tailory answers. With `--open` it asks the system opener (`open`, `xdg-open`, `rundll32`); if that fails it says so and Tailory keeps running. A background Tailory stops on `tailory stop` or by itself after 30 minutes idle (an open tab checks in every minute; agent commands count as use).
- `stop` refuses a terminal Tailory with exit 1 ("Press Ctrl+C there"). Stopping always finishes requests under way (a save or export) first; new requests get 503 meanwhile.
- Tailory binds `127.0.0.1` only, has no sign-in, and refuses non-loopback `Host`/`Origin`.

## Skill and update

```sh
tailory skill install              # install the bundled agent skill (asks which agents, in a terminal)
tailory skill remove               # remove it; records preference "declined" and clears stored agents (ask first)
tailory skill status [--json]      # { installed, agents, skillVersion, cliVersion, matchesCli, preference, preferenceVersion, installedAt }
tailory update [--channel dev|stable] [--check] [--json]
```

- `skill install` runs the Vercel Skills CLI at the pinned version with the single base argument set `add <bundled skill dir> -g --skill '*' --copy --no-telemetry`, so the skill always matches the installed CLI version. Interactive runs (stdin+stdout TTYs) add no `--agent`/`-y`: the Skills CLI shows its own picker; cancelling it fails the install and stores nothing, and a changed pick is read back from its lock into the preference. Non-interactive runs are always bounded — `--agent <stored agents plus universal> -y`, or with no stored pick just `--agent universal` (plus the host agent when the environment shows one) — never a bare `-y` and never every agent. The preference `{ "skill": { "choice": "installed" | "declined", "version": "<cli version>", "at": "<ISO>", "agents": [...] } }` is stored in `preferences.json` in the data folder. `skill status` reports the stored agents and whether the canonical copy (`~/.agents/skills/tailory`) matches the bundled skill.
- `update` channel defaults from the installed version: a `-dev.` prerelease means `dev` (npm tag `dev`); otherwise `stable` (npm tag `latest`). `--check` is read-only and works from any install: it reports `{ from, to, channel, updateAvailable, installMethod }` plus `note`/`code` when an actual update would be refused, exiting 0 unless the lookup fails. One JSON object with `--json` for an update: `{ ok, channel, from, to, updated, skillRefreshed, code? }`. Codes: `no-stable-release` (stable target is still a `0.0.0…` placeholder), `downgrade` (target older than installed, allowed only with an explicit `--channel`), `unsupported-install` (not a global npm install — prints the exact `npm install -g tailory@…` command), `foreground-running` (a terminal Tailory must be stopped with Ctrl+C first), `install-failed`, `verify-failed`, `npm-error`, `stop-failed`, `usage`. After a failed install/verify, update restarts the previous background Tailory when its binary still answers and prints the exact recovery command either way.
- `update` only proceeds for a global npm install (the package realpath must sit under `npm root -g`). For npx, a local checkout, pnpm, bun, or yarn it exits 1. It never uses sudo. Ask the user before running it.

## Agent commands

Form: `tailory <command> [--input <json> | --input @<file> | --input -]`. Dashes/underscores interchangeable. Exit 0 = line + JSON result on stdout. Exit 1 = what to fix on stderr, and nothing was changed. Exit 2 = usage mistake.

An unknown or wrongly typed field is refused by name, with the valid ones. Every write answers with `changed`; when it is `false`, nothing was different and nothing was logged. If the page can't be measured after a save, the command still succeeds, with `page: null` and a `warning`: don't run it again.

### `get-profile` — input `{}`

Returns `{ profile, updatedAt }`; the profile is JSON Resume shape (`basics`, `work`, `projects`, `education`, `volunteer`, `awards`, `certificates`, `skills`, `languages`, `publications`, `interests`, `references`) and every entry and bullet has a stable `id` — those ids are how the other commands address items.

### `update-profile` — all fields optional; all edits apply together or none

- `replace`: a whole JSON Resume document, or the `profile` that `get-profile` returned. Replaces the entire profile. First import only, with the user's approval. Entries, bullets and links that are the same keep their ids, so applications keep their tailoring. Give a new item no id: two items with one id are refused. Fields Tailory doesn't keep are left out and listed in `ignoredFields`, such as `meta` or `work.team`. A work or volunteer entry with a `startDate`, no `endDate` and no Tailory id is the current one.
- `basics`: fields merged into `basics` (`name`, `label`, `email`, `phone`, `url`, `summary`, `location`, `profiles`); a profile link's `network` is read from its URL. `profiles` replaces the whole list of links.
- `add`: `[{ "section": "<ENTRY_SECTION>", "entry": {...} } | { "entryId": "<id>", "bullet": "<text>" }]`. Entry sections: `work`, `volunteer`, `education`, `awards`, `certificates`, `skills`, `languages`, `interests`, `references`, `projects`.
- `change`: `[{ "id": "<entry id>", "fields": {...} }]` merges fields into an entry; `{ "id": "<bullet id>", "fields": { "text": "…" } }` rewords a bullet. Clear a text field with `""`, not `null`.
- `remove`: `[ "<entry or bullet id>" ]`. Removing profile items removes them from applications too; an application's wording for one returns if the removal is undone.
- `sectionOrder`: profile section order, first to last. Keys: `summary`, `work`, `projects`, `education`, `volunteer`, `awards`, `certificates`, `skills`, `languages`, `publications`, `interests`, `references`.

Returns `{ changed, added, ignoredFields, entries, bullets, page, updatedAt, url }` where `added` lists new ids and `url` is the profile page. These writes are logged as the agent and normally wait for the user to keep or undo them — except profile edits the user asked for in the UI, which are born kept. Never use `replace` to "fix" a profile the user already maintains by hand without asking.

### `list-applications` — input `{ status?, archived?, query? }`

`status`: subset of `drafting | applied | interviewing | closed`. `archived`: `exclude` (default) | `include` | `only`. `query`: text the company or role contains. Returns `{ applications: [...] }`, most recently changed first; each has `id`, `company`, `role`, `status`, `outcome`, `offer`, `archived`, timestamps, `postingUrl`, `url`.

### `create-application` — input `{ company, role, postingUrl?, jobDescription?, pageTarget?, template? }`

Required: `company`, `role`. `postingUrl` must be a URL. `jobDescription` is the posting text, kept with the application. `pageTarget`: integer pages or `null`. `template`: `modern | minimal | compact-ats`. Starts `drafting` with a resume keeping the whole profile; cut it down with `tailor-application`. Returns the application summary, `page`, `staleRewordings` count, and `url`.

### `get-application` — input `{ id }`

Returns the application (with `jobDescription`, `notes`), `tailoring` (`excluded`, `rewordings`, `sectionOrder`, `template`, `pageTarget`, `autoFit`), `resume` exactly as it will print, `staleRewordings` (rewordings whose profile text changed since — each with `profileText` so you can decide whether to refresh, drop by rewording back to the profile text, or leave it), `page`, `pendingChanges` count, and `url`. Unknown id → error naming `list-applications`.

### `tailor-application` — input `{ id, exclude?, include?, reword?, sectionOrder?, template?, pageTarget?, autoFit? }`

- `exclude` / `include`: profile entry ids, bullet ids, contact keys (`contact:email`, `contact:phone`, `contact:url`, `contact:location`, and `contact:profile:<link id>` for each profile link), and `"basics:summary"` for the summary. An id in both lists is an error; unknown ids are refused with a pointer to `get-profile`.
- `reword`: `[{ "itemId", "field", "text" }]`. A bullet's field is `text`; `"basics"` is the item for summary/label wording. Rewording to the profile's exact text drops the rewording. Unknown item or unrewordable field → error lists the valid fields.
- `sectionOrder`: sections first to last; unlisted sections follow in their existing order.
- `template`: `modern | minimal | compact-ats`.
- `pageTarget`: pages to fit on, or `null` for none. `autoFit`: let Tailory tighten spacing to meet it, smallest density that fits.

Returns the application, `page` (`pageTarget`, `pagesNeeded`, `linesOver`, `lastPageFill`, `density`, `message`), `staleRewordings` count, and `url`. These changes wait as pending for the user.

### `update-application` — input `{ id, status?, outcome?, offer?, notes?, appliedAt?, closedAt?, archived?, company?, role?, postingUrl?, jobDescription? }`

Statuses: `drafting | applied | interviewing | closed`. Closing requires `outcome`: `accepted | declined | rejected | withdrawn`; it is refused on an open application. `offer: true` means an offer waiting on the user's answer, and is refused unless the status is `interviewing`; accepting or declining closes it with that outcome. Moving status keeps `appliedAt`/`closedAt` in step unless you pass them. `postingUrl`/`jobDescription` accept `null` to clear. Dates are ISO strings such as `2026-11-26`.

### `export-resume` — input `{ applicationId?, format? }`

`format`: `pdf` (default) | `json`. Without `applicationId`, exports the profile. Returns `{ url, token?, expiresAt?, format, applicationId }` — a loopback download link, valid one hour, only while Tailory runs. Give the link to the user; do not fetch it yourself as a substitute. With nothing running this command errors and tells you to start `tailory ui` first.

## Environment

- `PORT` — default port when `--port` is absent.
- `TAILORY_AGENT` — your name in the change log (otherwise detected: Claude Code, Codex, Gemini CLI, Cursor, else "Tailory CLI").
- `TAILORY_NO_SKILL_PROMPT=1` (also `true`/`yes`) — suppresses the one-time interactive skill-install offer.
- `CI`, or coding-agent environments (`CLAUDECODE`, `CODEX_*`, `OPENCODE*`, `GEMINI_CLI`, `CURSOR_AGENT`, `AIDER_*`, …) — suppress the skill prompt. The prompt also waits at most 60 seconds; EOF or a timeout stores no answer.
