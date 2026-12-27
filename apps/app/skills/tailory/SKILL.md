---

name: tailory
description: Use when the user wants a resume tailored for a job posting, to set up or update their career profile, to create or track a job application, to check whether a resume fits its pages, or to export a PDF or JSON Resume. Drives Tailory with the `tailory` command on this computer.
---

# Tailory

Tailory keeps the person's career in one profile and makes a separate resume from it for each job
they apply to. You do the tailoring with the `tailory` command. They see each change you make on
the printed page in their browser, and keep or undo it.

`tailory help` lists the commands. `tailory help <command>`, such as
`tailory help application tailor`, says what one takes, with an example. Read it before you use a
command for the first time.

## Rules

- Say only what the profile supports. Never invent jobs, dates, skills or numbers.
- Tailoring never changes the profile. Change the profile only when the person asks, and replace the
  whole of it only for a first import they agreed to.
- Your changes, to the profile too, wait until the person keeps or undoes them. Don't call them
  final. Always give them the `url` a command answers with.
- Use only the commands. Never edit the files in Tailory's data folder.
- Tailory sends nothing off this computer. What you read may go to your own provider, so don't paste
  it anywhere else.

## Input and answers

Every command prints one JSON object. When `ok` is true, `data` has the answer, without the fields
that are empty. When it is false, the command exits with 1: `error.message` says what happened and
`error.action` what to do next. Nothing was changed, unless the action asks you to check.

Simple values are options. Lists and edits go in `--input`, as JSON. `--input`, `--job-description`
and `--notes` also take `@file`, or `-` for piped text, so nothing needs escaping:

```sh
tailory application update <id> --notes - <<'EOF'
Spoke to Sam. They're hiring two people.

Next call on Friday.
EOF
```

Where the shell has no `<<`, such as in PowerShell, write the text to a file and use `@file`.

## Tailor a resume for a job

1. Run `tailory profile get`. The ids in it are how you name entries and bullets. If the profile is
   empty, stop: ask the person to import a resume in the app, which `tailory ui` opens, or to give
   you one to set up the profile from.
2. Run `tailory application list --search "<company>" --archived include`. If one matches the role
   and the posting, use it. If it is archived, or you aren't sure, ask. If none does, save the
   posting's text to a file and start one:

   ```sh
   tailory application create --company "<company>" --role "<role>" --posting-url "<url>" --job-description @posting.txt --page-target 1
   ```

   One page suits most people. Use what the person asks for.
3. The new resume prints the whole profile. Leave out what doesn't help with this job, and reword
   bullets toward the posting, with `tailory application tailor <id>`. Several edits can go in one
   call.
4. Read `page` in the answer. If `fits` is false, `linesOver` says how far over it is: leave out or
   shorten more, and look again. Spacing is already tightened as far as it goes. If
   `lastPageFill` is low, something left out may fit again.
5. Read the result once with `tailory application get <id> --resume`, as the employer will.
6. Tell the person what you left out and reworded and whether it fits, and give them the `url`.

If a rewording in `application get` has `profileText`, the profile changed after it was written.
Reword it from the new text, or send exactly the `profileText` to go back to the profile's own.

## Set up the profile

Importing a file in the app is the simplest, and the person sees the result at once. If they give you
the text of a resume instead, run `tailory profile update` with the whole of it as one JSON Resume in
`replace`. Then tell them how many entries and bullets it holds and give them the `url` to check it.

## Keep track

Only when the person says so: `tailory application update <id>` with `--status applied`,
`--status interviewing`, `--offer` while an offer waits for their answer, or `--status closed` with
an `--outcome`. `--archived` hides an application from the board.

`tailory application export <id>` writes the PDF and answers with its path. It never replaces a file
unless you add `--force`. An export includes changes the person hasn't reviewed. Ask them to review
first, or say so.

## If `tailory` isn't there

It needs Node.js 24.19 or later. Ask the person before you install anything. These two commands
install it and this guide, and update them later:

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
```

Tailory starts by itself with the first command. If a sandbox blocks it, ask the person to let
commands listen and connect on `127.0.0.1`. Nothing leaves the computer that way.
