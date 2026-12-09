# tailory — agent brief

Tailory keeps one profile of a person's career and makes a tailored resume from it for each job
they apply to. A coding agent does most of the editing. The person reviews each change on the
printed page and keeps or undoes it.

## The Project

The name comes from the tailor. People adjust one resume for each job, the way a tailor cuts a
suit for one person.

How it runs:

- Local mode is the default: `npx tailory@dev` on your own computer. There is no account. It
  listens on loopback only, and data stays in the OS data folder. Agents use the `tailory`
  command line. There is no MCP endpoint.
- Server mode is optional, for self-hosting with Docker. People sign in, data lives in that
  server's database, and agents connect over MCP at `/mcp` with OAuth.
- A hosted version comes later. Until then, never describe one as available.

Core promise: the agent proposes and the person decides. Every agent write is pending until the
person keeps or undoes it, and nothing in an application changes the profile unless the person
asks. Tailory never sends resume content anywhere except the database the person chose. Public
copy must say where data lives in each mode.

Non-goals: sync between installs, collaboration or shared resumes; MCP in local mode; ATS scoring
or hiring guarantees; claims of full validation against the official JSON Resume schema; extra
templates or design controls before that work is tracked and tested; speculative code for
possible future expansion.

Status: dev builds only (`0.0.0-dev.<timestamp>` on npm `dev` and GHCR). No stable release yet.

## Sources of Truth

| Fact                                 | Where                     |
| ------------------------------------ | ------------------------- |
| Product intent                       | § The Project (this file) |
| Runtime behavior                     | code + tests              |
| Commands & deps                      | `package.json`            |
| Tool versions                        | `mise.toml`               |
| Commit rules                         | `commitlint.config.ts`    |
| How to work here                     | `CONTRIBUTING.md`         |
| App behavior, settings, tools, data  | `apps/app/README.md`      |
| Overview for users                   | `README.md`               |
| Resume model, JSON Resume, templates | `packages/core` + tests   |

Code and tests are the authority; this file never overrides executable truth.
