import { randomUUID } from "node:crypto";

import { localCommand } from "../shared/local-command";
import { build, version } from "../shared/runtime";
import { getDb } from "./state";

/** What the server answers when an open page checks in. */
export type CheckIn = {
  /** The build the server runs, which an update replaces under an open page. */
  build: string;
  /** Changes with every write, whoever makes it, and with every start of the server. */
  data: string;
  /** What starts Tailory again once it has stopped. */
  start: string;
};

const started = randomUUID();

export const checkIn = (): CheckIn => {
  const { writes } = getDb().prepare("SELECT total_changes() AS writes").get() as {
    writes: number;
  };
  return {
    build,
    data: `${started}/${writes}`,
    start: `${localCommand(process.env, version)} ui`,
  };
};
