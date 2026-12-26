---
"tailory": patch
"@tailory/core": patch
"@tailory/site": patch
---

Commands read noun then verb, and each answers with one JSON object. `tailory` lists them all, `tailory help <command>` explains one with an example, and `tailory guide` says how to tailor a resume with them.

- Simple values are options. `--job-description`, `--notes` and `--input` also take `@file`, or `-` for piped text, so apostrophes and line breaks need no escaping. Files saved with a byte order mark work.
- An empty file or pipe is refused instead of clearing the notes or the posting. `--notes ""` clears them.
- A write says what it changed, and nothing else. `application create` says what it saved. `application get` leaves out the resume as it prints unless you add `--resume`.
- Every error has a `reason` that stays the same, a `message` and an `action`, which names the command to run next.
- Text piped into a command that doesn't read it is refused instead of ignored. Text that comes while the command is already running gives a `warning`.
- `tailory ui` opens Tailory in the browser, from WSL too. `tailory server status` says whether it runs.
- `application export` and `profile export` write the file and print its path. They never replace a file without `--force`, and a failed export leaves the old one whole.

Breaking: every command has a new name, and the old ones are gone.

| Before | Now |
| --- | --- |
| `tailory` | `tailory server run` |
| `tailory ui` | `tailory ui --print` |
| `tailory ui --open` | `tailory ui` |
| `tailory stop` | `tailory server stop` |
| `tailory help` | `tailory guide` for how to work, `tailory help` for the commands |
| `get-profile` | `profile get` |
| `update-profile` | `profile update` |
| `list-applications` | `application list` |
| `create-application` | `application create` |
| `get-application` | `application get <id>` |
| `tailor-application` | `application tailor <id>` |
| `update-application` | `application update <id>` |
| `export-resume` | `application export <id>` or `profile export` |

Also breaking:

- `--input` holds only lists and edits. Give an id as an argument and simple values as options, such as `--page-target 1`. `query` is now `--search`.
- Names with underscores, such as `get_profile`, and the short options `-p` and `-i` are gone.
- Answers have no line of text before the JSON, and errors are on standard output. Every failure exits with 1, wrong usage included.
- `changed` holds what changed instead of `true` or `false`, and is empty when nothing did. Fields without a value are left out.
- `staleRewordings` is gone from `application get`: a rewording has `profileText` when the profile's text changed after it.
- A posting's address must start with `http://` or `https://`.
