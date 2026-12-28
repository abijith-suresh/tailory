import { describe, expect, it } from "vitest";

import { PROFILE, REWORDS } from "../../e2e/agent";
import { type FactKind, knownFrom, newFacts } from "./facts";

const profile = PROFILE as unknown as Parameters<typeof knownFrom>[0];
const told = (kind: FactKind, value: unknown) => newFacts(kind, value, knownFrom(profile));

describe("facts the profile didn't have", () => {
  it.each([
    // The sample agent's own rewording: the share of checkouts is made up.
    [REWORDS.bundle, ["6%"]],
    ["Managed 15 engineers and a $2M budget.", ["15 engineers", "$2M"]],
    ["Moved the platform to Kubernetes and Google Cloud.", ["Kubernetes", "Google Cloud"]],
    ["AWS and GraphQL across three apps.", ["AWS", "GraphQL"]],
    ["Built pages 10x faster since 2009.", ["10x", "2009"]],
    ["Cut costs by thirty percent.", ["thirty percent"]],
  ])("tells the ones in “%s”", (text, facts) => {
    expect(told("prose", text)).toEqual(facts);
  });

  it.each([
    REWORDS.lead,
    REWORDS.booking,
    // Written another way.
    "Lead the 6-person team; grew the library to 2.4k stars.",
    "Rendered 50.000+ points, and cut the bundle by 38 percent.",
    "Mentors engineers in TypeScript, React and design-system work at Cartwheel.",
    "Owned Cartwheel’s design systems. Improved the API and the UI in March.",
    "Second release in one day, 24/7 support, 1st in class, two teams.",
    "Worked on it since 2022.",
  ])("says nothing of “%s”", (text) => {
    expect(told("prose", text)).toEqual([]);
  });

  it("compares an employer, a skill and a date with everything the profile holds", () => {
    expect(told("name", "Globex Inc.")).toEqual(["Globex Inc."]);
    expect(told("name", "Cartwheel Ltd")).toEqual([]);
    expect(told("list", ["React.js", "Design system", "Rust", "C++"])).toEqual(["Rust", "C++"]);
    expect(told("date", "2023-04")).toEqual(["Apr 2023"]);
    expect(told("date", "2022")).toEqual([]);
    expect(told("date", "")).toEqual([]);
  });

  it("doesn't take a German noun or a title's capitals for a name", () => {
    const known = knownFrom({
      basics: { name: "Ada", summary: "" },
      work: [
        {
          id: "a",
          name: "Bahn",
          position: "Leitung",
          highlights: [
            "Leitete die Entwicklung der neuen Plattform für Kunden in ganz Europa.",
            "Senkte die Kosten im Betrieb und verkürzte die Wartezeit der Fahrgäste.",
          ].map((text, at) => ({ id: `${at}`, text })),
        },
      ],
    });
    expect(
      newFacts(
        "prose",
        "Führte ein Team in der Abteilung für Technik mit 9 Personen und SAP.",
        known
      )
    ).toEqual(["9", "SAP"]);
  });
});
