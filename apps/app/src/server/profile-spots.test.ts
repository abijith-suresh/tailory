import { EMPTY_RESUME, normalizeResume, type ResumeSchema } from "@tailory/core";
import { beforeEach, describe, expect, it } from "vitest";
import { SECTIONS } from "../components/profile/sections";
import { mapPrint } from "../components/resume/print-map";
import { OFF_PAGE, stepsOf } from "../lib/review-steps";
import { readRuns } from "../testing/pdf-runs";
import { type DataContext, getProfile, updateProfile } from "./data";
import { loadProfile } from "./profile-page";
import { printProfilePreview } from "./render";
import { freshDatabase } from "./testing/database";

type Loose = Record<string, unknown> & { id: string };
type Sections = Record<string, Loose[]>;
const sections = (resume: ResumeSchema) => resume as unknown as Sections;

const MONTHS: Record<string, string> = { startDate: "03", endDate: "09" };
/** A value for a field that no other field has. `year` tells two of them apart. */
const sample = (section: string, { key, kind }: { key: string; kind?: string }, year: number) => {
  const name = `${section} ${key} ${year}`;
  if (kind === "list") return [`${name} a`, `${name} b`];
  if (kind === "month" || kind === "end") return `${year}-${MONTHS[key] ?? "06"}`;
  return kind === "link" ? `https://example.com/${section}/${year}` : name;
};

const entry = (spec: (typeof SECTIONS)[number], id: string, year: number): Loose => ({
  id: `${spec.key}-${id}`,
  ...Object.fromEntries(spec.fields.map((field) => [field.key, sample(spec.key, field, year)])),
  ...(spec.lines && {
    highlights: ["x", "y", "z"].map((line) => ({
      id: `${spec.key}-${id}-${line}`,
      text: `${spec.key} ${id} bullet ${line}`,
    })),
  }),
});

const LINKS = ["github.com/ada", "ada.example"].map((url, at) => ({
  id: `link-${at}`,
  network: "",
  username: "",
  url: `https://${url}`,
}));

/** A profile with something in every field there is, two entries in every section. */
const full = (): ResumeSchema =>
  normalizeResume({
    ...structuredClone(EMPTY_RESUME),
    basics: {
      name: "Ada Lovelace",
      label: "Analyst",
      email: "ada@example.com",
      phone: "+44 20 7946 0000",
      url: "https://ada.dev",
      image: "https://ada.dev/me.png",
      summary: "Writes programs for engines.",
      location: {
        address: "12 St James’s Square",
        postalCode: "SW1Y 4JH",
        city: "London",
        region: "England",
        countryCode: "GB",
      },
      profiles: structuredClone(LINKS),
    },
    ...Object.fromEntries(
      SECTIONS.map((spec) => [spec.key, [entry(spec, "a", 2015), entry(spec, "b", 2018)]])
    ),
  } as ResumeSchema);

const eachSection =
  (change: (entries: Loose[], spec: (typeof SECTIONS)[number]) => Loose[]) =>
  (resume: ResumeSchema) => {
    for (const spec of SECTIONS) {
      sections(resume)[spec.key] = change(sections(resume)[spec.key] ?? [], spec);
    }
    return resume;
  };

/** What of a section can be emptied: the date an entry sorts by and its name can't. */
const optional = (spec: (typeof SECTIONS)[number]) =>
  spec.fields.filter(({ key }) => key !== spec.required && key !== "startDate");

describe("where an agent's changes to the profile show", () => {
  let you: DataContext;
  let agent: DataContext;

  beforeEach(() => {
    const db = freshDatabase();
    you = { db, actor: { kind: "user" } };
    agent = { db, actor: { kind: "agent", client: "Claude" } };
  });

  /** Every change, by what it says, with its mark: the kind, and the words under it. */
  const marked = async (before: ResumeSchema, change: (resume: ResumeSchema) => ResumeSchema) => {
    updateProfile(you, () => before);
    updateProfile(agent, change);
    const { resume, review } = loadProfile(you);
    const print = await printProfilePreview(resume);
    if (!print) throw new Error("Nothing prints");
    const runs = await readRuns(new Uint8Array(Buffer.from(print.pdf, "base64")));
    const map = mapPrint(print, runs);
    const places = review.map((item) => ({ item, place: item.spot && map.place(item.spot) }));
    const steps = stepsOf(review, ({ key }) => places.find(({ item }) => item.key === key)?.place);
    // Whatever changed, the way through it has it once.
    expect(steps.flatMap(({ items }) => items.map(({ key }) => key)).sort()).toEqual(
      review.map(({ key }) => key).sort()
    );
    const under = ({ place }: (typeof places)[number]) => {
      const [box] = place && place.kind !== "point" ? place.boxes : [];
      return runs
        .filter(
          (run) =>
            box &&
            run.page === box.page &&
            run.top + run.height / 2 > box.top &&
            run.top + run.height / 2 < box.top + box.height
        )
        .map(({ text }) => text)
        .join("");
    };
    return {
      steps,
      changes: places.map((one) => ({
        path: one.item.path.join("/"),
        kind: one.place?.kind ?? "bar",
        text: under(one),
        item: one.item,
      })),
    };
  };
  const inBar = (changes: { path: string; kind: string }[]) =>
    changes.filter(({ kind }) => kind === "bar").map(({ path }) => path);
  const kinds = (changes: { kind: string }[]) => [...new Set(changes.map(({ kind }) => kind))];

  it("is on the words of every field that has new ones, or in the bar for what never prints", async () => {
    const { changes } = await marked(full(), (resume) => {
      Object.assign(resume.basics, {
        name: "Ada King",
        label: "Countess",
        email: "countess@example.com",
        phone: "+44 161 496 0000",
        url: "https://king.example",
        image: "https://king.example/me.png",
        summary: "Wrote the first program.",
        location: {
          address: "1 Horsley Towers",
          postalCode: "KT24 6DU",
          city: "Horsley",
          region: "Surrey",
          countryCode: "FR",
        },
      });
      Object.assign(resume.basics.profiles?.[0] ?? {}, { url: "https://github.com/king" });
      return eachSection(([first, ...rest], spec) => [
        {
          ...(first as Loose),
          ...Object.fromEntries(spec.fields.map((f) => [f.key, sample(spec.key, f, 2016)])),
        },
        ...rest,
      ])(resume);
    });
    expect(changes.length).toBeGreaterThan(50);
    expect(inBar(changes).sort()).toEqual([
      "basics/image",
      "basics/location/address",
      "basics/location/postalCode",
    ]);
    expect(kinds(changes).sort()).toEqual(["bar", "line"]);
    const bare = (text: string) => text.replace(/\s|https?:\/\//g, "").toLowerCase();
    for (const { path, text, item } of changes.filter(({ kind }) => kind === "line")) {
      const field = path.split("/").at(-1) ?? "";
      // Dates print in words, a country by its name, and a link may be under the title's.
      if (/date|countryCode|url|link-/i.test(field)) expect(text, path).not.toBe("");
      else expect(bare(text), path).toContain(bare(item.after ?? "").slice(0, 20));
    }
  });

  it("is beside the entry or the name for what was cleared", async () => {
    const { changes } = await marked(full(), (resume) => {
      resume.basics = { name: resume.basics.name };
      return eachSection(([first, ...rest], spec) => {
        const cleared = { ...(first as Loose) };
        for (const { key } of optional(spec)) delete cleared[key];
        return [cleared, ...rest];
      })(resume);
    });
    expect(inBar(changes).sort()).toEqual([
      "basics/image",
      "basics/location/address",
      "basics/location/postalCode",
    ]);
    expect(changes.length).toBeGreaterThan(40);
    // What still prints of a field it shares, such as a range of dates, can have the mark.
    expect(changes.filter(({ kind }) => kind === "block")).toEqual([]);
  });

  it("is on a bullet, or in the gap it left", async () => {
    const { changes, steps } = await marked(full(), (resume) => {
      for (const { key, lines } of SECTIONS) {
        const [first, second] = sections(resume)[key] ?? [];
        if (!lines || !first?.highlights || !second?.highlights) continue;
        const [x, , z] = first.highlights as { id: string; text: string }[];
        first.highlights = [{ ...x, text: `${key} reworded` }, z, { id: "", text: `${key} new` }];
        second.highlights = (second.highlights as unknown[]).toReversed();
      }
      return resume;
    });
    const work = changes.filter(({ path }) => path.startsWith("work/"));
    expect(work.map(({ kind, text }) => [kind, text.replace(/^\W+/, "")])).toEqual(
      expect.arrayContaining([
        ["line", "work reworded"],
        ["line", "work new"],
        ["point", ""],
        // Their order shows on the entry's title.
        ["line", expect.stringContaining("work name 2018")],
      ])
    );
    expect(inBar(changes)).toEqual([]);
    // Each is a decision of its own.
    expect(steps).toHaveLength(changes.length);
  });

  it("is all of a new entry, the gap a removed one left, or its section's heading for an order", async () => {
    const added = await marked(full(), (resume) =>
      eachSection((entries, spec) => [...entries, entry(spec, "new", 2020)])(resume)
    );
    expect(added.changes).toHaveLength(SECTIONS.length);
    expect(inBar(added.changes)).toEqual([]);
    // Skills, languages and interests share their lines.
    for (const { kind, path } of added.changes)
      expect(kind, path).toBe(/skills|languages|interests/.test(path) ? "line" : "block");

    const removed = await marked(
      full(),
      eachSection(([, ...rest]) => rest)
    );
    expect(kinds(removed.changes)).toEqual(["point"]);
    const emptied = await marked(
      full(),
      eachSection(() => [])
    );
    expect(kinds(emptied.changes)).toEqual(["point"]);

    const moved = await marked(
      full(),
      eachSection((entries) => entries.toReversed())
    );
    expect(moved.changes).toHaveLength(SECTIONS.length);
    for (const { path, text } of moved.changes) {
      const title = SECTIONS.find(({ key }) => path.startsWith(key))?.title;
      expect(text.toLowerCase(), path).toBe(title?.toLowerCase());
    }
  });

  it("is on the links and the section that moved", async () => {
    const links = await marked(full(), (resume) => {
      resume.basics.profiles?.push({ id: "", network: "", username: "", url: "https://x.com/ada" });
      return resume;
    });
    expect(links.changes).toMatchObject([{ kind: "line" }]);
    const fewer = await marked(full(), (resume) => {
      resume.basics.profiles?.pop();
      return resume;
    });
    expect(fewer.changes).toMatchObject([{ kind: "point" }]);
    const swapped = await marked(full(), (resume) => {
      resume.basics.profiles?.reverse();
      return resume;
    });
    expect(swapped.changes).toMatchObject([{ kind: "line" }]);
    const order = await marked(full(), (resume) => ({
      ...resume,
      sectionOrder: ["summary", "skills", "work"],
    }));
    expect(order.changes).toMatchObject([{ kind: "line", text: "SKILLS" }]);
  });

  it("puts an agent's first setup of a whole profile in a few steps, by section", async () => {
    const { steps, changes } = await marked(structuredClone(EMPTY_RESUME), full);
    expect(changes.length).toBeGreaterThan(SECTIONS.length * 2);
    expect(steps.map(({ key }) => key)).toEqual([
      "basics",
      "summary",
      ...SECTIONS.map(({ key }) => key).sort(
        (a, b) => steps.findIndex(({ key }) => key === a) - steps.findIndex(({ key }) => key === b)
      ),
      OFF_PAGE,
    ]);
    // Nothing is news in a profile that had nothing.
    expect(changes.flatMap(({ item }) => item.facts)).toEqual([]);
  });

  it("takes an entry's own fields together, and its bullets one by one", async () => {
    const { steps } = await marked(full(), (resume) => {
      const [job] = resume.work ?? [];
      Object.assign(job ?? {}, { position: "Lead", location: "Leeds" });
      for (const line of job?.highlights ?? []) line.text += " again";
      return resume;
    });
    expect(steps.map(({ items }) => items.length)).toEqual([2, 1, 1, 1]);
  });

  it("goes to the bar for all of it while nothing prints", () => {
    updateProfile(agent, (resume) => {
      resume.basics.name = "Ada";
      return resume;
    });
    expect(loadProfile(you).review).toMatchObject([{ spot: { part: { section: "basics" } } }]);
    expect(getProfile(you).resume.basics.name).toBe("Ada");
  });
});
