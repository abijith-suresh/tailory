import type { StartMiddleware } from "@solidjs/vite-plugin";

import { RESTORE_PATH } from "./lib/restore";
import { DOWNLOAD_PATH, handleDownload } from "./server/downloads";
import { handleRestore } from "./server/restore";

/** Resume downloads, by a signed link; see src/server/downloads.ts. */
const downloads: StartMiddleware = (event, next) =>
  new URL(event.request.url).pathname.startsWith(DOWNLOAD_PATH)
    ? handleDownload(event.request)
    : next();

/** The file a person picked in Settings › Data; see src/server/restore.ts. */
const restores: StartMiddleware = (event, next) =>
  new URL(event.request.url).pathname === RESTORE_PATH ? handleRestore(event.request) : next();

export default [downloads, restores];
