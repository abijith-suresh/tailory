import { describe, expect, it } from "vitest";
import { formatDisplayUrl } from "../export/template-helpers.ts";
import { headingSection, parseResume } from "./resume-parser.ts";

const SAMPLE_RESUME = `
JANE DOE
Software Engineer
jane.doe@email.com | +1 555-123-4567 | https://linkedin.com/in/janedoe

SUMMARY
Results-driven software engineer with 5+ years of experience building web applications.

EXPERIENCE
Acme Corp
Senior Software Engineer
Jan 2021 - Present
• Led development of microservices architecture serving 1M+ users
• Reduced latency by 40% through caching improvements
• Mentored 3 junior engineers

Previous Company
Software Engineer
Jun 2018 - Dec 2020
• Built REST APIs using Node.js and PostgreSQL
• Improved test coverage from 30% to 85%

EDUCATION
University of Technology
Bachelor of Science in Computer Science
2014 - 2018

SKILLS
TypeScript, JavaScript, React, Node.js, PostgreSQL, Docker, AWS, Git

PROJECTS
Open Source CLI Tool
A command-line tool for automating deployments
• Built with Node.js and TypeScript
• 500+ GitHub stars
https://github.com/janedoe/cli-tool

CERTIFICATIONS
AWS Certified Solutions Architect, 2022
Google Cloud Professional, 2023
`;

describe("parseResume", () => {
  it("extracts basics (name, email, phone)", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.basics.name).toBe("JANE DOE");
    expect(result.data.basics.email).toBe("jane.doe@email.com");
    expect(result.data.basics.phone).toMatch(/555-123-4567/);
  });

  it("extracts work experience entries", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.work).toBeDefined();
    expect(result.data.work?.length).toBeGreaterThan(0);
  });

  it("extracts education", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.education).toBeDefined();
    expect(result.data.education?.length).toBeGreaterThan(0);
    expect(result.data.education?.[0].institution).toContain("University");
  });

  it("extracts skills", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.skills).toBeDefined();
    const listed = result.data.skills?.flatMap((s) => s.keywords ?? []);
    expect(listed?.length).toBeGreaterThan(3);
    expect(listed).toContain("TypeScript");
  });

  it("extracts projects", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.projects).toBeDefined();
    expect(result.data.projects?.length).toBeGreaterThan(0);
  });

  it("extracts certificates", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.data.certificates).toBeDefined();
    expect(result.data.certificates?.length).toBeGreaterThan(0);
  });

  it("returns a confidence score between 0 and 100", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThanOrEqual(100);
  });

  it("returns rawSections with at least header, work, and education", async () => {
    const result = await parseResume(SAMPLE_RESUME);
    expect(result.rawSections).toHaveProperty("header");
    expect(result.rawSections).toHaveProperty("work");
    expect(result.rawSections).toHaveProperty("education");
  });

  it("handles empty text gracefully", async () => {
    const result = await parseResume("");
    expect(result.data.basics.name).toBeDefined();
    expect(result.confidence).toBeGreaterThanOrEqual(0);
  });

  it("detects decorated section headings", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

=== Professional Experience ===
Acme Corp
Senior Engineer
2021 - Present
• Shipped core platform updates

*** Technical Skills ***
TypeScript | SolidJS | PostgreSQL
`);

    expect(result.rawSections).toHaveProperty("work");
    expect(result.rawSections).toHaveProperty("skills");
    expect(result.data.work?.[0]?.name).toBe("Acme Corp");
    expect(result.data.skills).toMatchObject([
      { name: "", keywords: ["TypeScript", "SolidJS", "PostgreSQL"] },
    ]);
  });

  it("splits single-newline work entries when each entry is contiguous", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

EXPERIENCE
Acme Corp
Senior Engineer
Jan 2021 - Present
• Led migration to Astro
Beta Labs
Software Engineer
Jun 2018 - Dec 2020
• Built internal tooling
`);

    expect(result.data.work).toHaveLength(2);
    expect(result.data.work?.[0]).toMatchObject({
      name: "Acme Corp",
      position: "Senior Engineer",
      startDate: "Jan 2021",
      endDate: "Present",
    });
    expect(result.data.work?.[1]).toMatchObject({
      name: "Beta Labs",
      position: "Software Engineer",
      startDate: "Jun 2018",
      endDate: "Dec 2020",
    });
  });

  it.each([
    ["Porto, Portugal", { city: "Porto", countryCode: "PT" }],
    ["Portland, OR", { city: "Portland", region: "OR" }],
    ["Portland, OR, US", { city: "Portland", region: "OR", countryCode: "US" }],
    ["Atlanta, Georgia", { city: "Atlanta", region: "Georgia" }],
  ])("reads the place %s", async (place, location) => {
    const { data } = await parseResume(`Noor Halim\n${place}\nnoor.halim@example.com`);
    expect(data.basics.location).toEqual(location);
  });

  it("reads a plain list of skills as one group without a name, beside the named ones", async () => {
    const result = await parseResume(`
Noor Halim
noor.halim@example.com

SKILLS
Rust, Go
Cloud: AWS, GCP
• Terraform
go

INTERESTS
Sailing, Chess
`);

    expect(result.data.skills?.map((skill) => [skill.name, skill.keywords])).toEqual([
      ["", ["Rust", "Go", "Terraform"]],
      ["Cloud", ["AWS", "GCP"]],
    ]);
    // Interests stay one each.
    expect(result.data.interests?.map((interest) => interest.name)).toEqual(["Sailing", "Chess"]);
  });

  it("keeps a skills label as the group's name", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

SKILLS
Languages: TypeScript / JavaScript / SQL
Frameworks: SolidJS, Astro; Tailwind CSS
• Testing: Vitest | Playwright
`);

    expect(result.data.skills?.map((skill) => [skill.name, skill.keywords])).toEqual([
      ["Languages", ["TypeScript", "JavaScript", "SQL"]],
      ["Frameworks", ["SolidJS", "Astro", "Tailwind CSS"]],
      ["Testing", ["Vitest", "Playwright"]],
    ]);
  });

  it("parses certificate issuer and date from common formats", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

CERTIFICATIONS
AWS Certified Solutions Architect - Amazon Web Services - 2022
Professional Scrum Master by Scrum.org, Jan 2023
`);

    expect(result.data.certificates).toHaveLength(2);
    expect(result.data.certificates?.[0]).toMatchObject({
      name: "AWS Certified Solutions Architect",
      issuer: "Amazon Web Services",
      date: "2022",
    });
    expect(result.data.certificates?.[1]).toMatchObject({
      name: "Professional Scrum Master",
      issuer: "Scrum.org",
      date: "Jan 2023",
    });
  });

  it("parses inline section headings and merged contact headers", async () => {
    const result = await parseResume(`
JANE DOE - Senior Software Engineer
jane.doe@email.com | +1 555-123-4567 | github.com/janedoe
SUMMARY: Product-minded engineer building web apps.
SKILLS: TypeScript | SolidJS | PostgreSQL
`);

    expect(result.data.basics.name).toBe("JANE DOE - Senior Software Engineer");
    expect(result.data.basics.email).toBe("jane.doe@email.com");
    expect(result.rawSections.summary).toBe("Product-minded engineer building web apps.");
    expect(result.data.skills).toMatchObject([
      { name: "", keywords: ["TypeScript", "SolidJS", "PostgreSQL"] },
    ]);
  });

  it("splits compact project and education entries without blank lines", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

PROJECTS
Project One
• Built feature one
Project Two
• Built feature two

EDUCATION
• M.Tech in Artificial Intelligence and Data Science
Alliance School of Advanced Computing 2025-2027
• B.Tech in Computer Science and Engineering
Adi Shankara Institute of Engineering and Technology 2021-2025
`);

    expect(result.data.projects).toHaveLength(2);
    expect(result.data.projects?.[0]).toMatchObject({
      name: "Project One",
      highlights: [{ id: expect.any(String), text: "Built feature one" }],
    });
    expect(result.data.projects?.[1]).toMatchObject({
      name: "Project Two",
      highlights: [{ id: expect.any(String), text: "Built feature two" }],
    });
    expect(result.data.education).toHaveLength(2);
    expect(result.data.education?.[0]).toMatchObject({
      studyType: "M.Tech in Artificial Intelligence and Data Science",
      institution: "Alliance School of Advanced Computing",
      startDate: "2025",
      endDate: "2027",
    });
    expect(result.data.education?.[1]).toMatchObject({
      studyType: "B.Tech in Computer Science and Engineering",
      institution: "Adi Shankara Institute of Engineering and Technology",
      startDate: "2021",
      endDate: "2025",
    });
  });

  it("extracts location from contact fragments in the header", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com | +1 555-123-4567 | Austin, TX | github.com/janedoe

EXPERIENCE
Acme Corp
Senior Engineer
2021 - Present
`);

    expect(result.data.basics.location).toMatchObject({
      city: "Austin",
      region: "TX",
    });
  });

  it("extracts city, region, and country code from standalone header lines", async () => {
    const result = await parseResume(`
JANE DOE
Senior Engineer
Bengaluru, Karnataka, India
jane.doe@email.com

EXPERIENCE
Acme Corp
Senior Engineer
2021 - Present
`);

    expect(result.data.basics.label).toBe("Senior Engineer");
    expect(result.data.basics.location).toMatchObject({
      city: "Bengaluru",
      region: "Karnataka",
      countryCode: "IN",
    });
  });

  it.each(["2:1", "1st"])("leaves a grade of %s whole", async (grade) => {
    const result = await parseResume(`
JANE DOE

EDUCATION
University of Technology
BSc Computer Science
Grade: ${grade}
2014 - 2018
`);

    const school = result.data.education?.[0];
    expect(school?.score ?? "").toBe("");
    expect(school?.area).toContain(`Grade: ${grade}`);
  });

  it.each([
    ["Grade: 85%", "85%"],
    ["GPA: 3.8/4.0.", "3.8/4.0"],
    ["GPA 3.8", "3.8"],
  ])("reads the score in %s", async (written, score) => {
    const result = await parseResume(`
JANE DOE

EDUCATION
University of Technology
${written}
`);

    expect(result.data.education?.[0]?.score).toBe(score);
  });

  it("extracts GPA and keeps it out of other education fields", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

EDUCATION
University of Technology
Bachelor of Science in Computer Science
GPA: 3.8/4.0
2014 - 2018
`);

    expect(result.data.education?.[0]).toMatchObject({
      institution: "University of Technology",
      studyType: "Bachelor of Science in Computer Science",
      score: "3.8/4.0",
      startDate: "2014",
      endDate: "2018",
    });
    expect(result.data.education?.[0]?.area).toBe("");
  });

  it("extracts CGPA from compact education lines", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

EDUCATION
• B.Tech in Computer Science
Adi Shankara Institute of Engineering and Technology CGPA 8.9 2021-2025
`);

    expect(result.data.education?.[0]).toMatchObject({
      studyType: "B.Tech in Computer Science",
      institution: "Adi Shankara Institute of Engineering and Technology",
      score: "8.9",
      startDate: "2021",
      endDate: "2025",
    });
  });

  it("maps volunteer, awards, and publications sections into the resume schema", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com

VOLUNTEER EXPERIENCE
Community Builders
Mentor
2022 - Present
• Coached students on web development fundamentals

AWARDS
Builder of the Year
Acme Corp
2023
Recognized for shipping the most reliable import pipeline of the year.

PUBLICATIONS
Designing Resilient Resume Imports
Frontend Weekly
2024
Article about parser hardening and export parity.
https://example.com/resume-imports
`);

    expect(result.data.volunteer?.[0]).toMatchObject({
      organization: "Community Builders",
      position: "Mentor",
      startDate: "2022",
      endDate: "Present",
      highlights: [
        { id: expect.any(String), text: "Coached students on web development fundamentals" },
      ],
    });
    expect(result.data.awards?.[0]).toMatchObject({
      title: "Builder of the Year",
      awarder: "Acme Corp",
      date: "2023",
      summary: "Recognized for shipping the most reliable import pipeline of the year.",
    });
    expect(result.data.publications?.[0]).toMatchObject({
      name: "Designing Resilient Resume Imports",
      publisher: "Frontend Weekly",
      releaseDate: "2024",
      summary: "Article about parser hardening and export parity.",
      url: "https://example.com/resume-imports",
    });
  });

  it("parses dedicated language, interest, and reference sections", async () => {
    const result = await parseResume(`
JANE DOE
jane.doe@email.com | +91 98765 43210 | linkedin.com/in/janedoe | github.com/janedoe

LANGUAGES
English - Native
Spanish: Professional working proficiency

INTERESTS
Open source, Hiking, Photography

REFERENCES
Jane Smith - Engineering Manager
Available on request.
`);

    expect(result.data.basics.phone).toBe("+91 98765 43210");
    expect(result.data.basics.profiles).toEqual([
      {
        id: expect.any(String),
        network: "LinkedIn",
        username: "janedoe",
        url: "https://linkedin.com/in/janedoe",
      },
      {
        id: expect.any(String),
        network: "GitHub",
        username: "janedoe",
        url: "https://github.com/janedoe",
      },
    ]);
    expect(result.data.languages).toEqual([
      expect.objectContaining({ language: "English", fluency: "Native" }),
      expect.objectContaining({
        language: "Spanish",
        fluency: "Professional working proficiency",
      }),
    ]);
    expect(result.data.interests?.map((interest) => interest.name)).toEqual([
      "Open source",
      "Hiking",
      "Photography",
    ]);
    expect(result.data.references?.[0]).toMatchObject({
      name: "Jane Smith",
      reference: "Engineering Manager Available on request.",
    });
  });

  it("keeps summary text that starts with a section keyword", async () => {
    const result = await parseResume(`JANE DOE
jane@example.com

PROFESSIONAL SUMMARY
Experienced software engineer building web applications.

EXPERIENCE
Acme Corp
Engineer
Jan 2021 - Present
• Shipped features
`);

    expect(result.data.basics.summary).toBe(
      "Experienced software engineer building web applications."
    );
    expect(result.data.work).toHaveLength(1);
    expect(result.data.work?.[0]?.name).toBe("Acme Corp");
  });

  it("still reads inline headings with a separator", async () => {
    const result = await parseResume(`JANE DOE
jane@example.com

Summary: Backend engineer focused on APIs.
Skills - TypeScript, Go
`);

    expect(result.data.basics.summary).toBe("Backend engineer focused on APIs.");
    expect(result.data.skills).toMatchObject([{ name: "", keywords: ["TypeScript", "Go"] }]);
  });

  it("does not read large numbers as years", async () => {
    const result = await parseResume(`JANE DOE
jane@example.com

EXPERIENCE
Acme Corp
Engineer
Served 10000 users

Beta Inc
Developer
Cut spend by 2500 dollars
`);

    expect(result.data.work).toHaveLength(2);
    expect(result.data.work?.map((job) => [job.name, job.startDate, job.endDate])).toEqual([
      ["Acme Corp", "", ""],
      ["Beta Inc", "", ""],
    ]);
  });

  it("still reads plausible years as dates", async () => {
    const result = await parseResume(`JANE DOE
jane@example.com

EDUCATION
University of Technology
Bachelor of Science
1999 - 2003
`);

    expect(result.data.education?.[0]).toMatchObject({
      institution: "University of Technology",
      startDate: "1999",
      endDate: "2003",
    });
  });

  it("keeps what it can't place with the nearest thing, and drops no sentence", async () => {
    const { data } = await parseResume(`Maya Fernandes
Senior Engineer
maya@example.com | Lisbon, Portugal
Engineer with nine years of building accessible product interfaces for
millions of people.
Available from June

Experience
Senior Engineer — Acme Corp
Mar 2022 - Present
Series B fintech
Owned the payments platform and mentored four engineers across
two teams.
Since 2019 the team has grown.
• Cut checkout latency by 40%

Education
University of Porto
BSc Computer Science
2010 - 2014
First class honours
• Thesis on distributed systems

Projects
Census 2020 Explorer
Maps of the census.
Used by 300 people each month.
https://github.com/maya/census

Certifications
Kubernetes Administrator, Jan 2020 - Jan 2023

Skills
Designing and running large scale usability research programmes
Cloud: AWS (EC2, S3), GCP
`);

    expect(data.basics).toMatchObject({
      name: "Maya Fernandes",
      label: "Senior Engineer",
      summary:
        "Engineer with nine years of building accessible product interfaces for millions of people.\nAvailable from June",
    });
    expect(data.work).toMatchObject([
      {
        position: "Senior Engineer",
        name: "Acme Corp",
        startDate: "Mar 2022",
        endDate: "Present",
        summary:
          "Series B fintech\nOwned the payments platform and mentored four engineers across two teams.\nSince 2019 the team has grown.",
        highlights: [{ text: "Cut checkout latency by 40%" }],
      },
    ]);
    expect(data.education).toMatchObject([
      {
        institution: "University of Porto",
        studyType: "BSc Computer Science",
        area: "First class honours; Thesis on distributed systems",
      },
    ]);
    expect(data.projects).toMatchObject([
      {
        name: "Census 2020 Explorer",
        description: "Maps of the census.\nUsed by 300 people each month.",
        url: "https://github.com/maya/census",
      },
    ]);
    expect(data.certificates).toMatchObject([
      { name: "Kubernetes Administrator", date: "Jan 2020 – Jan 2023" },
    ]);
    expect(data.skills).toMatchObject([
      { name: "", keywords: ["Designing and running large scale usability research programmes"] },
      { name: "Cloud", keywords: ["AWS (EC2, S3)", "GCP"] },
    ]);
  });

  it("reads the company, dates, role and tagline Tailory prints as one job", async () => {
    const { data } = await parseResume(`Maya Fernandes
maya@example.com

Experience
Acme Corp Mar 2022 – Present
Senior Engineer · Berlin
Series B fintech.
- Cut checkout latency by 40 percent.
Globex Jan 2018 – Mar 2021
Engineer
- Shipped the first mobile app.
`);

    expect(data.work).toMatchObject([
      {
        name: "Acme Corp",
        position: "Senior Engineer",
        location: "Berlin",
        startDate: "Mar 2022",
        summary: "Series B fintech.",
        highlights: [{ text: "Cut checkout latency by 40 percent." }],
      },
      { name: "Globex", position: "Engineer" },
    ]);
  });

  const sectionOf = async (heading: string, body: string) =>
    (await parseResume(`Maya Fernandes\nmaya@example.com\n\n${heading}\n${body}\n`)).data;

  it.each([
    ["Q1 2020 – Q3 2021", "Q1 2020", "Q3 2021"],
    ["Jan '19 – Mar '21", "Jan '19", "Mar '21"],
    ["15 March 2017 – 20 June 2018", "15 March 2017", "20 June 2018"],
    ["March 15, 2017 - June 20, 2018", "March 15, 2017", "June 20, 2018"],
    ["Apr 2015 – Till date", "Apr 2015", "Till date"],
    ["Summer 2014", "Summer 2014", ""],
    ["2012-14", "2012", "2014"],
    ["1998 – 13", "1998", "2013"],
    ["1998-02", "1998-02", ""],
  ])("reads “%s” as dates, as written", async (dates, startDate, endDate) => {
    const data = await sectionOf("Experience", `Zenith Labs ${dates}\nAnalyst`);

    expect(data.work).toMatchObject([
      { name: "Zenith Labs", position: "Analyst", startDate, endDate },
    ]);
  });

  it("keeps a job headed by day and month dates apart from the bullet above it", async () => {
    const data = await sectionOf(
      "Experience",
      "Acme | 2019 - 2021\nEngineer\n- Built it\nZenith Labs | 15 March 2017 – 20 June 2018\nAnalyst\n- Ran it"
    );

    expect(data.work).toMatchObject([
      { name: "Acme", highlights: [{ text: "Built it" }] },
      { name: "Zenith Labs", position: "Analyst", highlights: [{ text: "Ran it" }] },
    ]);
  });

  it("doesn't split a job at a bullet that mentions a year", async () => {
    const data = await sectionOf(
      "Experience",
      "Acme Corp 2019 - 2021\nEngineer\n- Served 2020 - 30 volunteers in one day"
    );

    expect(data.work).toMatchObject([{ name: "Acme Corp", position: "Engineer" }]);
  });

  it("takes a GPA off a line without breaking its dates", async () => {
    const data = await sectionOf(
      "Education",
      "University of Porto\nBSc Computer Science, 2014 - 2017, GPA: 3.7"
    );

    expect(data.education).toMatchObject([
      { studyType: "BSc Computer Science", startDate: "2014", endDate: "2017", score: "3.7" },
    ]);
  });

  it("reads the date at the end of a long degree line", async () => {
    const degree =
      "Bachelor of Science in Computer Science and Engineering with a Minor in Applied Mathematics";
    const data = await sectionOf("Education", `University of Porto\n${degree}, May 2024`);

    expect(data.education).toMatchObject([{ studyType: degree, startDate: "May 2024", area: "" }]);
  });

  it.each(["\n", "\n\n"])("keeps each referee's contact details with them", async (gap) => {
    const data = await sectionOf(
      "References",
      [
        "Jane Smith\nEngineering Director, Acme Corp\njane@acme.com\n+351 912 000 111",
        "Bob Jones\nChief Technology Officer\nbob@globex.com\n+1 555 000 2222",
      ].join(gap)
    );

    expect(data.references).toMatchObject([
      {
        name: "Jane Smith",
        reference: "Engineering Director, Acme Corp jane@acme.com +351 912 000 111",
      },
      { name: "Bob Jones", reference: "Chief Technology Officer bob@globex.com +1 555 000 2222" },
    ]);
  });

  /** Each company with its job, in the layout `lines` writes. */
  const readCompanies = async (companies: string[], lines: (company: string) => string) => {
    const jobs = companies.map(
      (company, i) => `${lines(company)} | ${2020 - 3 * i} – ${2022 - 3 * i}`
    );
    const text = `Maya Fernandes\nmaya@x.com\n\nExperience\n${jobs.join("\n- Kept the books\n")}`;
    const { data } = await parseResume(text);
    return data.work?.map(({ name, location }) => [name, location].filter(Boolean).join(" @ "));
  };

  it.each(["INC.", "CO.", "LTD.", "CORP.", "PLC.", "Inc.", "Co.", "Ltd.", "Corp.", "Plc."])(
    "keeps a job at a company that ends in %s",
    async (end) => {
      const companies = ["Pine Tools", `ROOK FISHERIES ${end}`, `Hull Toys ${end}`];
      expect(await readCompanies(companies, (company) => `${company}\nClerk`)).toEqual(companies);
    }
  );

  it.each([
    [
      "Alder Mills, Boise, Idaho",
      "Rook Fisheries Ltd., Truro, Nova Scotia",
      "Vale Paper, Leeds, UK",
    ],
    ["Merrow, Pike and Sons, Cairns, QLD", "Orme Glass, Darwin, NT", "Weir Dairy"],
    ["The Tern Museum, Mysore, Karnataka", "Hull Toys, Surat, Gujarat"],
  ])("takes the place off %s, as most jobs end in one", async (...companies) => {
    const found = companies.map((company) => company.replace(/, ([^,]+, [^,]+)$/, " @ $1"));
    expect(await readCompanies(companies, (company) => `Clerk\n${company}`)).toEqual(found);
  });

  it.each([
    ["Merrow, Pike and Sons", "Hale, Ross, and Daughters"],
    ["Department of Health, Policy Unit, Delhi", "Ministry of Ports, Audit Division, Surat"],
    ["Orme Bank, Risk, London", "Vale Bank, Markets, London"],
    ["Alder Mills, Boise, Idaho", "Rook Fisheries", "Vale Paper"],
  ])("takes no place off %s", async (...companies) => {
    expect(await readCompanies(companies, (company) => `Clerk\n${company}`)).toEqual(companies);
  });

  it.each([
    ["Lumen\nVega", true],
    ["Vega — Lumen", true],
    ["Lumen\nAnalyst", false],
    ["Analyst — Lumen", false],
    ["Analyst at Lumen", false],
    ["Lumen", true],
    ["Analyst", false],
    ["Analyst | Tring\nLumen", true],
    ["", false],
  ])("says whether %j leaves the company and the role in doubt", async (names, isUnsure) => {
    const text = `Maya Fernandes\nmaya@x.com\n\nExperience\n${names}\n2019 – 2021`;
    const { data, rolesUnsure } = await parseResume(text);
    expect(rolesUnsure).toEqual(isUnsure ? data.work?.map((job) => job.id) : undefined);
  });

  it("keeps a section it has no field for whole, and names it", async () => {
    const text =
      "Maya Fernandes\nmaya@x.com\n\n# Summary\nLikes maps.\n\n# On the Side\nPilot\n2019 – 2021";
    const { data, unplaced } = await parseResume(text);
    expect(unplaced).toEqual(["On the Side"]);
    expect(data.basics.summary).toBe("Likes maps.\nOn the Side\nPilot\n2019 – 2021");
    expect(data.work).toEqual([]);
  });

  it("keeps dates with the job below them when they sit above the title", async () => {
    const data = await sectionOf(
      "Experience",
      "Mar 2022 - Present\nSenior Engineer\nAcme Corp\nJan 2018 - Mar 2021\nEngineer\nGlobex"
    );

    expect(data.work).toMatchObject([
      { name: "Acme Corp", position: "Senior Engineer", startDate: "Mar 2022" },
      { name: "Globex", position: "Engineer", startDate: "Jan 2018", endDate: "Mar 2021" },
    ]);
  });

  it.each<[string, string, object]>([
    [
      "a number after the name",
      "Maya Fernandes, PMP 123456\nProject Manager\n",
      { basics: { name: "Maya Fernandes, PMP 123456", label: "Project Manager" } },
    ],
    [
      "headline ISO 27001 Lead Auditor",
      "Maya Fernandes\nISO 27001 Lead Auditor\n",
      { basics: { name: "Maya Fernandes", label: "ISO 27001 Lead Auditor" } },
    ],
    [
      "headline Office 365 Suite Administrator",
      "Maya Fernandes\nOffice 365 Suite Administrator\n",
      { basics: { name: "Maya Fernandes", label: "Office 365 Suite Administrator" } },
    ],
    [
      "headline Flat design, 5 years",
      "Maya Fernandes\nFlat design, 5 years\n",
      { basics: { name: "Maya Fernandes", label: "Flat design, 5 years" } },
    ],
    [
      "headline RN, License 654321",
      "Maya Fernandes\nRN, License 654321\n",
      { basics: { name: "Maya Fernandes", label: "RN, License 654321" } },
    ],
    [
      "headline P.O. Box 123",
      "Maya Fernandes\nP.O. Box 123\n",
      { basics: { name: "Maya Fernandes", label: "P.O. Box 123" } },
    ],
    [
      "a number beside the headline",
      "Maya Fernandes\nData Lead | 100000 users served\n",
      { basics: { name: "Maya Fernandes", label: "Data Lead", summary: "100000 users served" } },
    ],
    [
      "street 12 High Street, Leeds",
      "Maya Fernandes\n12 High Street, Leeds\n",
      { basics: { name: "Maya Fernandes", label: "", summary: "12 High Street, Leeds" } },
    ],
    [
      "street 12 High St, Leeds",
      "Maya Fernandes\n12 High St, Leeds\n",
      { basics: { name: "Maya Fernandes", label: "", summary: "12 High St, Leeds" } },
    ],
    [
      "street 100 Broadway, New York, NY",
      "Maya Fernandes\n100 Broadway, New York, NY\n",
      { basics: { name: "Maya Fernandes", label: "", summary: "100 Broadway, New York, NY" } },
    ],
    [
      "street 221B Baker Street, London NW1 6XE",
      "Maya Fernandes\n221B Baker Street, London NW1 6XE\n",
      {
        basics: { name: "Maya Fernandes", label: "", summary: "221B Baker Street, London NW1 6XE" },
      },
    ],
    [
      "labelled email and phone",
      "Maya Fernandes\nT: +44 20 7946 0958 | E: maya@example.com\n",
      {
        basics: {
          name: "Maya Fernandes",
          label: "",
          phone: "+44 20 7946 0958",
          email: "maya@example.com",
        },
      },
    ],
    [
      "labelled email and phone on one line",
      "Maya Fernandes\nT: +44 20 7946 0958 E: maya@example.com\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "+44 20 7946 0958" } },
    ],
    [
      "a one-letter label",
      "Maya Fernandes\nP: 555-123-4567\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "555-123-4567" } },
    ],
    [
      "an extension",
      "Maya Fernandes\n+1 (555) 123-4567 ext. 12\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "+1 (555) 123-4567 ext. 12" } },
    ],
    [
      "a phone under the headline",
      "Maya Fernandes\nSenior Engineer\nM: +44 7700 900123\n",
      { basics: { name: "Maya Fernandes", label: "Senior Engineer", phone: "+44 7700 900123" } },
    ],
    [
      "a number labelled WhatsApp",
      "Maya Fernandes\nWhatsApp: +91 98450 12345\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "+91 98450 12345" } },
    ],
    [
      "a number labelled Phone number",
      "Maya Fernandes\nPhone number: +44 20 7946 0958\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "+44 20 7946 0958" } },
    ],
    [
      "a number labelled Mobile",
      "Maya Fernandes\nMobile: 9876543210\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "9876543210" } },
    ],
    [
      "a number that opens with five digits",
      "Maya Fernandes\n07700 900 723\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "07700 900 723" } },
    ],
    [
      "a number after a zip code",
      "Maya Fernandes\nTulsa, OK 74104 918-555-0190\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "918-555-0190" } },
    ],
    [
      "a number labelled Contact",
      "Maya Fernandes\nContact: +91 98765 43210\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "+91 98765 43210" } },
    ],
    [
      "words beside an email",
      "Maya Fernandes\nSenior Engineer asha@example.com\n",
      { basics: { name: "Maya Fernandes", label: "Senior Engineer", email: "asha@example.com" } },
    ],
    [
      "a second number",
      "Maya Fernandes\n+91 98765 43210 | 9876543210\n",
      {
        basics: {
          name: "Maya Fernandes",
          label: "",
          phone: "+91 98765 43210",
          summary: "9876543210",
        },
      },
    ],
    [
      "a phone above a street",
      "Maya Fernandes\n+91 98450 12345\n12 High Street, Leeds\nasha@example.com\n",
      {
        basics: {
          name: "Maya Fernandes",
          label: "",
          phone: "+91 98450 12345",
          summary: "12 High Street, Leeds",
        },
      },
    ],
    [
      "a title above a name in capitals",
      "Curriculum Vitae\nMAYA FERNANDES\nProject Manager\n",
      { basics: { name: "MAYA FERNANDES", label: "Project Manager" } },
    ],
    [
      "a company beside London",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nNorthwind | London\nAnalyst | June 2021 – Present\n",
      { work: [{ name: "Northwind", location: "London", position: "Analyst" }] },
    ],
    [
      "a company beside Remote",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nNorthwind | Remote\nAnalyst | June 2021 – Present\n",
      { work: [{ name: "Northwind", location: "Remote", position: "Analyst" }] },
    ],
    [
      "a company beside Boston",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nNorthwind | Boston\nAnalyst | June 2021 – Present\n",
      { work: [{ name: "Northwind", location: "Boston", position: "Analyst" }] },
    ],
    [
      "a company beside Boston, MA",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nNorthwind | Boston, MA\nAnalyst | June 2021 – Present\n",
      { work: [{ name: "Northwind", location: "Boston, MA", position: "Analyst" }] },
    ],
    [
      "a degree dated after a space",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nBachelor of Science in Computer Science and Engineering with a Minor in Applied Mathematics May 2024\n",
      {
        education: [
          {
            studyType:
              "Bachelor of Science in Computer Science and Engineering with a Minor in Applied Mathematics",
            startDate: "May 2024",
          },
        ],
      },
    ],
    [
      "a degree dated after a comma",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nBachelor of Science in Computer Science and Engineering with a Minor in Applied Mathematics, May 2024\n",
      {
        education: [
          {
            studyType:
              "Bachelor of Science in Computer Science and Engineering with a Minor in Applied Mathematics",
            startDate: "May 2024",
          },
        ],
      },
    ],
    [
      "a long job title ending in a year",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nSenior Principal Software Engineer and Technical Lead for the Payments Platform 2019\n- Built it\n",
      {
        work: [
          {
            name: "Acme Corp",
            position:
              "Senior Principal Software Engineer and Technical Lead for the Payments Platform",
            startDate: "2019",
          },
        ],
      },
    ],
    [
      "a sentence: … the new one in May 2021",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\nMoved every customer of the old billing system over to the new one in May 2021\n",
      {
        work: [
          {
            name: "Acme Corp",
            startDate: "2019",
            summary:
              "Moved every customer of the old billing system over to the new one in May 2021",
          },
        ],
      },
    ],
    [
      "a sentence: …ayments group since 2019",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\nRunning the on-call rota for the whole of the payments group since 2019\n",
      {
        work: [
          {
            name: "Acme Corp",
            startDate: "2019",
            summary: "Running the on-call rota for the whole of the payments group since 2019",
          },
        ],
      },
    ],
    [
      "a sentence: …o the new one, May 2021.",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\nMoved every customer of the old billing system over to the new one, May 2021.\n",
      {
        work: [
          {
            name: "Acme Corp",
            startDate: "2019",
            summary:
              "Moved every customer of the old billing system over to the new one, May 2021.",
          },
        ],
      },
    ],
    [
      "a bullet wrapped before a place and date",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\n- Led the migration of the billing platform for every customer in\nEurope, May 2021\n- Ran it\n",
      {
        work: [
          {
            name: "Acme Corp",
            highlights: [
              {
                text: "Led the migration of the billing platform for every customer in Europe, May 2021",
              },
              { text: "Ran it" },
            ],
          },
        ],
      },
    ],
    [
      "a job dated by one year after a finished bullet",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\n- Shipped the app.\nGlobex, 2018\nIntern\n- Fixed bugs\n",
      { work: [{ name: "Acme Corp" }, { name: "Globex", position: "Intern", startDate: "2018" }] },
    ],
    [
      "a job dated by one year after an unfinished bullet",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nAcme Corp\nEngineer\n2019 - 2023\n- Shipped the whole mobile app to both of the stores\nGlobex, 2018\nIntern\n- Fixed bugs\n",
      { work: [{ name: "Acme Corp" }, { name: "Globex", position: "Intern", startDate: "2018" }] },
    ],
    [
      "the academic year 2015/2016",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nMSc Physics 2015/2016\n",
      {
        education: [
          {
            institution: "University of Porto",
            studyType: "MSc Physics",
            startDate: "2015",
            endDate: "2016",
          },
        ],
      },
    ],
    [
      "the academic year 2015/16",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nMSc Physics 2015/16\n",
      {
        education: [
          {
            institution: "University of Porto",
            studyType: "MSc Physics",
            startDate: "2015",
            endDate: "2016",
          },
        ],
      },
    ],
    [
      "a job over 2015/16",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nZenith Labs 2015/16\nAnalyst\n",
      { work: [{ name: "Zenith Labs", position: "Analyst", startDate: "2015", endDate: "2016" }] },
    ],
    [
      "two schools in academic years",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nMSc Physics 2015/16\nUniversity of Minho\nBSc Physics 2012/13\n",
      {
        education: [
          {
            institution: "University of Porto",
            studyType: "MSc Physics",
            startDate: "2015",
            endDate: "2016",
          },
          {
            institution: "University of Minho",
            studyType: "BSc Physics",
            startDate: "2012",
            endDate: "2013",
          },
        ],
      },
    ],
    [
      "a year and month with a slash",
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Porto\nMSc Physics 2016/05\n",
      { education: [{ endDate: "" }] },
    ],
    [
      "dates above one job and below the next, with bullets",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nMar 2022 - Present\nSenior Engineer\nAcme Corp\n- Cut latency\nGlobex\nEngineer\nJan 2018 - Mar 2021\n- Shipped\n",
      {
        work: [
          { name: "Acme Corp", position: "Senior Engineer", startDate: "Mar 2022" },
          { name: "Globex", position: "Engineer", startDate: "Jan 2018", endDate: "Mar 2021" },
        ],
      },
    ],
    [
      "dates above one job and below the next, without bullets",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nMar 2022 - Present\nSenior Engineer\nAcme Corp\nGlobex\nEngineer\nJan 2018 - Mar 2021\n",
      {
        work: [
          { name: "Acme Corp", position: "Senior Engineer", startDate: "Mar 2022" },
          { name: "Globex", position: "Engineer", startDate: "Jan 2018", endDate: "Mar 2021" },
        ],
      },
    ],
    [
      "dates above one job named on one line",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nMar 2022 - Present\nSenior Engineer, Acme Corp\nGlobex\nEngineer\nJan 2018 - Mar 2021\n",
      {
        work: [
          { name: "Acme Corp", position: "Senior Engineer", startDate: "Mar 2022" },
          { name: "Globex", position: "Engineer", startDate: "Jan 2018", endDate: "Mar 2021" },
        ],
      },
    ],
    [
      "a number tagged (mobile)",
      "Maya Fernandes\n9876543210 (mobile)\n",
      { basics: { name: "Maya Fernandes", label: "", phone: "9876543210" } },
    ],
    [
      "headline 3D Artist",
      "Maya Fernandes\n3D Artist\n",
      { basics: { name: "Maya Fernandes", label: "3D Artist" } },
    ],
    [
      "headline 1st Line Support Engineer",
      "Maya Fernandes\n1st Line Support Engineer\n",
      { basics: { name: "Maya Fernandes", label: "1st Line Support Engineer" } },
    ],
    [
      "headline Web3 Developer | 10+ years",
      "Maya Fernandes\nWeb3 Developer | 10+ years\n",
      { basics: { name: "Maya Fernandes", label: "Web3 Developer | 10+ years" } },
    ],
    [
      "a role and company above a city",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nSenior Engineer | Acme Corp\nLondon, UK | June 2021 – Present\n",
      {
        work: [
          {
            name: "Acme Corp",
            position: "Senior Engineer",
            location: "London, UK",
            startDate: "June 2021",
          },
        ],
      },
    ],
    [
      "a role with a comma under a company and city",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nNorthwind | London\nSenior Analyst, Marketing | June 2021 – Present\n",
      { work: [{ name: "Northwind", position: "Senior Analyst, Marketing", location: "London" }] },
    ],
    [
      "a role and company above a city and country",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nSenior Engineer | Acme Corp\nLisbon, Portugal | June 2021 – Present\n",
      { work: [{ name: "Acme Corp", position: "Senior Engineer", location: "Lisbon, Portugal" }] },
    ],
    [
      "a dot between role and company, and a town after the dates",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nStaff Designer · Mosaic Health\nSep 2022 – Present · Remote\n- Own the booking flow\nDesigner · Figma\n2019 – 2022 · San Francisco\n- Shipped comments\n",
      {
        work: [
          { name: "Mosaic Health", position: "Staff Designer", location: "Remote" },
          { name: "Figma", position: "Designer", location: "San Francisco" },
        ],
      },
    ],
    [
      "a role after the dates",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nMosaic Health | Leeds\n2022 – Present | Staff Designer\n- Own the booking flow\n",
      { work: [{ name: "Mosaic Health", position: "Staff Designer", location: "Leeds" }] },
    ],
    [
      "the kind of contract beside a company",
      "Maya Fernandes\nmaya@example.com\n\nExperience\nData Analyst\nNorthwind · Full-time\nJan 2020 – Present\n- Wrote reports\n",
      {
        work: [{ name: "Northwind", position: "Data Analyst", location: "", summary: "Full-time" }],
      },
    ],
    [
      "a place after the dates of a project",
      "Maya Fernandes\nmaya@example.com\n\nProjects\nRiver Map – A guide for walkers\n2021 – 2022 · Leeds\n",
      { projects: [{ name: "River Map – A guide for walkers", description: "Leeds" }] },
    ],
    [
      "a certificate with Issued before its date",
      "Maya Fernandes\nmaya@example.com\n\nLicenses & certifications\nCAMS\nACAMS\nIssued Mar 2016\n",
      { certificates: [{ name: "CAMS", issuer: "ACAMS", date: "Mar 2016" }] },
    ],
    [
      "a home town under the name",
      "Maya Fernandes\nTucson, Arizona\nmaya@example.com\n",
      { basics: { label: "", location: { city: "Tucson", region: "Arizona" } } },
    ],
    [
      "a home town beside the phone number",
      "Maya Fernandes\nHobart, Tasmania | 0491 570 156\n",
      { basics: { label: "", location: { city: "Hobart", region: "Tasmania" } } },
    ],
    [
      "a home town above the headline",
      "Maya Fernandes\nMoncton, New Brunswick\nmaya@example.com\nNight Porter\n",
      { basics: { label: "Night Porter", location: { city: "Moncton" } } },
    ],
    [
      "a street with its town, region and ZIP code",
      "Maya Fernandes\n48 Mill Row, Boise, Idaho 83702 | maya@example.com\n",
      {
        basics: {
          location: { city: "Boise", region: "Idaho 83702" },
          summary: "48 Mill Row, Boise, Idaho 83702",
        },
      },
    ],
    [
      "a street and a flat with their town and region",
      "Maya Fernandes\n9 Elm Court, Unit 4, Lansing, MI 48933\nmaya@example.com\n",
      {
        basics: {
          location: { city: "Lansing" },
          summary: "9 Elm Court, Unit 4, Lansing, MI 48933",
        },
      },
    ],
    [
      "a street with its town and country",
      "Maya Fernandes\n7 Quai Perrache, Lyon, France | maya@example.com\n",
      {
        basics: {
          location: { city: "Lyon", countryCode: "FR" },
          summary: "7 Quai Perrache, Lyon, France",
        },
      },
    ],
    [
      "a headline that looks like a town and its region",
      "Maya Fernandes\nTranslator, Editor\nmaya@example.com\n",
      { basics: { label: "Translator, Editor", location: {} } },
    ],
    [
      "a job under Appointments",
      "Maya Fernandes\nmaya@example.com\n\nAppointments\nCurator, Tern Museum, 2016 – 2019\n",
      { work: [{ name: "Tern Museum", position: "Curator" }] },
    ],
    [
      "a job under Positions Held",
      "Maya Fernandes\nmaya@example.com\n\nPositions Held\nCurator, Tern Museum, 2016 – 2019\n",
      { work: [{ name: "Tern Museum", position: "Curator" }] },
    ],
    [
      "a degree under Educational Qualification",
      "Maya Fernandes\nmaya@example.com\n\nEducational Qualification\nBA History, University of Tartu, 2009\n",
      { education: [{ institution: "University of Tartu", studyType: "BA History" }] },
    ],
    [
      "a certificate under Certification",
      "Maya Fernandes\nmaya@example.com\n\nCertification\nFirst Aid, Red Cross, 2021\n",
      { certificates: [{ name: "First Aid", issuer: "Red Cross", date: "2021" }] },
    ],
    [
      "numbered headings",
      "Maya Fernandes\nmaya@example.com\n\n# 4. Prizes\nMooting Prize, Gray's Inn, 2018\n",
      { awards: [{ title: "Mooting Prize", awarder: "Gray's Inn", date: "2018" }] },
    ],
  ])("reads %s", async (_, text, expected) => {
    const { data } = await parseResume(text);

    expect({ ...data, basics: { label: "", summary: "", ...data.basics } }).toMatchObject(expected);
  });
});

describe("a very long run of marks", () => {
  const run = (mark: string) => mark.repeat(100_000);

  // Without a bound each takes from several seconds to minutes. A busy computer needs well under one.
  it.each<[string, () => unknown]>([
    ["in an entry", () => parseResume(`Jane Doe\n\nCertifications\nFirst Aid ${run("-")} 2021`)],
    ["in the header", () => parseResume(`Jane Doe\nNurse ${run("–")} Leeds\njane@example.com`)],
    ["in a heading", () => headingSection(`Skills ${run("((")}`)],
    ["in a link", () => formatDisplayUrl(`https://a.example/${run("//")}a`)],
  ])("%s doesn't hold the import up", async (_, read) => {
    const started = performance.now();
    await read();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("keeps the words around it", async () => {
    const { data } = await parseResume(`Jane Doe\n\nSkills\nLean ${run(".")} Excel, SAP`);
    const [first, second] = data.skills?.[0]?.keywords ?? [];
    expect(first).toMatch(/^Lean \.+ Excel$/);
    expect(second).toBe("SAP");
  });
});
