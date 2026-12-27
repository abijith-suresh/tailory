import type { StartMiddleware } from "@solidjs/vite-plugin";

import { RESTORE_PATH } from "./lib/restore";
import { PRESENCE_PATH } from "./protocol";
import { DOWNLOAD_PATH, handleDownload } from "./server/downloads";
import { checkIn } from "./server/presence";
import { handleRestore } from "./server/restore";

const pathOf = (request: Request) => new URL(request.url).pathname;

/** Open pages checking in; see src/lib/live.ts. */
const presence: StartMiddleware = (event, next) =>
  event.request.method === "POST" && pathOf(event.request) === PRESENCE_PATH
    ? Response.json(checkIn())
    : next();

/** Resume downloads, by a signed link; see src/server/downloads.ts. */
const downloads: StartMiddleware = (event, next) =>
  pathOf(event.request).startsWith(DOWNLOAD_PATH) ? handleDownload(event.request) : next();

/** The file a person picked in Settings › Data; see src/server/restore.ts. */
const restores: StartMiddleware = (event, next) =>
  pathOf(event.request) === RESTORE_PATH ? handleRestore(event.request) : next();

export default [presence, downloads, restores];
