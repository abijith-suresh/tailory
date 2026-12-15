import type { StartMiddleware } from "@solidjs/vite-plugin";

import { PRESENCE_PATH } from "./lib/presence";
import { AGENT_PATH, handleAgentCommand } from "./server/agent-cli";
import { DOWNLOAD_PATH, handleDownload } from "./server/downloads";
import { localRejectionResponse, localRequestRejection } from "./server/loopback";

// The plugin calls each middleware as (event, next); `next()` takes no arguments.

const pathOf = (request: Request) => new URL(request.url).pathname;

/** Answers loopback requests only. Static files get the same check in src/main.ts. */
const loopbackOnly: StartMiddleware = (event, next) => {
  const { headers } = event.request;
  const reason = localRequestRejection({
    host: headers.get("host"),
    origin: headers.get("origin"),
  });
  return reason ? localRejectionResponse(reason) : next();
};

/** `tailory <command>` on this computer; see src/server/agent-cli.ts. */
const agentCommands: StartMiddleware = (event, next) =>
  pathOf(event.request).startsWith(AGENT_PATH) ? handleAgentCommand(event.request) : next();

/** Resume downloads, by a signed link; see src/server/downloads.ts. */
const downloads: StartMiddleware = (event, next) =>
  pathOf(event.request).startsWith(DOWNLOAD_PATH) ? handleDownload(event.request) : next();

/** An open tab checking in; see src/lib/presence.ts. */
const presence: StartMiddleware = (event, next) =>
  pathOf(event.request) === PRESENCE_PATH ? new Response(null, { status: 204 }) : next();

export default [loopbackOnly, presence, agentCommands, downloads];
