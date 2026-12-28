import { HydrationScript } from "@solidjs/web";
import type { ParentProps } from "solid-js";

import { SCROLLBAR_SCRIPT } from "./lib/scrollbar";
import { THEME_SCRIPT } from "./lib/theme";

export default function Document(props: ParentProps) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="color-scheme" content="light dark" />
        {/* Sets a pinned theme before the first paint. */}
        <script innerHTML={THEME_SCRIPT} />
        {/* And how wide a scrollbar is, so the page keeps its room from the start. */}
        <script innerHTML={SCROLLBAR_SCRIPT} />
        {/* The text's font comes with the page, so words don't change shape once they show. */}
        <link
          rel="preload"
          href="/fonts/HankenGrotesk-latin.woff2"
          as="font"
          type="font/woff2"
          crossorigin="anonymous"
        />
        <HydrationScript />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
