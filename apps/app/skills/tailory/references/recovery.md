# Tailory recovery

Work from the error text first — Tailory's errors name the fix. Escalate to file surgery only where this page says so.

## "Tailory stopped before it answered"

Tailory took the command on and then ended. If the command was a change, it may or may not be saved. Look first, with `get-profile`, `list-applications` or `get-application`, and send it again only if the change isn't there.

## "Tailory isn't allowed to listen on ..." or "... to connect to 127.0.0.1"

The sandbox you run in blocks this computer's own address, or won't let you use it. Ask the user to allow commands to listen and connect on `127.0.0.1`, then retry. Nothing leaves the computer that way.

## "Port 4413 is already in use"

Another program has the port. Run `tailory ui --port <another>`; later commands find Tailory there.

## "is still busy" or "is using ..."

Tailory is finishing long work, or an older copy still runs. Wait a moment and retry. In a sandbox, Tailory may be running outside it: ask the user to allow connections to `127.0.0.1`. If it lasts, ask the user to run `tailory stop`, or to end the process the message names. There is never a file to delete.

## "saved by a newer Tailory"

The data was last opened by a newer version than this one. Nothing was changed. Ask the user to update Tailory, then retry.

## "Tailory can't read ..."

The data file is damaged. Tailory left it as it is and won't open it. Tell the user which file it is. If they have a backup, they can put it in its place. Never delete the file, and move it out of the folder to start empty only when the user says so.

## "The disk is full"

The change was not saved. Ask the user to free some space, then run the command again.

## "Tailory isn't allowed to write to ..."

The data folder, or a file in it, belongs to another account or is read-only. Tell the user which folder it is. Don't change its owner or permissions yourself.

## "This Tailory starts empty"

An earlier version kept its data in a format this one can't read. The message names the folder it is still in, and appears once. Tell the user, and leave that folder alone. They can import a resume to start again.

## Tailory doesn't start

The command says why. If it only says "Tailory couldn't start", run `tailory` in a terminal to see the error.

## Page overflow

`tailor-application` answers with `page` (`pagesNeeded > pageTarget`, `linesOver > 0`). Fix by excluding the least relevant entries/bullets or shortening reworded lines, then re-run and read the new `page`. `autoFit: true` tightens spacing first, smallest density that fits — it cannot rescue a resume that is a page too long in substance. Never claim a fit the returned `page` does not show.

## Stale rewordings

`get-application` lists `staleRewordings` with the current `profileText`. The profile moved since the rewording was written. Reword again from the new text, reword back to the exact profile text to drop the rewording, or leave it and tell the user. Do not silently keep wording the profile no longer supports.

## Bad input errors

Exit 1 with a message that names the field (for example `Unknown field "excludes". The fields are: …`) means nothing was changed: fix the `--input` JSON and retry; run `tailory help <command>` for that command's input schema. Unknown ids: call `get-profile` (ids for entries/bullets) or `list-applications` (application ids) and retry — errors already point there. Not-JSON `--input` or a missing `@file`: fix the input source; `--input -` reads stdin.

## Empty profile

`get-profile` returning no name/entries is not an error to paper over. Ask the user to import a resume in the UI (Tailory → Import; PDF text, DOCX, or JSON Resume) or to approve building the profile with you (`update-profile`). Do not invent work history, dates, or employers.

## Export link expired or refused

Download links last one hour and stop working when Tailory stops (they are signed with a key made at start). Run `export-resume` again.

## Update refuses (`unsupported-install`)

`tailory update` only works on a global npm install. For npx runs, local checkouts, pnpm/bun/yarn globals it prints the exact command instead, e.g. `npm install -g tailory@dev`, and exits 1 with `--json` code `unsupported-install`. Install that way once; `npx tailory@dev` keeps working meanwhile but cannot self-update. Never retry with sudo.

## Update refuses (`no-stable-release` / `downgrade`)

The `stable` channel (npm `latest`) still points at a `0.0.0` / `0.0.0-dev.…` placeholder because no stable release exists yet (`no-stable-release`), or the target is older than the installed version (`downgrade`). Use the default channel (`tailory update` on a dev install tracks `dev`), or pass `--channel dev`. An explicit `--channel` is also how you deliberately downgrade a real release. `tailory update --check` works from any install and reports the refusal as a note without failing. And ask the user before running `tailory update` at all: it stops a running Tailory and replaces the global binary.

## Skill install failed (offline / npx unavailable)

The one-time first-run offer prints a hint and stores nothing, so it may ask again next interactive run; run `tailory skill install` later when online. In a terminal, install shows the Skills CLI's agent picker — the user picks which agents get the skill; non-interactive installs reuse that stored pick. Check `tailory skill status --json` afterwards: `installed: true` with `matchesCli: true` is healthy; `matchesCli: false` means the canonical copy in `~/.agents/skills/tailory` differs from this CLI's bundled skill — reinstall. `tailory skill remove` clears the skill and records the decline — ask the user before running it. The env var `TAILORY_NO_SKILL_PROMPT=1` (also `true`/`yes`) suppresses the offer without recording a choice.
