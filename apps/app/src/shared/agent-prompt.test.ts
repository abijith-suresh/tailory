import { describe, expect, it } from "vitest";

import { agentPrompt, localCommand } from "./agent-prompt";

describe("localCommand", () => {
  it("pins the running version when npx started Tailory", () => {
    expect(localCommand({ npm_command: "exec" }, "0.0.0-dev.1")).toBe("npx tailory@0.0.0-dev.1");
    expect(agentPrompt(localCommand({ npm_command: "exec" }, "0.0.0-dev.1"))).toContain(
      "`npx tailory@0.0.0-dev.1 guide`"
    );
  });

  it("is plain tailory for an installed copy or a dev build", () => {
    expect(localCommand({}, "1.2.3")).toBe("tailory");
    expect(localCommand({ npm_command: "exec" }, "0.0.0")).toBe("tailory");
  });
});
