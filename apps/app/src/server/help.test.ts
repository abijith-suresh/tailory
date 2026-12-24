import { expect, it } from "vitest";

import { OPERATIONS } from "../protocol";
import { help } from "./help";
import { commandName } from "./tools";

it("lists every command, and prints each one's input", () => {
  for (const operation of OPERATIONS) {
    expect(help()).toContain(`  ${commandName(operation)} `);
    expect(help(operation)).toContain('"additionalProperties": false');
  }
});
