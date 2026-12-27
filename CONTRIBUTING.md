# Contributing

These rules apply to people and coding agents alike. Read [AGENTS.md](AGENTS.md) first for what
the product is and what is out of scope.

## Setup

`mise.toml` pins Node and npm. The repository is an npm workspace.

```sh
mise install
npm ci
npm run dev:app    # the app, apps/app
npm run dev        # the website, apps/site
```

Run commands from the repository root. [The app guide](apps/app/guide.md) covers running the
built app and how it works.

## Checks

| Command                                         | What it does                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `npm run verify`                                | Type check, lint, format check, unit tests with coverage, build  |
| `npm run test:e2e:build`                        | Build, then run the Playwright tests for the app and the website |
| `npm run pack:check`                            | Pack the app once, then run the three package tests below on it  |
| `npm run test:platform`                         | What CI checks on Windows and macOS: `pack:check`                |
| `npm run test:smoke --workspace tailory`        | Pack the app, install it in an empty folder, and drive it        |
| `npm run test:smoke:launch --workspace tailory` | Pack the app and check its background server                     |
| `npm run test:smoke:global --workspace tailory` | Pack, `install -g` into a temp prefix, install again over it     |
| `npm run format`                                | Fix formatting with Biome                                        |
| `npm run lint:fix`                              | Fix lint findings with Biome                                     |

Root builds, tests, coverage, browser runs, package checks and verification take turns across local
checkouts. CI and direct workspace commands run independently. Set `TAILORY_NO_TEST_LOCK=1` to
opt out for one command when the machine has room.

Install the Playwright browsers once per machine with `npx playwright install`.

Git hooks run on your machine. `pre-commit` runs Biome on staged files, `commit-msg` runs
commitlint, and `pre-push` runs `npm run verify`.

CI splits the browser tests over four jobs and connects to browsers in Playwright's container, so a
test saves a download with `saveAs()`; `path()` doesn't work there. It also runs `pack:check` on the
oldest Node the package supports, the `engines.node` in `apps/app/package.json`.

Add a focused test beside the module you change, and a regression test when you change import,
parsing, tailoring, page fit, review or export. Leave the full suite to CI.

## Making a change

1. Branch from the latest `main`, with a type prefix such as `fix/docx-heading-import`. Do not
   commit to `main`.
2. Keep the change small and focused.
3. Use Conventional Commits for commits and the pull request title, such as
   `fix: keep dates when importing a docx`. `commitlint.config.ts` sets the rules: the usual types
   and a header of at most 72 characters. Pull requests are squash merged, so the title becomes
   the commit.
4. If you changed what a package ships, add a Changeset (see below).
5. Run `npm run verify`, and `npm run pack:check` if you changed the command line, start-up or
   packaging. Then open one pull request.

## Releases and Changesets

There are no stable releases. Every push to `main` with a pending changeset for `tailory`
publishes a dev build, `<pending>-dev.<UTC YYYYMMDD>.<run number>` (for example
`1.0.0-dev.20261223.51`), to npm as `tailory` under the `dev` tag, where `<pending>` is the version
Changesets will release next and the date is the commit's. With no pending changeset, nothing is
published. Until the first stable release, `latest` follows it.

Only `.github/workflows/dev-build.yml` publishes, through the shared workflow in
`abijith-suresh/workflows`. npm trusts that file name, so don't rename it. It publishes only while
the repository variable `NPM_PUBLISH_DEV` is `true`, and otherwise only checks the build.
`npm publish` from a checkout fails on purpose. A failed dev build on `main` opens or updates the
"Dev build is failing on main" issue, assigned to the repository owner, and the next run that
publishes successfully closes it. A run that publishes nothing neither opens nor closes it.

Changesets versions `tailory` (`apps/app`), `@tailory/site` (`apps/site`) and `@tailory/core`
(`packages/core`). When a pull request changes what a package ships, run `npx changeset`, pick the
packages, keep the bump at patch, and write one line for the changelog. Bumps stay patch until the
first stable release. CI's `changeset` job fails without one. Only shipped files count:
`changedFilePatterns` in `.changeset/config.json` leaves out tests, test config, READMEs and
changelogs. If a change ships nothing, add `npx changeset --empty`. Dependabot pull requests need
none. Do not edit versions by hand.

## Rules that break the product

- Tailory has no sign-in. It listens on loopback only and refuses a `Host` or `Origin` that isn't
  loopback. Keep it that way.
- Agents use the command line (`apps/app/src/client`). Do not add an MCP endpoint or any other way in
  from outside the computer.
- Only the server opens the data, and one server at a time (`apps/app/src/server/db.ts`). A command
  asks the server, starting it if needed.
- The server loads everything it needs when it starts, because an update can replace its files while it
  runs. Don't read the package's files or import a new one later.
- Agent writes are pending until the person keeps or undoes them. The web app and the agent's
  commands both write through the data layer in `apps/app/src/server/data`, which logs every
  change in the same transaction.
- Keep `packages/core` free of I/O: no filesystem, network, DOM or storage access, and no Solid or
  Astro imports. Its type check runs without DOM or Node types to hold that line.
- Preview and PDF export share the render models in `packages/core/src/templates/`. A template
  change affects both.
- `apps/app` uses Solid 2. `apps/site` is static Astro and uses Solid only to draw the sample
  resume at build time. Do not add React or Vue.
- To change the schema, add a step to `SCHEMA_STEPS` in `apps/app/src/server/db.ts`. Never edit a
  step that has shipped.
- Writes to the database are synchronous. Never render or await anything inside a transaction.

## Code style

- Follow the patterns already in the file you are editing. Prefer small, explicit modules over
  generic abstractions.
- Biome handles formatting and lint. `.editorconfig` sets the rest.
- Comment only where the code doesn't explain itself.

## Writing copy

The [project](README.md) and [npm](apps/app/README.md) READMEs are for people trying Tailory:
one example, how to hand it to an agent, and where data lives. Keep the two in step. The commands,
their options and one example each live in `apps/app/src/shared/commands.ts`: parsing, help and the
server's checks come from it, and a test runs the examples and checks the commands these docs name.
The steps for agents are the shipped skill (`apps/app/skills/tailory/SKILL.md`), which
`tailory guide` prints. Don't copy either into a doc.
Test command behavior and schemas. Keep the wording and order of guidance out of tests.

- Use sentence case, short sentences and "you".
- Describe only what the product does today. Never advertise a feature that isn't built.
- Say "import" or "open" for reading a file. Don't call it "upload".
- Use one term per feature.
