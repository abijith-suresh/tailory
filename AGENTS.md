# tailory — agent brief

Tailory keeps one profile of a person's career and makes a tailored resume from it for each job
they apply to. A coding agent does most of the editing. The person reviews each change on the
printed page and keeps or undoes it.

## The Project

The name comes from the tailor. People adjust one resume for each job, the way a tailor cuts a
suit for one person.

How it runs: `npx tailory@dev ui` (in the background) or `npx tailory@dev server run` (in a terminal) on the
person's own computer. There is no account and no hosted version. It listens on loopback only,
keeps its data in the OS data folder, and one process owns that folder at a time. Agents on the same computer use the `tailory` command line.

Core promise: the agent proposes and the person decides. Every agent write is pending until the
person keeps or undoes it, and nothing in an application changes the profile unless the person
asks. Tailory never sends resume content off the computer. Public copy must say where data lives.

Non-goals: accounts, remote access or MCP, sync between installs, collaboration or shared resumes;
ATS scoring or hiring guarantees; claims of full validation against the official JSON Resume
schema; extra templates or design controls before that work is tracked and tested; speculative
code for possible future expansion.

Status: dev builds only (`<next version>-dev.<date>.<run number>` on npm `dev`). No stable release yet.

## Sources of Truth

| Fact                                 | Where                                           |
| ------------------------------------ | ----------------------------------------------- |
| Product intent                       | § The Project (this file)                       |
| Runtime behavior                     | code + tests                                    |
| Commands & deps                      | `package.json`                                  |
| Tool versions                        | `mise.toml`                                     |
| Commit rules                         | `commitlint.config.ts`                          |
| How to work here                     | `CONTRIBUTING.md`                               |
| App behavior, data, development      | `apps/app/guide.md`                             |
| Commands, their options and help     | `apps/app/src/shared/commands.ts`               |
| Overview for users                   | `README.md`                                     |
| Resume model, JSON Resume, templates | `packages/core` + tests                         |

Code and tests are the authority; this file never overrides executable truth.
