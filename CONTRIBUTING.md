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

| Command                  | What it does                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `npm run verify`         | Type check, lint, format check, unit tests with coverage, build |
| `npm run test:e2e:build` | Build, then the Playwright tests for the app and the website    |
| `npm run pack:check`     | Pack the app, then install and drive it (`test:platform` in CI) |
| `npm run format`         | Fix formatting with Biome                                       |
| `npm run lint:fix`       | Fix lint findings with Biome                                    |

Install the Playwright browsers once per machine with `npx playwright install`. Builds, tests and
package checks run from the root take turns across local checkouts; set `TAILORY_NO_TEST_LOCK=1`
to skip the wait for one command.

Git hooks run Biome on staged files before a commit, commitlint on its message, and `npm run verify`
before a push.

CI splits the browser tests over four jobs and connects to browsers in Playwright's container, so a
test saves a download with `saveAs()`; `path()` doesn't work there. It also runs `pack:check` on the
oldest Node the package supports, `engines.node` in `apps/app/package.json`.

The app's browser tests that import `e2e/test.ts` share one Tailory, so each file sets up the
profile it needs; those that import `e2e/tailory.ts` get one of their own.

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

There are no stable releases. Every push to `main` with a pending changeset for `tailory` publishes a
dev build to npm under the `dev` tag, versioned `<next version>-dev.<UTC YYYYMMDD>.<run number>`,
such as `1.0.0-dev.20261223.51`. The next version is the one Changesets will release, and the date is
the commit's. Until the first stable release, `latest` follows `dev`.

Only `.github/workflows/dev-build.yml` publishes, through the shared workflow in
`abijith-suresh/workflows`, and only while the repository variable `NPM_PUBLISH_DEV` is `true`. npm
trusts that file name, so don't rename it. `npm publish` from a checkout fails on purpose. A failed
dev build opens the "Dev build is failing on main" issue, and the next published one closes it.

When a pull request changes what a package ships, run `npx changeset`, pick the packages (`tailory`,
`@tailory/core`, `@tailory/site`), keep the bump at patch until the first stable release, and write
the changelog line. A change under `packages/core` names `tailory` too. The pending entries read as
the notes of the first release: say what Tailory does, not what was fixed between dev builds, and
edit the entry your change makes untrue. CI's `changeset` job fails without one; which files count
is set by `changedFilePatterns` in `.changeset/config.json`. If a change ships nothing, add
`npx changeset --empty`. Dependabot pull requests need none. Don't edit versions by hand.

## Rules that break the product

[The guide](apps/app/guide.md) explains each part.

- Tailory has no sign-in. It listens on loopback only and refuses a `Host` or `Origin` that isn't
  loopback. Keep it that way.
- Agents use the command line. Don't add an MCP endpoint or any other way in from outside the
  computer.
- Only the server opens the data. It loads everything it needs when it starts, because an update can
  replace its files while it runs: don't read the package's files or import a new one later.
- Agent writes wait until the person keeps or undoes them. The web app and the commands both write
  through `apps/app/src/server/data`, which logs every change in the same transaction.
- Database writes are synchronous. Never render or await inside a transaction.
- To change the schema, add a step to `SCHEMA_STEPS` in `apps/app/src/server/db.ts`. Never edit a
  step that has shipped.
- Keep `packages/core` free of I/O: no filesystem, network, DOM or storage, and no Solid or Astro
  imports. Its type check runs without DOM or Node types to hold that line.
- Preview and PDF export share the render models in `packages/core/src/templates/`. A template
  change affects both.
- `apps/app` uses Solid 2. `apps/site` is static Astro and uses Solid only to draw the sample resume
  at build time. Don't add React or Vue.

## Code style

- Follow the patterns in the file you are editing. Prefer small, explicit modules over generic
  abstractions.
- Biome handles formatting and lint. `.editorconfig` sets the rest.
- Comment only where the code doesn't explain itself.

## Writing copy

The [UI standard and terms](AGENTS.md#ui-standard) cover the app, the site, the docs, the skill,
help and errors. The [project](README.md) and [npm](apps/app/README.md) READMEs are for people trying
Tailory. The commands live in `apps/app/src/shared/commands.ts`: parsing, help and the server's
checks come from it, and a test runs the examples and checks the commands the docs name. The steps
for agents are the shipped skill (`apps/app/skills/tailory/SKILL.md`), which `tailory guide` prints.
Don't copy either into a doc.

- Use sentence case, short sentences and "you". No filler, no selling words, no em dashes.
- Describe only what Tailory does today. Make no promises about hiring or ATS scores.
- Say "import" or "open" for reading a file, not "upload".
