import { describe, expect, it } from "vitest";

import { localRequestRejection } from "./loopback";

describe("localRequestRejection", () => {
  it.each(["127.0.0.1:4413", "localhost:4413", "localhost", "[::1]:4413"])(
    "allows Host %s",
    (host) => expect(localRequestRejection({ host })).toBeNull()
  );

  it.each([undefined, null, "", "evil.example", "evil.example:4413", "192.168.0.2:4413", "a b"])(
    "refuses Host %s",
    (host) => expect(localRequestRejection({ host })).toBe("Host is not a loopback address")
  );

  it.each(["http://localhost:4413", "http://127.0.0.1:5173", "https://[::1]"])(
    "allows Origin %s",
    (origin) => expect(localRequestRejection({ host: "localhost:4413", origin })).toBeNull()
  );

  it.each([
    "http://evil.example",
    "null",
    "file:///tmp/x.html",
    "",
    "http://127.0.0.1.evil.example",
  ])("refuses Origin %s", (origin) =>
    expect(localRequestRejection({ host: "localhost:4413", origin })).toBe(
      "Origin is not a loopback address"
    )
  );
});
