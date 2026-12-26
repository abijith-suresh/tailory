// What the person gives their agent so it can use Tailory: one message naming the command line.

type Env = Record<string, string | undefined>;

/**
 * How to run `tailory` the way the person started it: `npx tailory@<version>` when npx started
 * it, so the agent runs the same version, and `tailory` for an installed copy.
 */
export const localCommand = (env: Env, version: string) =>
  env.npm_command === "exec" && version !== "0.0.0" ? `npx tailory@${version}` : "tailory";

/** The message the person pastes into their agent. */
export const agentPrompt = (command: string) =>
  `Use Tailory for my resume and job applications. It runs on this computer: run \`${command} guide\` first and follow it.`;
