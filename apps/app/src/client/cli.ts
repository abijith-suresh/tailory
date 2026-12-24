#!/usr/bin/env node
import { UsageProblem } from "../shared/runtime";
import { main } from "./commands";

// A reader such as head can close the pipe early.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error: NodeJS.ErrnoException) =>
    process.exit(error.code === "EPIPE" ? 0 : 1)
  );
}

const print = (stream: NodeJS.WriteStream) => (text: string) =>
  void stream.write(text.endsWith("\n") ? text : `${text}\n`);

try {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    out: print(process.stdout),
    err: print(process.stderr),
  });
} catch (error) {
  print(process.stderr)((error as Error).message);
  process.exitCode = error instanceof UsageProblem ? 2 : 1;
}
