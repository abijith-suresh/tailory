import { EMPTY_RESUME, normalizeResume, type ResumeSchema, TEMPLATE_IDS } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { getApplicationPage } from "../server/application-page";
import {
  createApplication,
  type DataContext,
  replaceProfile,
  updateApplication,
} from "../server/data";
import { renderPdf } from "../server/render";
import { freshDatabase } from "../server/testing/database";
import {
  boxesFor,
  findText,
  indexRuns,
  joinMarks,
  placeSpot,
  type TextRun,
  textLeft,
} from "./pdf-marks";

const run = (text: string, page: number, top: number, left = 0.1, width = 0.5): TextRun => ({
  page,
  text,
  left,
  top,
  width,
  height: 0.015,
});

describe("finding text in a PDF's runs", () => {
  it("finds a line that wraps over runs, whatever the spaces between them", () => {
    const index = indexRuns([
      run("• ", 0, 0.1, 0.08, 0.01),
      run("Lead the six-person web platform team behind", 0, 0.1),
      run("the checkout and account apps.", 0, 0.12),
      run("Next line", 0, 0.14),
    ]);
    const found = findText(
      index,
      "Lead the six-person web platform team behind the checkout and account apps."
    );
    expect(found).not.toBeNull();
    const boxes = boxesFor(index, found?.from ?? 0, found?.to ?? 0);
    expect(boxes.map((box) => box.top)).toEqual([0.1, 0.12]);
  });

  it("measures part of a run in proportion to its characters", () => {
    const index = indexRuns([run("abcdefghij", 0, 0.2, 0, 1)]);
    const found = findText(index, "cde");
    const [box] = boxesFor(index, found?.from ?? 0, found?.to ?? 0);
    expect(box?.left).toBeCloseTo(0.2);
    expect(box?.width).toBeCloseTo(0.3);
  });

  it("matches a title only where a run starts, and headings in capitals", () => {
    const index = indexRuns([
      run("Senior frontend engineer", 0, 0.1),
      run("Frontend engineer", 0, 0.3),
    ]);
    expect(findText(index, "Frontend engineer", { start: true })?.from).toBe(
      "Seniorfrontendengineer".length
    );
    expect(findText(indexRuns([run("EXPERIENCE", 0, 0.1)]), "Experience")).not.toBeNull();
  });

  it("places a cut mark just after or just before its anchor, on the right page", () => {
    const index = indexRuns([run("First", 0, 0.9), run("Second", 1, 0.1)]);
    expect(placeSpot(index, { text: "First", edge: "after", start: false })).toEqual({
      kind: "point",
      page: 0,
      top: 0.915,
    });
    expect(placeSpot(index, { text: "Second", edge: "before", start: false })).toEqual({
      kind: "point",
      page: 1,
      top: 0.1,
    });
    expect(placeSpot(index, { text: "Not on the page", edge: "on", start: false })).toBeNull();
    expect(textLeft([run("a", 0, 0, 0.3), run(" ", 0, 0, 0.01), run("b", 1, 0, 0.12)])).toBe(0.12);
  });
});

describe("joining marks at the same spot", () => {
  const cut = (item: string, page: number, top: number) => ({
    item,
    place: { kind: "point" as const, page, top },
  });
  const line = (item: string, top: number, left: number, width: number) => ({
    item,
    place: { kind: "line" as const, boxes: [{ page: 0, left, top, width, height: 0.02 }] },
  });
  const joined = (...marks: Parameters<typeof joinMarks<string>>[0]) =>
    joinMarks(marks, 0.05).map((mark) => mark.items);

  it("gives cuts too close to tap apart one tab, down the pages", () => {
    expect(
      joined(cut("d", 1, 0.1), cut("c", 0, 0.16), cut("b", 0, 0.13), cut("a", 0, 0.1))
    ).toEqual([["a", "b"], ["c"], ["d"]]);
  });

  it("joins changes to the same text, not to other text on its line", () => {
    expect(
      joined(line("a", 0.1, 0.1, 0.2), line("b", 0.1, 0.1, 0.5), line("c", 0.1, 0.7, 0.2))
    ).toEqual([["a", "b"], ["c"]]);
    expect(joined(line("a", 0.1, 0.1, 0.5), line("b", 0.12, 0.1, 0.5), cut("c", 0, 0.12))).toEqual([
      ["a"],
      ["b"],
      ["c"],
    ]);
  });
});

describe("marks on a printed resume", () => {
  const LONG =
    "Cut the checkout bundle by 38% and median interaction latency from 210 ms to 90 ms by moving to route-level code splitting.";

  /** Reads the text runs of a PDF with pdf.js, as the page does in the browser. */
  const readRuns = async (pdf: Uint8Array) => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: pdf });
    const document = await task.promise;
    const runs: TextRun[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      for (const item of content.items as {
        str: string;
        transform: number[];
        width: number;
        height: number;
      }[]) {
        if (!item.str) continue;
        const [, , , , x = 0, baseline = 0] = item.transform;
        runs.push({
          page: number - 1,
          text: item.str,
          left: x / width,
          top: (height - baseline - item.height * 0.93) / height,
          width: item.width / width,
          height: (item.height * 1.17) / height,
        });
      }
    }
    await task.destroy();
    return runs;
  };

  it("finds a wrapped bullet on the lines it prints on, in order", async () => {
    const profile = normalizeResume({
      ...structuredClone(EMPTY_RESUME),
      basics: { ...structuredClone(EMPTY_RESUME).basics, name: "Maya Fernandes" },
      work: [
        {
          id: "",
          name: "Cartwheel",
          position: "Senior frontend engineer",
          startDate: "2022-03",
          highlights: [
            { id: "", text: "Introduced visual regression testing with Playwright." },
            { id: "", text: LONG },
          ],
        },
      ],
    } as ResumeSchema);
    const runs = await readRuns(await renderPdf(profile, null));
    const index = indexRuns(runs);

    const line = placeSpot(index, { text: LONG, edge: "on", start: false });
    expect(line?.kind).toBe("line");
    const boxes = line?.kind === "line" ? line.boxes : [];
    // A long bullet wraps onto a second line, just under the first.
    expect(boxes).toHaveLength(2);
    expect(boxes[1]?.top).toBeGreaterThan(boxes[0]?.top ?? 1);
    expect((boxes[1]?.top ?? 0) - (boxes[0]?.top ?? 0)).toBeLessThan(0.03);

    // The bullet before it ends just above where it starts.
    const point = placeSpot(index, {
      text: "Introduced visual regression testing with Playwright.",
      edge: "after",
      start: false,
    });
    expect(point?.kind).toBe("point");
    const after = point?.kind === "point" ? point.top : 0;
    expect(Math.abs(after - (boxes[0]?.top ?? 0))).toBeLessThan(0.01);

    // The entry's title starts a run of its own.
    expect(placeSpot(index, { text: "Cartwheel", edge: "after", start: true })).not.toBeNull();
  });

  // "Rust" prints first in the summary, and again in the project's description, before each list
  // line that an agent rewords to it.
  it.each(TEMPLATE_IDS)("marks each reworded list on its own line in %s", async (template) => {
    const db = freshDatabase();
    const you: DataContext = { db, actor: { kind: "user" } };
    replaceProfile(you, {
      ...structuredClone(EMPTY_RESUME),
      basics: { ...EMPTY_RESUME.basics, name: "Ada", summary: "Rust first." },
      education: [{ id: "uni", institution: "Leeds", courses: ["Logic"] }],
      projects: [
        {
          id: "ledger",
          name: "Ledger",
          roles: ["Lead"],
          entity: "Acme",
          description: "Rust all the way.",
          keywords: ["Go"],
        },
      ],
    });
    const { id } = createApplication(you, { company: "Stripe", role: "Engineer" });
    updateApplication(you, id, { templateId: template });
    updateApplication({ db, actor: { kind: "agent", client: "Claude" } }, id, {
      rewordings: [
        { itemId: "uni:courses", field: "text", text: "Rust", baseText: "Logic" },
        { itemId: "ledger:roles", field: "text", text: "Rust", baseText: "Lead" },
        { itemId: "ledger:keywords", field: "text", text: "Rust", baseText: "Go" },
      ],
    });

    const page = await getApplicationPage(you, id);
    const runs = await readRuns(new Uint8Array(Buffer.from(page?.pdf ?? "", "base64")));
    const index = indexRuns(runs);
    const marked = (itemId: string) => {
      const item = page?.review.find((other) => other.wording?.itemId === itemId);
      const place = item?.spot && placeSpot(index, item.spot);
      const [box] = place?.kind === "line" ? place.boxes : [];
      const line = runs.find((one) => Math.abs(one.top - (box?.top ?? -1)) < 0.001);
      return { line: line?.text, top: box?.top ?? 0 };
    };

    expect(marked("uni:courses").line).toBe("Courses: Rust");
    expect(marked("ledger:roles").line).toBe(
      template === "minimal" ? "Ledger - Rust · Acme" : "Rust · Acme"
    );
    const described = runs.find((one) => one.text === "Rust all the way.");
    expect(marked("ledger:keywords").line).toBe("Rust");
    expect(marked("ledger:keywords").top).toBeGreaterThan(described?.top ?? 1);
  });
});

it("finds a reworded link as it prints, without its scheme", () => {
  const index = indexRuns([run("github.com/maya/ledger", 0, 0.1)]);
  const spot = { text: "https://github.com/maya/ledger/", edge: "on", start: false } as const;
  expect(placeSpot(index, spot)?.kind).toBe("line");
});
