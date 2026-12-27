This directory holds pending Changesets: one Markdown file per change, naming the packages it
bumps. Add one with `npx changeset`. Nothing consumes them until the first stable release, whose
changelog they become; until then `main` ships dev builds. CONTRIBUTING.md says how to write one.

CI's `changeset` job uses the shared check from `abijith-suresh/workflows`. Which files count is
set by `changedFilePatterns` in `config.json`, read from the base branch.
