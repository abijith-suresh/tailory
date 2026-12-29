import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import { readResumeFile } from "./import-file";

// The build that browsers load. The one for Node opens files another way.
vi.mock("mammoth", () => import("mammoth/mammoth.browser.js" as string));

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** A paragraph: "**bold**", "**14:bold in 14 points**", "• a list item", and tabs. */
function paragraph(line: string): string {
  const isItem = line.startsWith("• ");
  const runs = line.replace(/^• /, "").split(/(\*\*.*?\*\*)/);
  const list = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
  return `<w:p><w:pPr>${isItem ? list : ""}</w:pPr>${runs
    .map((run) => {
      const [, size, bold] = /^\*\*(?:(\d+):)?(.*)\*\*$/.exec(run) ?? [];
      const look = `${bold ? "<w:b/>" : ""}${size ? `<w:sz w:val="${Number(size) * 2}"/>` : ""}`;
      const text = xml(bold ?? run).replaceAll("\t", "</w:t><w:tab/><w:t>");
      return `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
    })
    .join("")}</w:p>`;
}

const TOP = "**20:Robin Vale**\nrobin@example.com | 555-010-4477\n";

/** What the import makes of a Word file that holds `text`. */
async function read(text: string) {
  const types = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const files = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${types}.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="${types}.numbering+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`,
    "word/numbering.xml": `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    "word/document.xml": `<w:document ${W}><w:body>${(TOP + text).split("\n").map(paragraph).join("")}</w:body></w:document>`,
  };
  const parts = Object.entries(files).map(([name, xml]) => [name, strToU8(xml)]);
  const bytes = zipSync(Object.fromEntries(parts));
  const outcome = await readResumeFile(new File([bytes], "resume.docx"));
  if (!outcome.ok) throw new Error(outcome.error);
  const { resume, rolesUnsure = [], unplaced = [] } = outcome.preview;
  const jobs = (resume.work ?? []).map(
    ({ id, name, position, location, startDate, endDate, highlights = [] }) =>
      [
        rolesUnsure.includes(id) ? "asks" : "",
        [name, position].join(" / "),
        location ? `@ ${location}` : "",
        [startDate, endDate].filter(Boolean).join(" – "),
        `${highlights.length}`,
      ]
        .filter(Boolean)
        .join(", ")
  );
  return { jobs, unplaced, resume };
}

const EDUCATION =
  "\n**Education**\nBA History, University of Tartu, 2009\n**Skills**\nExcel, Payroll";

describe("bold job titles in the look of the headings", () => {
  it.each<[string, string, string[], string[]?]>([
    [
      "dates, title, company",
      `**Work History**
2018 – Present
**Dental Hygienist**
Bright Smile Practice
• Cleaned teeth
2012 – 2018
**Dental Nurse**
Hove Dental Care
• Set out trays`,
      [
        "Bright Smile Practice / Dental Hygienist, 2018 – Present, 1",
        "Hove Dental Care / Dental Nurse, 2012 – 2018, 1",
      ],
    ],
    [
      "titles with no word anyone knows, and a heading nobody knows",
      `**Employment**
Marlow Docks\t2016 – Present
**Crane Rigger**
• Moved 40 loads a day
Thames Freight\t2010 – 2016
**Barrel Cooper**
• Bent staves${EDUCATION}
**Beyond Work**
Runs a bee yard`,
      [
        "asks, Marlow Docks / Crane Rigger, 2016 – Present, 1",
        "asks, Thames Freight / Barrel Cooper, 2010 – 2016, 1",
      ],
      ["Beyond Work"],
    ],
    [
      "company, title, dates, and one job",
      `**Experience**
Fenwick & Daughters
**Saddle Maker**
March 2011 – Present
• Cut hides`,
      ["asks, Fenwick & Daughters / Saddle Maker, March 2011 – Present, 1"],
    ],
    [
      "dates, bold company, title",
      `**Professional Experience**
2019 – Present
**Harbour Foods Ltd**
Buyer
• Bought fish
2015 – 2019
**Quayside Stores**
Shelf Stacker
• Stacked`,
      [
        "Harbour Foods Ltd / Buyer, 2019 – Present, 1",
        "Quayside Stores / Shelf Stacker, 2015 – 2019, 1",
      ],
    ],
    [
      "titles in smaller type than the headings",
      `**14:Work Experience**
Oslo Tram\t2017 – Present
**Tram Driver**
• Drove line 12
Bergen Bus\t2013 – 2017
**Fare Checker**
• Checked fares
**14:Voyages**
Rowed to Iceland${EDUCATION.replaceAll("**E", "**14:E").replaceAll("**S", "**14:S")}`,
      ["Oslo Tram / Tram Driver, 2017 – Present, 1", "Bergen Bus / Fare Checker, 2013 – 2017, 1"],
      ["Voyages"],
    ],
    [
      "a heading nobody knows over a dated post",
      `**Experience**
Sous Chef, Copper Pan, 2015 – Present
• Ran the grill${EDUCATION}
**Harbour Watch**
Night Lookout, Port of Hull, 2012 – 2014
• Logged ships`,
      ["Copper Pan / Sous Chef, 2015 – Present, 1"],
      ["Harbour Watch"],
    ],
    [
      "a heading nobody knows under a school on two lines",
      `**Experience**
Sous Chef, Copper Pan, 2015 – Present
• Ran the grill
**Education**
University of Tartu\t2006 – 2009
BA History
**Harbour Watch**
Night Lookout, Port of Hull, 2012 – 2014
• Logged ships`,
      ["Copper Pan / Sous Chef, 2015 – Present, 1"],
      ["Harbour Watch"],
    ],
    [
      "a heading that could name a company, with no dates near it",
      `**Experience**
Sous Chef, Copper Pan, 2015 – Present
• Ran the grill
**Education**
University of Tartu\t2006 – 2009
BA History
**Press**
Interviewed on Harbour Radio`,
      ["Copper Pan / Sous Chef, 2015 – Present, 1"],
      ["Press"],
    ],
  ])("reads %s", async (_, text, jobs, unplaced = []) => {
    const found = await read(text.includes("Education") ? text : text + EDUCATION);
    expect({ jobs: found.jobs, unplaced: found.unplaced }).toEqual({ jobs, unplaced });
  });

  it.each([
    ["Research Assistant", "Volunteer Coordinator", "Education Officer"],
    ["Skills Trainer", "Projects Manager", "Languages Teacher"],
    ["Community Nurse", "Career Adviser", "Leadership Coach"],
  ])("reads the titles %s, %s and %s, which hold a heading's word", async (...titles) => {
    const [a, b, c] = titles;
    const text = `**Work Experience**
**${a}**
Alder Trust
2019 – Present
• Did one thing
**${b}**
Birch Trust
2015 – 2019
• Did another
**${c}**
Cedar Trust
2011 – 2015
• Did a third`;
    expect((await read(text + EDUCATION)).jobs).toEqual([
      `Alder Trust / ${a}, 2019 – Present, 1`,
      `Birch Trust / ${b}, 2015 – 2019, 1`,
      `Cedar Trust / ${c}, 2011 – 2015, 1`,
    ]);
  });
});

describe("list items named like a heading", () => {
  it("keeps them in one list of skills, which has no name", async () => {
    const { resume } = await read(`**Experience**
Porter, Grand Hotel, 2014 – Present
• Carried bags
**Skills**
• Languages
• Training
• Projects
• Driving`);
    expect(resume.skills).toMatchObject([
      { name: "", keywords: ["Languages", "Training", "Projects", "Driving"] },
    ]);
  });

  it.each([["Education"], ["Volunteering"], ["Certifications"]])(
    "keeps the duty %s with its job",
    async (duty) => {
      const text = `**Experience**
Programme Lead, Tern Museum, 2016 – Present
• ${duty}
• Tours for schools
Guide, Rye Castle, 2012 – 2016
• Opened the gates`;
      expect((await read(text + EDUCATION)).jobs).toEqual([
        "Tern Museum / Programme Lead, 2016 – Present, 2",
        "Rye Castle / Guide, 2012 – 2016, 1",
      ]);
    }
  );

  it("still opens sections when every heading has a list mark", async () => {
    const text = `• **Experience**
Porter, Grand Hotel, 2014 – Present
• **Education**
BA History, University of Tartu, 2009
• **Skills**
Excel, Payroll`;
    const { jobs, resume } = await read(text);
    expect(jobs).toEqual(["Grand Hotel / Porter, 2014 – Present, 0"]);
    expect(resume.education).toHaveLength(1);
    expect(resume.skills?.[0]?.keywords).toEqual(["Excel", "Payroll"]);
  });
});

describe("a place beside a company", () => {
  it.each([
    ["Tucson, Arizona", "Mesa, Arizona"],
    ["Geelong, Victoria", "Hobart, Tasmania"],
    ["Kochi, Kerala", "Nashik, Maharashtra"],
    ["St. John's, Newfoundland", "Halifax, Nova Scotia"],
  ])("reads %s and %s", async (first, second) => {
    const text = `**Experience**
Orchard Bank\t${first}
Loan Officer, Farms\t2019 – Present
• Lent to growers
Meridian Mutual\t${second}
Claims Clerk\t2014 – 2019
• Filed claims`;
    expect((await read(text + EDUCATION)).jobs).toEqual([
      `Orchard Bank / Loan Officer, Farms, @ ${first}, 2019 – Present, 1`,
      `Meridian Mutual / Claims Clerk, @ ${second}, 2014 – 2019, 1`,
    ]);
  });

  it("asks when the names could be anything", async () => {
    const text = `**Experience**
Vega\tTucson, Arizona
Lumen\t2019 – Present
• Did things`;
    expect((await read(text + EDUCATION)).jobs).toEqual([
      "asks, Vega / Lumen, @ Tucson, Arizona, 2019 – Present, 1",
    ]);
  });
});

describe("a line about the company above the role", () => {
  it.each([
    ["Pinecrest Foods, Inc.", "Osprey Textiles"],
    ["PINECREST FOODS, INC.", "OSPREY TEXTILES, LTD."],
    ["PINECREST FOODS, CORP.", "OSPREY TEXTILES, LLC"],
  ])("reads %s and %s", async (first, second) => {
    const text = `**Experience**
**${first}**\t2017 – Present
A family bakery group with nine shops across the county.
Finance Director
• Closed the books in four days
**${second}**\t2009 – 2017
Maker of sails and tents for the outdoor trade.
Management Accountant
• Wrote the budget`;
    expect((await read(text + EDUCATION)).jobs).toEqual([
      `${first} / Finance Director, 2017 – Present, 1`,
      `${second} / Management Accountant, 2009 – 2017, 1`,
    ]);
  });
});
