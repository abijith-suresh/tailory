import { type Config, resolveConfig } from "../shared/runtime";
import type { DataContext } from "./data/context";
import { type Db, openDatabase } from "./db";

// The running server's config and database. src/server/main.ts sets them before it takes
// requests. Under `vite dev` nothing sets them, so they come from the environment on first use.
// State lives on globalThis so dev reloads of this module don't open the database twice.

type State = { config?: Config; db?: Db };

const key = Symbol.for("tailory.state");
const state = (): State => ((globalThis as { [key]?: State })[key] ??= {});

export const setState = (config: Config, db: Db) => {
  Object.assign(state(), { config, db });
};

/** Forgets the running server's state. For tests. */
export const resetState = () => {
  (globalThis as { [key]?: State })[key] = {};
};

export const getConfig = (): Config => (state().config ??= resolveConfig(process.env));

/** The database, for server functions and the agent's commands. */
export const getDb = (): Db => (state().db ??= openDatabase(getConfig().dataDir));

/** The data context for the person using the web app: every write is logged as theirs. */
export const asUser = (): DataContext => ({ db: getDb(), actor: { kind: "user" } });
