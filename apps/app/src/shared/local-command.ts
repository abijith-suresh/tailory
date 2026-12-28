type Env = Record<string, string | undefined>;

/**
 * How to run `tailory` the way the person started it: `npx tailory@<version>` when npx started
 * it, so that what runs next is the same version, and `tailory` for an installed copy.
 */
export const localCommand = (env: Env, version: string) =>
  env.npm_command === "exec" && version !== "0.0.0" ? `npx tailory@${version}` : "tailory";
