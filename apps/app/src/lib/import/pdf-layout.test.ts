import { describe, expect, it } from "vitest";

import { layOutText, type TextPiece } from "./pdf-layout";

// e2e/import.spec.ts reads real files. These are pages that no program at hand writes.

const piece = (text: string, x: number, y: number): TextPiece => ({
  text,
  x,
  y,
  width: text.length * 5,
  height: 10,
  font: "body",
});
const page = (...pieces: TextPiece[]) => ({ width: 595, pieces, dots: [] });

describe("layOutText", () => {
  it("reads a file that stores each letter by itself", () => {
    const letters = [..."Analyst"].map((letter, index) => piece(letter, 40 + index * 5, 700));
    expect(layOutText([page(...letters)], false)).toBe("Analyst");
  });

  it("drops page numbers and repeated footers, and keeps dates that end two pages", () => {
    const job = (company: string, dates: string, number: number) =>
      page(piece(company, 40, 700), piece(dates, 40, 60), piece(`Page ${number} of 2`, 500, 60));
    const pages = [job("Northwind", "2019 – 2021", 1), job("Contoso", "2015 – 2017", 2)];
    expect(layOutText(pages, false)).toBe("Northwind\n\n2019 – 2021\nContoso\n\n2015 – 2017");
  });

  it.each(["(2021)", "Hackathon (2021)"])("ends an item with a wrapped line of %s", (rest) => {
    const lines = [
      piece("Northwind", 40, 700),
      piece("•", 40, 686),
      piece("Led the team that won the annual", 50, 686),
      piece(rest, 50, 672),
      piece("Contoso", 40, 658),
    ];
    expect(layOutText([page(...lines)], false)).toBe(
      `Northwind\n• Led the team that won the annual ${rest}\nContoso`
    );
  });

  it("keeps words together in type of one width, where a space is as wide as a letter", () => {
    const lines = ["Made and fitted stairs", "Kept the log", "Sold old saws", "Shut the shop"];
    const pieces = lines.flatMap((line, row) => {
      const [first = "", ...rest] = line.split(" ");
      const at = 40 + (first.length + 1) * 6;
      const mono = (text: string, x: number) => ({
        ...piece(text, x, 700 - row * 14),
        width: text.length * 6,
      });
      return [mono(first, 40), mono(rest.join(" "), at)];
    });
    expect(layOutText([page(...pieces)], false)).toBe(lines.join("\n"));
  });

  it("takes no label under a job for the heading of a section", () => {
    const lines = [
      "Experience",
      "Northwind",
      "Achievements:",
      "Contoso",
      "Achievements:",
      "Skills",
    ];
    const pieces = lines.map((text, index) => piece(text, 40, 700 - index * 14));
    expect(layOutText([page(...pieces)], false).match(/# .*/g)).toEqual([
      "# Experience",
      "# Skills",
    ]);
  });

  it("parts an address that fills its column from the text of the next one", () => {
    const jobs = ["Experience", "Northwind", "Analyst", "Leeds", "Contoso", "Clerk"];
    const contact = ["Contact", "a.long.address@mail.example.com", "Skills", "Audit", "Payroll"];
    const pieces = [jobs, contact].flatMap((lines, column) =>
      lines.map((text, index) => piece(text, column ? 40 : 195, 700 - index * 14))
    );
    const text = layOutText([page(...pieces)], false);
    expect(text).toContain("Experience\nNorthwind\nAnalyst\nLeeds\nContoso\nClerk");
    expect(text).toContain("Contact\na.long.address@mail.example.com");
  });
});
