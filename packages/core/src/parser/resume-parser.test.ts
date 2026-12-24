import { describe, expect, it } from "vitest";
import { parseResume } from "./resume-parser.ts";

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
    expect(result.data.skills?.length).toBeGreaterThan(3);
    const skillNames = result.data.skills?.map((s) => s.name);
    expect(skillNames).toContain("TypeScript");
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
    expect(result.data.skills?.map((skill) => skill.name)).toEqual([
      "TypeScript",
      "SolidJS",
      "PostgreSQL",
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
    expect(result.data.skills?.map((skill) => skill.name)).toEqual([
      "TypeScript",
      "SolidJS",
      "PostgreSQL",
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
    expect(result.data.skills?.map((skill) => skill.name)).toEqual(
      expect.arrayContaining(["TypeScript", "Go"])
    );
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
      { name: "Designing and running large scale usability research programmes" },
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
        position: "Senior Engineer · Berlin",
        startDate: "Mar 2022",
        summary: "Series B fintech.",
        highlights: [{ text: "Cut checkout latency by 40 percent." }],
      },
      { name: "Globex", position: "Engineer" },
    ]);
  });

  const sectionOf = async (heading: string, body: string) =>
    (await parseResume(`Maya Fernandes\nmaya@example.com\n\n${heading}\n${body}\n`)).data;

  it("keeps a city beside the company out of the role", async () => {
    const data = await sectionOf(
      "Experience",
      "Northwind Analytics | Boston, MA\nSenior Data Analyst | June 2021 – Present\n- Cut churn"
    );

    expect(data.work).toMatchObject([
      {
        name: "Northwind Analytics",
        position: "Senior Data Analyst",
        location: "Boston, MA",
        summary: "",
      },
    ]);
  });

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

  it("doesn't run a phone number on into the next line", async () => {
    const { data } = await parseResume(
      "Asha Rao\n+91 98450 12345\n12 High Street, Leeds\nasha@example.com\n"
    );

    expect(data.basics).toMatchObject({
      phone: "+91 98450 12345",
      location: { address: "12 High Street, Leeds" },
    });
    expect(data.basics.summary).toBeUndefined();
  });

  it("reads a labelled phone number as the phone, not an address", async () => {
    const { data } = await parseResume("Maya Fernandes\nContact: +91 98765 43210\n");

    expect(data.basics).toMatchObject({ label: "", phone: "+91 98765 43210", location: {} });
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

  it("keeps dates with the job below them when they sit above the title", async () => {
    const data = await sectionOf(
      "Experience",
      "Mar 2022 - Present\nSenior Engineer\nAcme Corp\nJan 2018 - Mar 2021\nEngineer\nGlobex"
    );

    expect(data.work).toMatchObject([
      { name: "Senior Engineer", position: "Acme Corp", startDate: "Mar 2022" },
      { name: "Engineer", position: "Globex", startDate: "Jan 2018", endDate: "Mar 2021" },
    ]);
  });

  it.each([
    "+91 98765 43210 | 9876543210",
    "9876543210",
    "Mobile: 9876543210",
    "12 High St, Leeds",
    "221B Baker Street, London NW1 6XE",
    "Rua Augusta 12, 1100-053 Lisboa",
  ])("doesn't make “%s” the headline", async (line) => {
    const { data } = await parseResume(`Maya Fernandes\n${line}\nmaya@example.com\n`);

    expect(data.basics.label).toBe("");
    expect(JSON.stringify(data.basics)).toContain(line.split(/ \| |: /).at(-1));
  });
});
