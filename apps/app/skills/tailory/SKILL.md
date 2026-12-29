---
name: tailory
description: Use when the user wants a resume tailored for a job posting, to set up or update their career profile, to create or track a job application, to check whether a resume fits its pages, or to export a PDF or JSON Resume. Drives Tailory with the `tailory` command on this computer.
---

# Tailory

The person's career is in one profile. Each application prints its own resume from it, and you
tailor that with the `tailory` command. Your changes wait for review: the person keeps or undoes each
one in their browser.

`tailory help` lists the commands. Before you use one for the first time, run
`tailory help <command>` for its options, fields and an example. If the person's message names a
longer command, such as `npx tailory@<version>`, type that wherever this says `tailory`.

## Tailor a resume for a job

1. `tailory profile get`. You name entries and bullets by the ids in it. If the profile is empty,
   set it up first.
2. `tailory application list --search "<company>" --archived include`. Use the application for this
   role and posting if there is one; ask if it is archived or you aren't sure. Otherwise save the
   posting's text to a file and start one, leaving out any option you have nothing for:

   ```sh
   tailory application create --company "<company>" --role "<role>" --posting-url "<url>" --job-description @posting.txt --page-target 1
   ```

   One page suits most people; use what the person asks for.
3. `tailory application tailor <id>`: the resume starts with the whole profile. Leave out what
   doesn't help with this job, and reword bullets toward the posting. Several changes go in one call.
   If the job asks for much that the profile doesn't show, say so, and ask what is missing from it.
4. Read `page` in the answer. While `fits` is false, leave out or shorten more; `linesOver` says how
   far over it is, with the spacing already tightened as far as it goes. `lastPageFill` is
   how much of the last page is used: under about 0.7, see if something left out is worth putting
   back.
5. Read the wording once with `tailory application get <id> --resume`. To see the page
   itself, export it and look at the PDF.
6. Tell the person what you left out and reworded and whether it fits, and give them the `url` to
   review it. Tailory stops when nobody has used it for 30 minutes; `tailory ui` opens it again.

If `application get` shows a rewording with `profileText`, the profile changed after you wrote it.
Reword from the new text, or send exactly the `profileText` to drop the rewording.

## Ask the person first

- Before you change the profile with `tailory profile update`. Tailoring never changes it. A change
  reaches the resume of every application still in drafting.
- Before you replace the whole profile. Do that only to set up an empty one, or when they ask.
- Before you record anything they didn't tell you with `tailory application update`. Once the status
  leaves drafting, the resume stays as it was sent and can't be tailored. Moving it back
  to drafting lets go of the sent resume, so do that only when they ask.
- Before you give them an exported file to send while changes wait for review (`pendingChanges` in
  `application get`): the file includes them. One to check the page yourself is fine.
- Before you add `--force` to an export, which replaces a file.
- Before you install anything.

Say only what the profile supports: never invent jobs, dates, skills or numbers. Don't touch the
files in Tailory's data folder. Tailory never sends resume content off the computer; what you read
goes to your model provider, so don't paste it anywhere else.

## Pass input

Simple values are options. Lists and changes go in `--input`, as JSON. `--input`,
`--job-description` and `--notes` also take `@file`, or `-` for piped text, so nothing needs
escaping:

```sh
tailory application update <id> --notes - <<'EOF'
Spoke to Sam. They're hiring two people.
EOF
```

Where the shell has no `<<`, as in PowerShell, write the text to a file and pass `'@file'`, quoted.

## Set up the profile

The person can import a file in the app, which `tailory ui` opens. If they give you their resume
instead, as text or as a file, read it yourself and send all of it as one JSON Resume, in their own
words:

```sh
tailory profile update --input - <<'EOF'
{ "replace": { "basics": { "name": "Ada Lane" }, "work": [{ "name": "Lumen", "highlights": ["Built the checkout."] }] } }
EOF
```

It waits for review like any change. Tell them how many entries and bullets it holds, what
`ignoredFields` lists and what you couldn't read, and give them the `url`. Sections print under
Tailory's own headings.

## Export and track

`tailory application export <id>` writes the PDF in the current folder and answers with its path.
`tailory application update <id>` records the status, the outcome, an offer, notes and the one next
step, which the person sees first on the board:

```sh
tailory application update <id> --next-step "Interview with Sam" --next-step-at 2027-01-06
```

A next step can go without a day. `--next-step ""` clears it once it is done, and closing the
application clears it too.

## When something fails

Every command but `help`, `guide` and `--version` prints one JSON object. When `ok` is false, do what
`error.action` says. Nothing was changed, unless the action asks you to check: then look before you
send it again.

If there is no `tailory` command, it needs Node.js 24.19 or later and these two commands, which also
update it:

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
```

Tailory starts by itself with the first command. If a sandbox blocks it, ask the person to let
commands listen and connect on `127.0.0.1`. Nothing leaves the computer that way.
