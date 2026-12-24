import type { StartMiddleware } from "@solidjs/vite-plugin";

import { DOWNLOAD_PATH, handleDownload } from "./server/downloads";

/** Resume downloads, by a signed link; see src/server/downloads.ts. */
const downloads: StartMiddleware = (event, next) =>
  new URL(event.request.url).pathname.startsWith(DOWNLOAD_PATH)
    ? handleDownload(event.request)
    : next();

export default [downloads];
