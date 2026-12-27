import type { StartRequestEvent } from "@solidjs/vite-plugin";
import { getRequestEvent, isServer } from "@solidjs/web";

import { Missing } from "../components/Missing";

export default function NotFound() {
  if (isServer) {
    const event = getRequestEvent() as StartRequestEvent | undefined;
    if (event) event.response.status = 404;
  }
  return <Missing title="Page not found" />;
}
