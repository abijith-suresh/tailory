import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { defineConfig, type Plugin } from "vite";

import { dataIn } from "./src/testing/data-home";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

// The same in every file of one build. Vite loads this config again for each part of the build, in
// this one process.
process.env.TAILORY_BUILD_ID ??= randomUUID();

// Everything the server uses is loaded when it starts: an update can replace the files under a running
// server. render.ts is in the chunk of the pdfmake it runs on first use, so that import reads no file.
// pdf.js stays out, as only the browser uses it.
const isVendor = (id: string) =>
  /node_modules|src\/server\/render/.test(id) && !/pdfjs-dist/.test(id);

// Adds the server's own entry (`dist/server/main.js`) to the server build, next to the plugin's
// `server.js` and `node.js`, so they share one copy of the config, database and pdfmake modules.
// The plugin names every server entry `server.js`, so this runs after it and splits the names.
const serverEntry = (): Plugin => ({
  name: "tailory:server-entry",
  enforce: "post",
  configEnvironment(name, config) {
    if (name !== "ssr" || !config.build?.rollupOptions) return;
    // The server reads public files from dist/client.
    config.build.copyPublicDir = false;
    const options = config.build.rollupOptions;
    options.input = {
      ...(options.input as Record<string, string>),
      main: "./src/server/main.ts",
    };
    options.output = {
      ...options.output,
      entryFileNames: (chunk) => (chunk.name === "main" ? "main.js" : "server.js"),
      codeSplitting: { groups: [{ name: "vendor", test: isVendor }] },
    };
  },
});

export default defineConfig(({ command }) => {
  // `npm run dev` keeps its data in apps/app/.data, or in TAILORY_DEV_HOME, and never in the
  // person's own data folder, whatever XDG_DATA_HOME says.
  if (command === "serve") {
    const own = fileURLToPath(new URL("./.data", import.meta.url));
    Object.assign(process.env, dataIn(resolve(process.env.TAILORY_DEV_HOME ?? own)));
  }
  return {
    define: {
      __TAILORY_VERSION__: JSON.stringify(pkg.version),
      __TAILORY_BUILD__: JSON.stringify(`${pkg.version}-${process.env.TAILORY_BUILD_ID}`),
    },
    plugins: [
      solid({
        ssr: true,
        serverFunctions: true,
        start: {
          // Tailory serves the browser's files itself, from memory; see src/server/http.ts.
          nodeServer: { precompress: false },
          middleware: "./src/middleware.ts",
        },
      }),
      serverEntry(),
    ],
    // Bundle every server dependency, so the published package has none.
    // pdfmake is among them (src/server/render.ts loads its minified browser build, which carries
    // pdfkit and the Roboto files); the Node build would install 16 more packages, 24 MB.
    ssr: { noExternal: true },
    environments: {
      // The `tailory` command: one file, so nothing the server needs can slow every command down.
      cli: {
        consumer: "server",
        build: {
          outDir: "dist",
          emptyOutDir: false,
          copyPublicDir: false,
          minify: true,
          rollupOptions: { input: "./src/client/cli.ts", output: { entryFileNames: "cli.js" } },
        },
      },
    },
    server: { host: "127.0.0.1", port: 4413, strictPort: true },
  };
});
