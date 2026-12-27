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
});
