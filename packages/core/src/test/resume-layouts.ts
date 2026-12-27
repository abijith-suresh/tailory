import type { ResumeSchema } from "../types/resume.ts";

/**
 * The layouts people give a resume, as the text that Word and PDF import hand to the parser.
 * "\t" is a tab: " | " from a Word file, and a space from a PDF. Each reading is written as one
 * line per entry: "Company / Role @ Place, 2019 – Present, 2 bullets".
 */
export interface Sample {
  layout: string;
  text: string;
  expected: Record<string, unknown>;
}

const line = (names: (string | undefined)[], place?: string, start?: string, end?: string) =>
  [
    names.filter(Boolean).join(" / ") + (place ? ` @ ${place}` : ""),
    [start, end].filter(Boolean).join(" – "),
  ]
    .filter(Boolean)
    .join(", ");

const bullets = ({ highlights = [] }: { highlights?: unknown[] }) =>
  highlights.length ? `, ${highlights.length} bullet${highlights.length > 1 ? "s" : ""}` : "";

/** What a resume says, in the form `expected` is written in. */
export function outline({ basics, ...data }: ResumeSchema) {
  const { city, region, countryCode } = basics.location ?? {};
  return {
    name: basics.name,
    label: basics.label,
    email: basics.email,
    phone: basics.phone,
    city: [city, region, countryCode].filter(Boolean).join(", "),
    about: basics.summary,
    work: data.work?.map(
      (job) =>
        line([job.name, job.position], job.location, job.startDate, job.endDate) + bullets(job)
    ),
    notes: data.work?.map((job) => job.summary).filter(Boolean),
    education: data.education?.map((entry) =>
      line([entry.institution, entry.studyType], entry.score, entry.startDate, entry.endDate)
    ),
    volunteer: data.volunteer?.map(
      (post) =>
        line([post.organization, post.position], "", post.startDate, post.endDate) + bullets(post)
    ),
    projects: data.projects?.map(
      (entry) =>
        line([entry.name, entry.description], entry.url, entry.startDate, entry.endDate) +
        bullets(entry)
    ),
    awards: data.awards?.map((entry) => line([entry.title, entry.awarder], "", entry.date)),
    publications: data.publications?.map((entry) =>
      line([entry.name, entry.publisher], entry.url, entry.releaseDate)
    ),
    certificates: data.certificates?.map((entry) =>
      line([entry.name, entry.issuer], "", entry.date)
    ),
    references: data.references?.map((entry) => line([entry.name, entry.reference])),
  };
}

// ─── Every person in every layout ──────────────────────────────────────────

interface Job {
  company: string;
  role: string;
  place: string;
  start: string;
  end: string;
  did: string[];
}

interface Person {
  name: string;
  label: string;
  email: string;
  phone: string;
  city: string;
  jobs: Job[];
  schools: { school: string; degree: string; start: string; end: string }[];
}

const job = (names: string, dates: string, ...did: string[]): Job => {
  const [company = "", role = "", place = ""] = names.split(" / ");
  const [start = "", end = ""] = dates.split(" – ");
  return { company, role, place, start, end, did };
};
const degree = (names: string, dates: string) => {
  const [school = "", degree = ""] = names.split(" / ");
  const [start = "", end = ""] = dates.split(" – ");
  return { school, degree, start, end };
};

const PEOPLE: Person[] = [
  {
    name: "Maya Fernandes",
    label: "Senior Software Engineer",
    email: "maya@example.com",
    phone: "+44 20 7946 0958",
    city: "London, UK",
    jobs: [
      job(
        "Northwind Ltd / Senior Engineer / London, UK",
        "Mar 2021 – Present",
        "Cut checkout latency by 40 percent",
        "Led a team of six engineers"
      ),
      job(
        "Contoso / Software Engineer / Leeds, UK",
        "Jun 2017 – Feb 2021",
        "Built the design system",
        "Shipped the first mobile app"
      ),
      job(
        "Globex / Junior Developer / Leeds, UK",
        "2015 – 2017",
        "Fixed bugs in the billing service"
      ),
    ],
    schools: [
      degree("University of Porto / MSc Computer Science", "2013 – 2015"),
      degree("University of Lisbon / BSc Mathematics", "2010 – 2013"),
    ],
  },
  {
    name: "Daniel Okafor",
    label: "Registered Nurse",
    email: "d.okafor@example.org",
    phone: "(555) 123-4567",
    city: "Austin, TX",
    jobs: [
      job(
        "St. David's Medical Center / Charge Nurse, ICU / Austin, TX",
        "January 2020 – Present",
        "Supervise 12 nurses across two units",
        "Reduced falls by 18% in 2022"
      ),
      job(
        "Dell Children's Hospital / Staff Nurse / Austin, TX",
        "August 2016 – December 2019",
        "Cared for up to 6 patients per shift",
        "Trained new graduates on charting in Epic"
      ),
    ],
    schools: [degree("Texas State University / Bachelor of Science in Nursing", "2012 – 2016")],
  },
  {
    name: "Priya Raghunathan",
    label: "Chartered Accountant",
    email: "priya.r@example.in",
    phone: "+91 98765 43210",
    city: "Chennai, India",
    jobs: [
      job(
        "Tata Consultancy Services / Finance Manager / Chennai, India",
        "04/2019 – Present",
        "Closed the books for 14 entities each month",
        "Audited vendor payments worth INR 40 crore"
      ),
      job(
        "Deloitte / Audit Associate / Mumbai, India",
        "07/2015 – 03/2019",
        "Led statutory audits for retail clients"
      ),
    ],
    schools: [degree("Anna University / B.Com Accounting", "2012 – 2015")],
  },
  {
    name: "Lukas Schneider",
    label: "Mechanical Engineer",
    email: "lukas@example.de",
    phone: "+49 170 1234567",
    city: "Munich, Germany",
    jobs: [
      job(
        "Siemens AG / Design Engineer / Munich, Germany",
        "01.2018 – 06.2023",
        "Designed turbine housings in SolidWorks",
        "Wrote test plans for new parts"
      ),
      job(
        "Bosch / Intern / Stuttgart, Germany",
        "09.2017 – 12.2017",
        "Measured tolerances on the shop floor"
      ),
    ],
    schools: [
      degree("Technical University of Munich / M.Sc. Mechanical Engineering", "2015 – 2017"),
      degree("RWTH Aachen / B.Sc. Mechanical Engineering", "2012 – 2015"),
    ],
  },
];

type Style<T> = Record<string, (value: T) => string>;

const city = (person: Person) => person.city.split(",")[0];
const HEADERS: Style<Person> = {
  "headline, then contacts": (p) => `${p.name}\n${p.label}\n${p.email} | ${p.phone} | ${p.city}`,
  "contacts, then headline": (p) => `${p.name}\n${p.email} | ${p.phone} | ${p.city}\n${p.label}`,
  "headline beside contacts": (p) => `${p.name}\n${p.label} | ${p.city} | ${p.email} | ${p.phone}`,
  "city alone, then headline": (p) => `${p.name}\n${city(p)} | ${p.phone} | ${p.email}\n${p.label}`,
  "labelled contacts": (p) =>
    `${p.name}\n${p.label}\nEmail: ${p.email}\nPhone: ${p.phone}\n${p.city}`,
  "short labels": (p) => `${p.name}\nT: ${p.phone} E: ${p.email}\n${p.city}\n${p.label}`,
  "contacts between dots": (p) => `${p.name}\n${p.label}\n${city(p)} • ${p.phone} • ${p.email}`,
  "contacts at the right": (p) => `${p.name}\t${p.email}\n${p.label}\t${p.phone}`,
  "a line each": (p) => `${p.name}\n${p.phone} | ${p.email}\n${p.city}\n${p.label}`,
  "contacts without marks": (p) => `${p.name}\n${p.city} ${p.phone} ${p.email}\n${p.label}`,
  "headline beside name": (p) => `${p.name} | ${p.label}\n${p.email} | ${p.phone}`,
};

const dates = ({ start, end }: { start: string; end: string }) => `${start} – ${end}`;
const list = ({ did }: Job) => did.map((item) => `\n• ${item}`).join("");
const JOBS: Style<Job> = {
  "company / role, dates": (j) => `${j.company}\n${j.role}\t${dates(j)}${list(j)}`,
  "company, dates / role": (j) => `${j.company}\t${dates(j)}\n${j.role}${list(j)}`,
  "company, place / role, dates": (j) =>
    `${j.company}\t${j.place}\n${j.role}\t${dates(j)}${list(j)}`,
  "company, dates / role, place": (j) =>
    `${j.company}\t${dates(j)}\n${j.role}\t${j.place}${list(j)}`,
  "role — company, dates": (j) => `${j.role} — ${j.company}\t${dates(j)}${list(j)}`,
  "role — company / dates": (j) => `${j.role} — ${j.company}\n${dates(j)}${list(j)}`,
  "role - company / dates": (j) => `${j.role} - ${j.company}\n${dates(j)}${list(j)}`,
  "role — company / dates, place": (j) =>
    `${j.role} — ${j.company}\n${dates(j)} | ${j.place}${list(j)}`,
  "role | company | dates": (j) => `${j.role} | ${j.company} | ${dates(j)}${list(j)}`,
  "company / role / dates": (j) => `${j.company}\n${j.role}\n${dates(j)}${list(j)}`,
  "company / role / place / dates": (j) =>
    `${j.company}\n${j.role}\n${j.place}\n${dates(j)}${list(j)}`,
  "company / place / role / dates": (j) =>
    `${j.company}\n${j.place}\n${j.role}\n${dates(j)}${list(j)}`,
  "dates / company / role": (j) => `${dates(j)}\n${j.company}\n${j.role}${list(j)}`,
  "dates, company / role": (j) => `${dates(j)}\t${j.company}\n${j.role}${list(j)}`,
  "dates, role — company": (j) => `${dates(j)}\t${j.role} — ${j.company}${list(j)}`,
  "company - place / role, dates": (j) =>
    `${j.company} - ${j.place}\n${j.role}\t${dates(j)}${list(j)}`,
  "company / role (dates)": (j) => `${j.company}\n${j.role} (${dates(j)})${list(j)}`,
  "company / role | place | dates": (j) =>
    `${j.company}\n${j.role} | ${j.place} | ${dates(j)}${list(j)}`,
  "start to end": (j) => `${j.company}\n${j.role}\t${j.start} to ${j.end}${list(j)}`,
  "hyphen bullets": (j) =>
    `${j.company}\n${j.role}\t${j.start}-${j.end}${list(j).replaceAll("•", "-")}`,
  "space above bullets": (j) => `${j.company}\n${j.role}\t${dates(j)}\n${list(j)}`,
  "a paragraph": (j) => `${j.company}\n${j.role}\t${dates(j)}\n${j.did.join(". ")}.`,
  "a paragraph and bullets": (j) =>
    `${j.company}\n${j.role}\t${dates(j)}\nWorked in a busy team that looked after customers across the region.${list(j)}`,
  "no text": (j) => `${j.company}\n${j.role}\t${dates(j)}`,
  "company | role | dates": (j) => `${j.company} | ${j.role} | ${dates(j)}${list(j)}`,
  "company — role, dates": (j) => `${j.company} — ${j.role}\t${dates(j)}${list(j)}`,
  "company, role / dates": (j) => `${j.company}, ${j.role}\n${dates(j)}${list(j)}`,
  "role at company / dates": (j) => `${j.role} at ${j.company}\n${dates(j)}${list(j)}`,
  "role @ company, dates": (j) => `${j.role} @ ${j.company}\t${dates(j)}${list(j)}`,
  "role, company / dates, place": (j) =>
    `${j.role}, ${j.company}\n${dates(j)} | ${j.place}${list(j)}`,
  "company, city / role, dates": (j) =>
    `${j.company}, ${j.place}\n${j.role}\t${dates(j)}${list(j)}`,
  "company, city / role, dates, no text": (j) => `${j.company}, ${j.place}\n${j.role}\t${dates(j)}`,
  "company, city / role, dates, a sentence": (j) =>
    `${j.company}, ${j.place}\n${j.role}\t${dates(j)}\n${j.did[0]} for the team.`,
  "role, company / dates": (j) => `${j.role}, ${j.company}\n${dates(j)}${list(j)}`,
  "role, company / dates, no text": (j) => `${j.role}, ${j.company}\n${dates(j)}`,
  "role, company, dates, no text": (j) => `${j.role}, ${j.company}\t${dates(j)}`,
};

type School = Person["schools"][number];
const SCHOOLS: Style<School> = {
  "school / degree, dates": (s) => `${s.school}\n${s.degree}\t${dates(s)}`,
  "school, dates / degree": (s) => `${s.school}\t${dates(s)}\n${s.degree}`,
  "school / degree / dates": (s) => `${s.school}\n${s.degree}\n${dates(s)}`,
  "bulleted degree / school / dates": (s) => `• ${s.degree}\n${s.school}\n${dates(s)}`,
  "bulleted degree / school, dates": (s) => `• ${s.degree}\n${s.school}\t${dates(s)}`,
  "dates / school / degree": (s) => `${dates(s)}\n${s.school}\n${s.degree}`,
};

/** A place shows where its own column or line does. A PDF loses the tab in front of it. */
function expectedJob(layout: string, form: Form, j: Job): string {
  const tabbed = form === "pdf" && /company, place|role, place/.test(layout);
  const place = /place|city/.test(layout) && !tabbed ? j.place : "";
  const company =
    tabbed && layout.startsWith("company, place") ? `${j.company} ${j.place}` : j.company;
  const role = tabbed && layout.endsWith("role, place") ? `${j.role} ${j.place}` : j.role;
  const count = /a paragraph$|a sentence|no text/.test(layout)
    ? ""
    : bullets({ highlights: j.did });
  return line([company, role], place, j.start, j.end) + count;
}

export type Form = "word" | "pdf";
/** Text as import passes it on. */
const as = (form: Form, text: string) => text.replaceAll("\t", form === "word" ? " | " : " ");

function generated(form: Form): Sample[] {
  return PEOPLE.flatMap((person): Sample[] => {
    const { name, label, email, phone, jobs, schools } = person;
    const sample = (layout: string, text: string, expected: Sample["expected"]) => ({
      layout,
      text: as(form, text),
      expected,
    });
    const gaps = ["\n", "\n\n"];
    const top = `${name}\n${label}\n${email}\n\n`;
    const work = Object.entries(JOBS).flatMap(([layout, write]) =>
      gaps.map((gap) =>
        sample(`job: ${layout}`, `${top}Experience\n${jobs.map(write).join(gap)}\n\nSkills\nGo`, {
          work: jobs.map((j) => expectedJob(layout, form, j)),
        })
      )
    );

    return [
      ...Object.entries(HEADERS).map(([layout, write]) =>
        sample(
          `header: ${layout}`,
          `${write(person)}\n\nExperience\nNorthwind\nAnalyst\t2019 – 2021`,
          {
            name,
            label,
            email,
            phone,
          }
        )
      ),
      ...work,
      ...Object.entries(SCHOOLS).flatMap(([layout, write]) =>
        gaps.map((gap) =>
          sample(
            `degree: ${layout}`,
            `${top}Education\n${schools.map(write).join(gap)}\n\nSkills\nGo`,
            {
              education: schools.map((s) => line([s.school, s.degree], "", s.start, s.end)),
            }
          )
        )
      ),
    ];
  });
}

// ─── Single layouts ────────────────────────────────────────────────────────

const TOP = "Maya Fernandes\nAnalyst\nmaya@x.com\n\n";
const JOB = "\n\nExperience\nNorthwind\nAnalyst\t2019 – Present";

/** Header text and what it says. Each stands above one job. */
const HEADER_CASES: [string, Sample["expected"]][] = [
  [
    "Maya Fernandes\nHauptstraße 5, 10115 Berlin\nmaya@x.com\nProject Manager",
    { label: "Project Manager", about: "Hauptstraße 5, 10115 Berlin" },
  ],
  [
    "\f\n# Contact\nPorto, Portugal\nmaya@x.com\n\f\nMaya Fernandes\nProject Manager",
    {
      name: "Maya Fernandes",
      label: "Project Manager",
      email: "maya@x.com",
      city: "Porto, Portugal",
    },
  ],
  [
    "Jane Doe, RN, BSN\nDallas, TX | (214) 555-0199 | jane@x.com",
    { name: "Jane Doe, RN, BSN", city: "Dallas, TX" },
  ],
  ["Jane Doe, PhD\njane@x.com", { name: "Jane Doe, PhD", label: "", city: "" }],
  [
    "Jane Doe, CPA\nSenior Accountant\njane@x.com",
    { name: "Jane Doe, CPA", label: "Senior Accountant" },
  ],
  [
    "Maya Fernandes\nWriter, Editor, Producer\nmaya@x.com",
    { label: "Writer, Editor, Producer", city: "" },
  ],
  [
    "Maya Fernandes\nWriter, Editor\nLondon, UK | maya@x.com",
    { label: "Writer, Editor", city: "London, GB" },
  ],
  [
    "Maya Fernandes\nProject Manager\nLagos, Lagos State, Nigeria\nmaya@x.com",
    { label: "Project Manager", city: "Lagos, Lagos State, Nigeria" },
  ],
  [
    "Maya Fernandes\nLondon, England\nProject Manager\nmaya@x.com",
    { label: "Project Manager", city: "London, England" },
  ],
  [
    "Maya Fernandes\nLondon | maya@x.com | +44 20 7946 0958\nProject Manager",
    { label: "Project Manager", city: "London" },
  ],
  [
    "Maya Fernandes\nmaya@x.com 020 7946 0958 London\nProject Manager",
    { label: "Project Manager", city: "London", phone: "020 7946 0958" },
  ],
  [
    "Maya Fernandes\nSan Francisco, CA (555) 123-4567 maya@x.com linkedin.com/in/maya\nProject Manager",
    { label: "Project Manager", city: "San Francisco, CA", phone: "(555) 123-4567" },
  ],
  [
    "Maya Fernandes\nTel. 020 7946 0958\nProject Manager",
    { label: "Project Manager", phone: "020 7946 0958", about: "" },
  ],
  [
    "Maya Fernandes\nMobil: +49 170 1234567\nE-Mail: maya@x.com\nProjektleiterin",
    { label: "Projektleiterin", phone: "+49 170 1234567", about: "" },
  ],
  [
    "Maya Fernandes\nmaya@x.co.uk | 07700 900123\nProject Manager",
    { label: "Project Manager", email: "maya@x.co.uk", phone: "07700 900123", about: "" },
  ],
  [
    "Maya Fernandes\nAddress: 12 High Street, London\nProject Manager\nmaya@x.com",
    { label: "Project Manager", about: "Address: 12 High Street, London" },
  ],
  [
    "Maya Fernandes\nDate of birth: 12 March 1990\nProject Manager\nmaya@x.com",
    { label: "Project Manager", about: "Date of birth: 12 March 1990" },
  ],
  [
    "CURRICULUM VITAE\nMaya Fernandes\nAnalyst\nmaya@x.com",
    { name: "Maya Fernandes", label: "Analyst" },
  ],
  [
    "Maya Fernandes\nPROJECT MANAGER\nmaya@x.com",
    { name: "Maya Fernandes", label: "PROJECT MANAGER" },
  ],
  [
    "Maya Fernandes\n(she/her)\nProject Manager\nDallas, TX 75201\nmaya@x.com",
    { label: "Project Manager", city: "Dallas, TX 75201", about: "(she/her)" },
  ],
  [
    "Maya Fernandes\t07700 900123\nBristol, UK\tmaya@x.com",
    { name: "Maya Fernandes", label: "", phone: "07700 900123" },
  ],
  [
    "Maya Fernandes\nEmail: maya@x.com | Address: Bristol | Nationality: British",
    { label: "", city: "Bristol", about: "Nationality: British" },
  ],
];

/** A section under one heading, and its entries. */
const SECTION_CASES: [heading: string, body: string, expected: Sample["expected"]][] = [
  [
    "Experience",
    "Northwind | Analyst | 2019 – Present\n• Ran a\nContoso | Clerk | 2015 – 2019\n• Ran b",
    {
      work: [
        "Northwind / Analyst, 2019 – Present, 1 bullet",
        "Contoso / Clerk, 2015 – 2019, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Backend Developer @ Feedzai\n2019 – Present\nMarketing Intern, Barilla\n2015 – 2019",
    {
      work: [
        "Feedzai / Backend Developer, 2019 – Present",
        "Barilla / Marketing Intern, 2015 – 2019",
      ],
    },
  ],
  [
    "Experience",
    "Nurse, Intensive Care\t2019 – Present\nHarborview Hospital, Portland, OR\nCarer\t2015 – 2019\nWillow Homes, Salem, OR",
    {
      work: [
        "Harborview Hospital / Nurse, Intensive Care @ Portland, OR, 2019 – Present",
        "Willow Homes / Carer @ Salem, OR, 2015 – 2019",
      ],
    },
  ],
  [
    "Education",
    "University of Bath\nBSc Physics\tExpected July 2025",
    { education: ["University of Bath / BSc Physics, Expected July 2025"] },
  ],
  [
    "Publications",
    "Nwosu, A., de Wit, H. and Bello, T. (2022). Carbon in the outer delta. Marine Geology.\nNwosu, A. (2020). Peat loss. Earth Surface Processes.",
    {
      publications: [
        "Carbon in the outer delta / Marine Geology, 2022",
        "Peat loss / Earth Surface Processes, 2020",
      ],
    },
  ],
  [
    "Licenses and Certifications",
    "Critical Care Nurse\nAssociation of Critical-Care Nurses, 2018\nAdvanced Life Support\nHeart Association, 2023",
    {
      certificates: [
        "Critical Care Nurse / Association of Critical-Care Nurses, 2018",
        "Advanced Life Support / Heart Association, 2023",
      ],
    },
  ],
  [
    "Relevant Research Experience",
    "Northwind\nAnalyst\t2019 – Present\n\nBoard Positions\nRed Cross\nTreasurer\t2015 – 2017",
    {
      work: ["Northwind / Analyst, 2019 – Present"],
      volunteer: ["Red Cross / Treasurer, 2015 – 2017"],
    },
  ],
  [
    "Experience",
    "Northwind\nAnalyst\t2019 – Present\n\n# Beyond Work\nRed Cross\nDriver, 2015 – 2017\n\n# My Values\nCare for people.",
    {
      work: ["Northwind / Analyst, 2019 – Present"],
      about: "Beyond Work\nRed Cross\nDriver, 2015 – 2017\nMy Values\nCare for people.",
    },
  ],
  [
    "Experience",
    "June 2021 – Present\nNorthwind\nAnalyst\n• Did a\nContoso\nClerk\t2015 – 2017\n• Did c",
    {
      work: [
        "Northwind / Analyst, June 2021 – Present, 1 bullet",
        "Contoso / Clerk, 2015 – 2017, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind, London\nSenior Analyst\t2021 – Present\n• Ran a\nAnalyst\t2019 – 2021\n• Ran b\nContoso, Leeds\nClerk\t2015 – 2019\n• c",
    {
      work: [
        "Northwind, London / Senior Analyst, 2021 – Present, 1 bullet",
        "Northwind, London / Analyst, 2019 – 2021, 1 bullet",
        "Contoso, Leeds / Clerk, 2015 – 2019, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind\nAnalyst\t2019 – Present\nA retail group with 40 stores\n• Ran a\nEnvironment: SQL, Python\nContoso\nClerk\t2015 – 2019\nPaper supplier\n• Kept b",
    {
      work: [
        "Northwind / Analyst, 2019 – Present, 1 bullet",
        "Contoso / Clerk, 2015 – 2019, 1 bullet",
      ],
      notes: ["A retail group with 40 stores\nEnvironment: SQL, Python", "Paper supplier"],
    },
  ],
  [
    "Experience",
    "eBay\nAnalyst\t2019 – Present\n• a\nadidas\nClerk\t2015 – 2019\n• b\n7-Eleven\nIntern\t2014 – 2015\n• c",
    {
      work: [
        "eBay / Analyst, 2019 – Present, 1 bullet",
        "adidas / Clerk, 2015 – 2019, 1 bullet",
        "7-Eleven / Intern, 2014 – 2015, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind\nAnalyst\nJanuary 2019 - Present (4 years 2 months)\nLeeds, United Kingdom\nRan the weekly numbers for the sales team.\n\nContoso\nClerk\nMarch 2015 - December 2018 (3 years 10 months)\nLeeds, United Kingdom",
    {
      work: [
        "Northwind / Analyst @ Leeds, United Kingdom, January 2019 – Present",
        "Contoso / Clerk @ Leeds, United Kingdom, March 2015 – December 2018",
      ],
    },
  ],
  [
    "Experience",
    "Northwind\nAnalyst\t2019 – Present\n• Launched the new reporting platform for all customers across\nEurope and the Middle East, May 2021\nContoso\nClerk\t2015 – 2017\n• Did c",
    {
      work: [
        "Northwind / Analyst, 2019 – Present, 1 bullet",
        "Contoso / Clerk, 2015 – 2017, 1 bullet",
      ],
    },
  ],
  [
    "Education",
    "• MSc Data\nUniversity of Porto\t2017\n\n• BSc Maths\nUniversity of Lisbon\t2015",
    {
      education: ["University of Porto / MSc Data, 2017", "University of Lisbon / BSc Maths, 2015"],
    },
  ],
  [
    "Education",
    "Kendriya Vidyalaya\nClass XII\t2014\n92%\nABC College\nB.Com\t2017\n78%",
    { education: ["Kendriya Vidyalaya / Class XII, 2014", "ABC College / B.Com, 2017"] },
  ],
  [
    "Education",
    "University of Porto\nMSc Data\nUniversity of Lisbon\nBSc Maths",
    { education: ["University of Porto / MSc Data", "University of Lisbon / BSc Maths"] },
  ],
  [
    "Awards",
    "• Employee of the Year, Northwind, 2021\n• Sales Star, Contoso, 2019",
    { awards: ["Employee of the Year / Northwind, 2021", "Sales Star / Contoso, 2019"] },
  ],
  [
    "Awards",
    "• Best Paper Award at ICML 2021.\n• Ranked first of 120 students.",
    { awards: ["Best Paper Award at ICML, 2021", "Ranked first of 120 students."] },
  ],
  [
    "Awards",
    "Employee of the Year\t2021\nNorthwind\nSales Star\t2019\nContoso",
    { awards: ["Employee of the Year / Northwind, 2021", "Sales Star / Contoso, 2019"] },
  ],
  [
    "Publications",
    "• Rossi E, Bianchi M. Quantum noise. Physical Review A, 2021.\n• Rossi E. Thermal limits. Nature Physics, 2020.",
    {
      publications: [
        "Quantum noise / Physical Review A, 2021",
        "Thermal limits / Nature Physics, 2020",
      ],
    },
  ],
  [
    "Publications",
    "Rossi, E. (2021). Quantum noise in small systems. Physical Review A.\nRossi, E. (2020). Thermal limits. Nature Physics.",
    {
      publications: [
        "Quantum noise in small systems / Physical Review A, 2021",
        "Thermal limits / Nature Physics, 2020",
      ],
    },
  ],
  [
    "Projects",
    "• Tailor App: a tool for resumes.\n• Weather Bot: tells you the weather.",
    { projects: ["Tailor App: a tool for resumes.", "Weather Bot: tells you the weather."] },
  ],
  [
    "Projects",
    "Tailor App\nReact, Node\nWeather Bot\nPython, Flask",
    { projects: ["Tailor App / React, Node", "Weather Bot / Python, Flask"] },
  ],
  [
    "Volunteering",
    "• Driver for the Red Cross.\n• Cook at the food bank.",
    { volunteer: ["Driver for the Red Cross.", "Cook at the food bank."] },
  ],
  [
    "Volunteering",
    "Driver, Red Cross, 2015 – 2017\nCook, Food Bank, 2013 – 2014",
    { volunteer: ["Red Cross / Driver, 2015 – 2017", "Food Bank / Cook, 2013 – 2014"] },
  ],
  [
    "Experience",
    "I have worked on roads and bridges for ten years.\n\nNorthwind\nEngineer\t2018 – Present\n• a\n\nContoso\nIntern\t2014 – 2015\n• b",
    {
      work: [
        "",
        "Northwind / Engineer, 2018 – Present, 1 bullet",
        "Contoso / Intern, 2014 – 2015, 1 bullet",
      ],
      notes: ["I have worked on roads and bridges for ten years."],
    },
  ],
  [
    "Experience",
    "Role: Engineer\nCompany: Northwind\nDuration: 2018 – Present\n• a\n\nRole: Intern\nCompany: Contoso\nDuration: 2014 – 2015\n• b",
    {
      work: [
        "Northwind / Engineer, 2018 – Present, 1 bullet",
        "Contoso / Intern, 2014 – 2015, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind\nLocation: Bristol\nEngineer, 2018 – Present\n• a\n\nContoso\nLocation: Bristol\nIntern, 2014 – 2015\n• b",
    {
      work: [
        "Northwind / Engineer, 2018 – Present, 1 bullet",
        "Contoso / Intern, 2014 – 2015, 1 bullet",
      ],
      notes: ["Location: Bristol", "Location: Bristol"],
    },
  ],
  [
    "Experience",
    "Engineer — Northwind\nMar 2018 – Present · 6 yrs\nBristol, England, United Kingdom\n• a\nIntern — Contoso\nJun 2014 – May 2015 · 1 yr\nBristol, England, United Kingdom\n• b",
    {
      work: [
        "Northwind / Engineer @ Bristol, England, United Kingdom, Mar 2018 – Present, 1 bullet",
        "Contoso / Intern @ Bristol, England, United Kingdom, Jun 2014 – May 2015, 1 bullet",
      ],
      notes: ["6 yrs", "1 yr"],
    },
  ],
  [
    "Experience",
    "Northwind Group International Holdings Limited, Bristol and Cardiff, United Kingdom\nSenior Civil Engineer and Deputy Head of Bridges for the South West Region\n2018 – Present\n• a\nContoso\nIntern\n2014 – 2015\n• b",
    {
      work: [
        "Northwind Group International Holdings Limited / Senior Civil Engineer and Deputy Head of Bridges for the South West Region @ Bristol and Cardiff, United Kingdom, 2018 – Present, 1 bullet",
        "Contoso / Intern, 2014 – 2015, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind, Bristol\nEngineer, 2018 – Present\no Ran a site\no Checked drawings\nContoso, Bristol\nIntern, 2014 – 2015\no Filed reports",
    {
      work: [
        "Northwind, Bristol / Engineer, 2018 – Present, 2 bullets",
        "Contoso, Bristol / Intern, 2014 – 2015, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "• Northwind, Engineer (2018 – Present)\n- Ran a site\n- Checked drawings\n• Contoso, Intern (2014 – 2015)\n- Filed reports",
    {
      work: [
        "Northwind / Engineer, 2018 – Present, 2 bullets",
        "Contoso / Intern, 2014 – 2015, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Dates | 01/2022 – Present\nPosition held | Analyst\nEmployer | Northwind\nMain activities | Plan shifts for 40 pickers\nHit 99.6% accuracy\nDates | 06/2020 – 12/2021\nPosition held | Clerk\nEmployer | Contoso\nMain activities | Picked orders",
    {
      work: [
        "Northwind / Analyst, 01/2022 – Present, 2 bullets",
        "Contoso / Clerk, 06/2020 – 12/2021, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind\nMar 2017 – Present | Analyst\n➢ Ran a\n➢ Ran b\nJan 2012 – Feb 2017 | Clerk\n➢ Did c\n\nContoso\nApr 2006 – Dec 2011 | Intern\n➢ Did d",
    {
      work: [
        "Northwind / Analyst, Mar 2017 – Present, 2 bullets",
        "Northwind / Clerk, Jan 2012 – Feb 2017, 1 bullet",
        "Contoso / Intern, Apr 2006 – Dec 2011, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind | Tring\nAnalyst | 2019 – Present\n• Ran a\nContoso | Wem\nClerk | 2015 – 2019\n• Ran b",
    {
      work: [
        "Northwind / Analyst @ Tring, 2019 – Present, 1 bullet",
        "Contoso / Clerk @ Wem, 2015 – 2019, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Analyst, Harborview Hospital, Tring\n2019 – Present\n• Ran a\nClerk, Contoso, Tring\n2015 – 2019\n• Ran b",
    {
      work: [
        "Harborview Hospital / Analyst @ Tring, 2019 – Present, 1 bullet",
        "Contoso / Clerk @ Tring, 2015 – 2019, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "03/2018 – Present Ledbury, United Kingdom\nAnalyst – Northwind\n• Ran a\n02/2014 – 02/2018 Tring, United Kingdom\nClerk – Contoso\n• Ran b",
    {
      work: [
        "Northwind / Analyst @ Ledbury, United Kingdom, 03/2018 – Present, 1 bullet",
        "Contoso / Clerk @ Tring, United Kingdom, 02/2014 – 02/2018, 1 bullet",
      ],
    },
  ],
  [
    "Experience",
    "Northwind, Boston, MA\nForecasting software for retailers, 300 people.\nAnalyst (Jan 2021 – Present)\n• Ran a\n\nContoso, New York, NY\nPayments company that went public in 2019.\nClerk (Apr 2016 – Dec 2020)\n• Ran b",
    {
      work: [
        "Northwind / Analyst @ Boston, MA, Jan 2021 – Present, 1 bullet",
        "Contoso / Clerk @ New York, NY, Apr 2016 – Dec 2020, 1 bullet",
      ],
    },
  ],
  [
    "Education",
    "Master of Music, Violin Performance, University of Redlands\t2008",
    { education: ["University of Redlands / Master of Music, Violin Performance, 2008"] },
  ],
  [
    "Education",
    "University of Bath\nMaster of Engineering\nGraduated: June 2015",
    { education: ["University of Bath / Master of Engineering, June 2015"] },
  ],
];

const quoted = (text: string) => text.replaceAll("\n", " / ").slice(0, 60);
const single = (form: Form): Sample[] => [
  ...HEADER_CASES.map(([text, expected]) => ({
    layout: `header: ${quoted(text)}`,
    text: as(form, text + JOB),
    expected,
  })),
  ...SECTION_CASES.map(([heading, body, expected]) => ({
    layout: `${heading.toLowerCase()}: ${quoted(body)}`,
    text: as(form, `${TOP}${body.includes("\n# ") ? "# " : ""}${heading}\n${body}`),
    expected,
  })),
];

// ─── Whole resumes ─────────────────────────────────────────────────────────
const RESUMES: Sample[] = [
  {
    layout: "resume: nurse",
    text: `JANE DOE, RN, BSN
Dallas, TX | (214) 555-0199 | jane@x.com

PROFESSIONAL SUMMARY
Compassionate registered nurse with 8 years of experience in critical care. Skilled in
patient assessment and family education.

EXPERIENCE
Parkland Hospital, Dallas, TX
ICU Nurse, 2018 – Present
• Care for critically ill adults in a 24-bed unit
• Precept new graduate nurses, improving
retention by 20%
Baylor Scott & White, Dallas, TX
Staff Nurse, 2015 – 2018
• Managed five patients per shift

EDUCATION
University of Texas at Arlington
Bachelor of Science in Nursing, 2015
GPA: 3.8/4.0

LICENSES
Registered Nurse, Texas Board of Nursing, 2015
BLS, American Heart Association

SKILLS
Epic, IV therapy, Telemetry
Triage`,
    expected: {
      name: "JANE DOE, RN, BSN",
      email: "jane@x.com",
      phone: "(214) 555-0199",
      city: "Dallas, TX",
      about:
        "Compassionate registered nurse with 8 years of experience in critical care. Skilled in patient assessment and family education.",
      work: [
        "Parkland Hospital / ICU Nurse @ Dallas, TX, 2018 – Present, 2 bullets",
        "Baylor Scott & White / Staff Nurse @ Dallas, TX, 2015 – 2018, 1 bullet",
      ],
      education: [
        "University of Texas at Arlington / Bachelor of Science in Nursing @ 3.8/4.0, 2015",
      ],
      certificates: [
        "Registered Nurse / Texas Board of Nursing, 2015",
        "BLS / American Heart Association",
      ],
    },
  },
  {
    layout: "resume: developer",
    text: `Tom Becker
Backend Developer
Berlin, Germany | tom@x.dev | github.com/tbecker | linkedin.com/in/tbecker

Summary
Backend developer who likes small services. Eight years of Go and Python.

Experience
Zalando SE — Berlin, Germany
Senior Backend Developer | Mar 2020 – Present
• Run the pricing service that answers 40k requests per second
• Cut cloud spend by 30%
N26 — Berlin, Germany
Backend Developer | Jan 2017 – Feb 2020
• Built the card-control API

Projects
Pgroll-lite | https://github.com/tbecker/pgroll-lite
A small tool for safe Postgres migrations.
• Used by 300 teams
Dotfiles
My setup, written down.

Education
TU Berlin
MSc Computer Science
2014 – 2016

Skills
Languages: Go, Python, SQL
Infrastructure: Kubernetes, Terraform

Languages
German (native), English (fluent)`,
    expected: {
      name: "Tom Becker",
      label: "Backend Developer",
      email: "tom@x.dev",
      city: "Berlin, DE",
      about: "Backend developer who likes small services. Eight years of Go and Python.",
      work: [
        "Zalando SE / Senior Backend Developer @ Berlin, Germany, Mar 2020 – Present, 2 bullets",
        "N26 / Backend Developer @ Berlin, Germany, Jan 2017 – Feb 2020, 1 bullet",
      ],
      education: ["TU Berlin / MSc Computer Science, 2014 – 2016"],
      projects: [
        "Pgroll-lite / A small tool for safe Postgres migrations. @ https://github.com/tbecker/pgroll-lite, 1 bullet",
        "Dotfiles / My setup, written down.",
      ],
    },
  },
  {
    layout: "resume: LaTeX template",
    text: `Arjun Mehta
arjun@x.com | +91-9876543210 | LinkedIn | GitHub

Education
Indian Institute of Technology, Delhi\tNew Delhi, India
Bachelor of Technology in Computer Science; CGPA: 8.9/10\tJuly 2018 – May 2022
Delhi Public School\tNew Delhi, India
Class XII, CBSE; Percentage: 95.4\t2018

Experience
Google\tBangalore, India
Software Engineer\tJuly 2022 – Present
• Built the ads reporting pipeline in Java
• Reduced latency from 400ms to 120ms
Microsoft\tHyderabad, India
Software Engineering Intern\tMay 2021 – July 2021
• Wrote a VS Code extension

Projects
Chess Engine | C++, Python\tJan 2021 – Apr 2021
• Reached 2100 Elo
Weather App | React, Node.js\t2020
• Served 1,000 users

Technical Skills
Languages: Java, C++, Python
Tools: Git, Docker

Achievements
Ranked 120 in JEE Advanced 2018
ACM ICPC regionalist, 2020`,
    expected: {
      name: "Arjun Mehta",
      email: "arjun@x.com",
      phone: "+91-9876543210",
      projects: [
        "Chess Engine / C++, Python, Jan 2021 – Apr 2021, 1 bullet",
        "Weather App / React, Node.js, 2020, 1 bullet",
      ],
      awards: ["Ranked 120 in JEE Advanced, 2018", "ACM ICPC regionalist, 2020"],
    },
  },
  {
    layout: "resume: student template",
    text: `Jake Ryan
123-456-7890 | jake@su.edu | linkedin.com/in/jake | github.com/jake

Education
Southwestern University\tGeorgetown, TX
Bachelor of Arts in Computer Science, Minor in Business\tAug. 2018 – May 2021
Blinn College\tBryan, TX
Associate's in Liberal Arts\tAug. 2014 – May 2018

Experience
Undergraduate Research Assistant\tJune 2020 – Present
Texas A&M University\tCollege Station, TX
• Developed a REST API using FastAPI and PostgreSQL to store data from learning management systems
• Explored ways to visualize GitHub collaboration in a classroom setting
Information Technology Support Specialist\tSep. 2018 – Present
Southwestern University\tGeorgetown, TX
• Communicate with managers to set up campus computers used on campus

Projects
Gitlytics | Python, Flask, React, PostgreSQL, Docker\tJune 2020 – Present
• Developed a full-stack web application using with Flask serving a REST API with React as the frontend
Simple Paintball | Spigot API, Java, Maven\tMay 2018 – May 2020
• Published plugin to websites gaining 2K+ downloads

Technical Skills
Languages: Java, Python, C/C++, SQL
Frameworks: React, Node.js, Flask`,
    expected: {
      name: "Jake Ryan",
      email: "jake@su.edu",
      phone: "123-456-7890",
      projects: [
        "Gitlytics / Python, Flask, React, PostgreSQL, Docker, June 2020 – Present, 1 bullet",
        "Simple Paintball / Spigot API, Java, Maven, May 2018 – May 2020, 1 bullet",
      ],
    },
  },
  {
    layout: "resume: teacher",
    text: `Fatima Al-Sayed
Primary School Teacher
14 Park Road, Leeds LS1 4AB
07700 900123 | fatima@x.co.uk

Professional Profile
I am a dedicated teacher with a passion for reading.

Employment History
September 2017 – Present
Year 4 Teacher, Beeston Primary School
Planned and taught lessons for a class of 30. Led the reading scheme across the school.
September 2014 – July 2017
Teaching Assistant, Hunslet Academy
Supported pupils with special needs.

Qualifications
PGCE Primary Education, University of Leeds, 2014
BA (Hons) English Literature, University of York, 2013

Hobbies
Hiking, Baking, Chess

References
Available on request`,
    expected: {
      name: "Fatima Al-Sayed",
      label: "Primary School Teacher",
      email: "fatima@x.co.uk",
      phone: "07700 900123",
      about: "14 Park Road, Leeds LS1 4AB\nI am a dedicated teacher with a passion for reading.",
      work: [
        "Beeston Primary School / Year 4 Teacher, September 2017 – Present",
        "Hunslet Academy / Teaching Assistant, September 2014 – July 2017",
      ],
      notes: [
        "Planned and taught lessons for a class of 30. Led the reading scheme across the school.",
        "Supported pupils with special needs.",
      ],
      education: [
        "University of Leeds / PGCE Primary Education, 2014",
        "University of York / BA (Hons) English Literature, 2013",
      ],
      references: ["Available on request"],
    },
  },
  {
    layout: "resume: academic",
    text: `Dr. Elena Rossi
Postdoctoral Researcher
Department of Physics, University of Bologna
elena.rossi@unibo.it

Education
PhD in Physics, University of Bologna, 2016 – 2020
MSc in Physics, University of Padua, 2014 – 2016

Research
Rossi E., Bianchi M. Quantum noise in small systems. Physical Review A, 2021.
Rossi E. Thermal limits of nanowires. Nature Physics, 2020.

Awards
Best Thesis Award, Italian Physical Society, 2020
Marie Curie Fellowship
European Commission
2021

Languages
Italian: native
English: C1
French: B2`,
    expected: {
      name: "Dr. Elena Rossi",
      label: "Postdoctoral Researcher",
      email: "elena.rossi@unibo.it",
      about: "Department of Physics, University of Bologna",
      education: [
        "University of Bologna / PhD in Physics, 2016 – 2020",
        "University of Padua / MSc in Physics, 2014 – 2016",
      ],
      awards: [
        "Best Thesis Award / Italian Physical Society, 2020",
        "Marie Curie Fellowship / European Commission, 2021",
      ],
      publications: [
        "Quantum noise in small systems / Physical Review A, 2021",
        "Thermal limits of nanowires / Nature Physics, 2020",
      ],
    },
  },
  {
    layout: "resume: sales, with two roles at one company",
    text: `Marcus Lee
Regional Sales Manager
Chicago, IL • 312-555-0147 • marcus@x.com • linkedin.com/in/marcus
Results-driven sales leader with 12 years of experience growing territories in the Midwest.

Areas of Expertise
Account Management • Forecasting • Salesforce • Negotiation

Professional Experience
ACME CORPORATION, Chicago, IL
Regional Sales Manager (2016 – Present)
Lead a team of 14 reps covering six states.
• Grew revenue from $4M to $11M
• Won President's Club in 2018 and 2019
Sales Representative (2012 – 2016)
• Opened 85 new accounts
WIDGET CO., Naperville, IL
Account Executive (2009 – 2012)
• Beat quota 11 quarters in a row

Education
B.S. in Marketing, DePaul University, 2009`,
    expected: {
      name: "Marcus Lee",
      label: "Regional Sales Manager",
      email: "marcus@x.com",
      phone: "312-555-0147",
      city: "Chicago, IL",
      about:
        "Results-driven sales leader with 12 years of experience growing territories in the Midwest.",
      work: [
        "ACME CORPORATION / Regional Sales Manager @ Chicago, IL, 2016 – Present, 2 bullets",
        "ACME CORPORATION / Sales Representative @ Chicago, IL, 2012 – 2016, 1 bullet",
        "WIDGET CO. / Account Executive @ Naperville, IL, 2009 – 2012, 1 bullet",
      ],
      notes: ["Lead a team of 14 reps covering six states."],
      education: ["DePaul University / B.S. in Marketing, 2009"],
    },
  },
  {
    layout: "resume: chef",
    text: `Sofia Martínez
Head Chef
sofia@x.es | +34 612 345 678 | Madrid

Work Experience
Restaurante Lúa, Madrid
Head Chef
2019 - Present
- Run a kitchen of 12
- Earned a Michelin star in 2021
Hotel Ritz, Madrid
Sous Chef
2015 - 2019
- Managed the pastry section

Education
Le Cordon Bleu Madrid
Diplôme de Cuisine
2013 - 2014

Languages
Spanish, English, French`,
    expected: {
      name: "Sofia Martínez",
      label: "Head Chef",
      email: "sofia@x.es",
      phone: "+34 612 345 678",
      city: "Madrid",
      work: [
        "Restaurante Lúa, Madrid / Head Chef, 2019 – Present, 2 bullets",
        "Hotel Ritz, Madrid / Sous Chef, 2015 – 2019, 1 bullet",
      ],
      education: ["Le Cordon Bleu Madrid / Diplôme de Cuisine, 2013 – 2014"],
    },
  },
  {
    layout: "resume: government",
    text: `ROBERT T. HAWKINS
1234 Maple Ave, Apt 5B, Arlington, VA 22201
(703) 555-0123
robert@x.com
U.S. Citizen | Security Clearance: Top Secret

Objective
Program analyst position with the Department of Energy.

Work Experience
Department of Defense, Washington, DC
Program Analyst, GS-12
06/2015 – Present
Hours per week: 40
Supervisor: John Smith, 703-555-9999
• Reviewed contracts worth $30M a year
Department of Commerce, Washington, DC
Management Analyst, GS-9
08/2010 – 06/2015
Hours per week: 40
• Prepared budget reports

Education
George Mason University, Fairfax, VA
MPA, 2010`,
    expected: {
      name: "ROBERT T. HAWKINS",
      label: "U.S. Citizen",
      email: "robert@x.com",
      phone: "(703) 555-0123",
      about:
        "1234 Maple Ave, Apt 5B, Arlington, VA 22201\nSecurity Clearance: Top Secret\nProgram analyst position with the Department of Energy.",
      work: [
        "Department of Defense / Program Analyst, GS-12 @ Washington, DC, 06/2015 – Present, 1 bullet",
        "Department of Commerce / Management Analyst, GS-9 @ Washington, DC, 08/2010 – 06/2015, 1 bullet",
      ],
      notes: ["Hours per week: 40\nSupervisor: John Smith, 703-555-9999", "Hours per week: 40"],
      education: ["George Mason University, Fairfax, VA / MPA, 2010"],
    },
  },
  {
    layout: "resume: designer",
    text: `Noor Haddad
Product Designer
noor.design | noor@x.com | Dubai, UAE

About
I design calm tools for busy people.

Experience
Product Designer, Careem
Dubai — 2021 to now
Redesigned the driver app; support tickets fell by a third.
UX Designer, Noon
Dubai — 2018 to 2021
Set up the design system and trained 20 people on it.

Awards
Dubai Design Award — 2022

Volunteering
Mentor, ADPList
2020 – Present
• Mentored 40 designers`,
    expected: {
      name: "Noor Haddad",
      label: "Product Designer",
      email: "noor@x.com",
      city: "Dubai, UAE",
      about: "I design calm tools for busy people.",
      work: [
        "Careem / Product Designer @ Dubai, 2021 – now",
        "Noon / UX Designer @ Dubai, 2018 – 2021",
      ],
      notes: [
        "Redesigned the driver app; support tickets fell by a third.",
        "Set up the design system and trained 20 people on it.",
      ],
      volunteer: ["ADPList / Mentor, 2020 – Present, 1 bullet"],
      awards: ["Dubai Design Award, 2022"],
    },
  },
  {
    layout: "resume: two roles at one company",
    text: `Olivia Brown
Operations Director
olivia@x.com | 555-222-1111 | Boston, MA

Experience
Wayfair
Boston, MA
Operations Director
Jan 2021 – Present
• Own logistics for the Northeast
Senior Operations Manager
Mar 2018 – Dec 2020
• Opened three warehouses
Staples
Framingham, MA
Operations Analyst
Jul 2014 – Feb 2018
• Built the inventory model

Education
Boston University
BS Business Administration
2010 – 2014`,
    expected: {
      name: "Olivia Brown",
      label: "Operations Director",
      email: "olivia@x.com",
      phone: "555-222-1111",
      city: "Boston, MA",
      work: [
        "Wayfair / Operations Director @ Boston, MA, Jan 2021 – Present, 1 bullet",
        "Wayfair / Senior Operations Manager @ Boston, MA, Mar 2018 – Dec 2020, 1 bullet",
        "Staples / Operations Analyst @ Framingham, MA, Jul 2014 – Feb 2018, 1 bullet",
      ],
      education: ["Boston University / BS Business Administration, 2010 – 2014"],
    },
  },
  {
    layout: "resume: student",
    text: `Kenji Tanaka
Computer Science Student
kenji@x.edu | (206) 555-0100 | Seattle, WA

Education
University of Washington, Seattle, WA
B.S. Computer Science, Expected June 2027
GPA: 3.7
Relevant Coursework: Data Structures, Operating Systems, Databases

Projects
Course Planner
Python, Django
• Helps 500 students plan degrees
Robot Arm (Spring 2025)
• Designed the controller

Experience
Barista, Starbucks
June 2024 – Present
• Served 200 customers a day

Certifications
AWS Certified Cloud Practitioner, Amazon, 2025
Google Data Analytics Certificate - Coursera (2024)

Interests
Climbing, Go (the board game), Photography`,
    expected: {
      name: "Kenji Tanaka",
      label: "Computer Science Student",
      email: "kenji@x.edu",
      phone: "(206) 555-0100",
      city: "Seattle, WA",
      work: ["Starbucks / Barista, June 2024 – Present, 1 bullet"],
      education: [
        "University of Washington, Seattle, WA / B.S. Computer Science @ 3.7, Expected June 2027",
      ],
      projects: ["Course Planner / Python, Django, 1 bullet", "Robot Arm, Spring 2025, 1 bullet"],
      certificates: [
        "AWS Certified Cloud Practitioner / Amazon, 2025",
        "Google Data Analytics Certificate / Coursera, 2024",
      ],
    },
  },
  {
    layout: "resume: lawyer",
    text: `Charlotte Dubois
Avocate / Corporate Lawyer
+33 6 12 34 56 78 | charlotte@x.fr | Paris, France

Experience
Associate, Allen & Overy LLP, Paris
Oct 2018 – Present
• Advise on cross-border M&A (€50M–€2B)
Trainee, Linklaters LLP, Paris
Jan 2017 – Sept 2018
• Drafted share purchase agreements

Education
Université Paris 1 Panthéon-Sorbonne
Master 2 Droit des affaires
2015 – 2016

Languages
French (native), English (C2), German (B1)

Interests
Sailing, opera`,
    expected: {
      name: "Charlotte Dubois",
      label: "Avocate / Corporate Lawyer",
      email: "charlotte@x.fr",
      phone: "+33 6 12 34 56 78",
      city: "Paris, FR",
      work: [
        "Allen & Overy LLP / Associate @ Paris, Oct 2018 – Present, 1 bullet",
        "Linklaters LLP / Trainee @ Paris, Jan 2017 – Sept 2018, 1 bullet",
      ],
      education: [
        "Université Paris 1 Panthéon-Sorbonne / Master 2 Droit des affaires, 2015 – 2016",
      ],
    },
  },
  {
    layout: "resume: product manager",
    text: `Grace Kim
Senior Product Manager
grace@x.com
415-555-0177
San Francisco, CA

Experience
Stripe, Senior Product Manager
San Francisco, CA | May 2020 – Present
• Launched billing in 12 countries
• Partnered with legal, risk and
finance on the rollout
Square, Product Manager
San Francisco, CA | Aug 2016 – Apr 2020
• Grew invoices to 1M sellers

Skills
Roadmaps | SQL | Figma

Certifications
CSPO, Scrum Alliance
PMP, PMI, 2019

References
Ana Silva, VP Product, Stripe
ana@x.com
Joe Park, Director, Square
joe@x.com, 415-555-0000`,
    expected: {
      name: "Grace Kim",
      label: "Senior Product Manager",
      email: "grace@x.com",
      phone: "415-555-0177",
      city: "San Francisco, CA",
      work: [
        "Stripe / Senior Product Manager @ San Francisco, CA, May 2020 – Present, 2 bullets",
        "Square / Product Manager @ San Francisco, CA, Aug 2016 – Apr 2020, 1 bullet",
      ],
      certificates: ["CSPO / Scrum Alliance", "PMP / PMI, 2019"],
      references: [
        "Ana Silva, VP Product / Stripe ana@x.com",
        "Joe Park, Director / Square joe@x.com, 415-555-0000",
      ],
    },
  },
  {
    layout: "resume: electrician",
    text: `Bill O'Connor
Master Electrician
bill@x.com 617-555-0133

Work History
O'Connor Electric, LLC - Owner
2010 - Present
Residential and light commercial wiring.
Local 103 IBEW - Journeyman Electrician
2002 - 2010
Commercial wiring on hospital and lab projects.

Licenses
Master Electrician License MA #A12345, 2010
OSHA 30`,
    expected: {
      name: "Bill O'Connor",
      label: "Master Electrician",
      email: "bill@x.com",
      phone: "617-555-0133",
      notes: [
        "Residential and light commercial wiring.",
        "Commercial wiring on hospital and lab projects.",
      ],
      work: [
        "O'Connor Electric, LLC / Owner, 2010 – Present",
        "Local 103 IBEW / Journeyman Electrician, 2002 – 2010",
      ],
      certificates: ["Master Electrician License MA #A12345, 2010", "OSHA 30"],
    },
  },
  {
    layout: "resume: marketing",
    text: `Hannah Weber
Marketing Manager
hannah@x.de | 0170 1234567 | Hamburg, Germany

Experience
Otto Group, Hamburg
Marketing Manager
01/2019 – 12/2023
• Budget von 2 Mio. Euro verantwortet

Skills
SEO, SEA, Google Ads`,
    expected: {
      name: "Hannah Weber",
      label: "Marketing Manager",
      email: "hannah@x.de",
      phone: "0170 1234567",
      city: "Hamburg, DE",
      work: ["Otto Group, Hamburg / Marketing Manager, 01/2019 – 12/2023, 1 bullet"],
    },
  },
  {
    layout: "resume: data scientist",
    text: `Wei Zhang
Data Scientist
wei@x.com | 650-555-0188 | Palo Alto, CA
https://weizhang.io

Experience
Data Scientist, Meta (Menlo Park, CA)\tFeb 2021 – Present
• Ran 200 A/B tests on Feed ranking
Data Analyst, Yelp (San Francisco, CA)\tJul 2018 – Jan 2021
• Built dashboards for 60 managers

Education
Stanford University\t2016 – 2018
M.S. Statistics
Peking University\t2012 – 2016
B.S. Mathematics

Publications
Uplift at scale, KDD 2020
https://doi.org/10.1/abc
Causal trees in practice, NeurIPS Workshop, December 2019

Skills
Python, R, SQL, Spark (PySpark, MLlib), Airflow`,
    expected: {
      name: "Wei Zhang",
      label: "Data Scientist",
      email: "wei@x.com",
      phone: "650-555-0188",
      city: "Palo Alto, CA",
      work: [
        "Meta (Menlo Park, CA) / Data Scientist, Feb 2021 – Present, 1 bullet",
        "Yelp (San Francisco, CA) / Data Analyst, Jul 2018 – Jan 2021, 1 bullet",
      ],
      education: [
        "Stanford University / M.S. Statistics, 2016 – 2018",
        "Peking University / B.S. Mathematics, 2012 – 2016",
      ],
      publications: [
        "Uplift at scale / KDD @ https://doi.org/10.1/abc, 2020",
        "Causal trees in practice / NeurIPS Workshop, December 2019",
      ],
    },
  },
  {
    layout: "resume: headings inside a job",
    text: `Samuel Adeyemi
Customer Success Lead
Lagos, Nigeria | +234 803 123 4567 | sam@x.ng

Profile
Customer success lead with a background in support.

Employment
Flutterwave
Customer Success Lead
August 2020 - Present
Key achievements:
• Raised NPS from 31 to 58
• Built a team of nine
Responsibilities:
• Handle escalations
Konga
Support Agent
March 2016 - July 2020
• Closed 60 tickets a day`,
    expected: {
      name: "Samuel Adeyemi",
      label: "Customer Success Lead",
      email: "sam@x.ng",
      phone: "+234 803 123 4567",
      city: "Lagos, Nigeria",
      about: "Customer success lead with a background in support.",
      work: [
        "Flutterwave / Customer Success Lead, August 2020 – Present, 3 bullets",
        "Konga / Support Agent, March 2016 – July 2020, 1 bullet",
      ],
      notes: ["Key achievements:\nResponsibilities:"],
    },
  },
  {
    layout: "resume: volunteer work first",
    text: `Ingrid Olsen
Project Coordinator
ingrid@x.no | Oslo, Norway

Volunteer Experience
Red Cross Norway
First Aid Instructor
2018 – Present
• Teach monthly classes
Oslo Food Bank
Driver
2016 – 2018

Experience
Norconsult AS, Oslo
Project Coordinator
2019 – Present
• Coordinate 10 road projects`,
    expected: {
      name: "Ingrid Olsen",
      label: "Project Coordinator",
      email: "ingrid@x.no",
      city: "Oslo, Norway",
      work: ["Norconsult AS, Oslo / Project Coordinator, 2019 – Present, 1 bullet"],
      volunteer: [
        "Red Cross Norway / First Aid Instructor, 2018 – Present, 1 bullet",
        "Oslo Food Bank / Driver, 2016 – 2018",
      ],
    },
  },
  {
    layout: "resume: military",
    text: `James Carter
Logistics Officer
james@x.com | 555-333-4444

Professional Experience
UNITED STATES ARMY\t2008 – 2020
Logistics Officer, Fort Bragg, NC\t2015 – 2020
• Moved 400 vehicles across three countries
Platoon Leader, Fort Hood, TX\t2008 – 2015
• Led 38 soldiers

Education
West Point\t2004 – 2008
B.S. Engineering Management

Awards
Bronze Star Medal, 2012
Army Commendation Medal (2010)`,
    expected: {
      name: "James Carter",
      label: "Logistics Officer",
      email: "james@x.com",
      phone: "555-333-4444",
      work: [
        "UNITED STATES ARMY / Logistics Officer @ Fort Bragg, NC, 2015 – 2020, 1 bullet",
        "UNITED STATES ARMY / Platoon Leader @ Fort Hood, TX, 2008 – 2015, 1 bullet",
      ],
      education: ["West Point / B.S. Engineering Management, 2004 – 2008"],
      awards: ["Bronze Star Medal, 2012", "Army Commendation Medal, 2010"],
    },
  },
  {
    layout: "resume: paragraphs, no bullets",
    text: `Carla Mendes
Office Administrator
carla@x.pt | Porto, Portugal

Work Experience
Clínica São João, Porto
Office Administrator, 2017 – Present
Keep the diary for eight doctors, order supplies and look after
patient records. Answer the phone and greet patients.
Livraria Lello, Porto
Shop Assistant, 2013 – 2017
Served customers in Portuguese and English.

Education
Escola Secundária Aurélia de Sousa
Ensino Secundário, 2013`,
    expected: {
      name: "Carla Mendes",
      label: "Office Administrator",
      email: "carla@x.pt",
      city: "Porto, Portugal",
      work: [
        "Clínica São João, Porto / Office Administrator, 2017 – Present",
        "Livraria Lello, Porto / Shop Assistant, 2013 – 2017",
      ],
      notes: [
        "Keep the diary for eight doctors, order supplies and look after patient records. Answer the phone and greet patients.",
        "Served customers in Portuguese and English.",
      ],
      education: ["Escola Secundária Aurélia de Sousa / Ensino Secundário, 2013"],
    },
  },
  {
    layout: "resume: wrapped bullets",
    text: `Peter Novak
Site Reliability Engineer
peter@x.cz | Prague, Czech Republic

Experience
Avast
Site Reliability Engineer\tMay 2019 – Present
• Moved 300 services from hand-built servers to Kubernetes with no downtime for
customers in 40 countries
• Wrote the on-call handbook that every team in the company now uses, and
Terraform modules for AWS
• Cut alert noise by 70%
Seznam.cz
System Administrator\t2014 – 2019
• Looked after 1,200 Linux servers`,
    expected: {
      name: "Peter Novak",
      label: "Site Reliability Engineer",
      email: "peter@x.cz",
      city: "Prague, Czech Republic",
      work: [
        "Avast / Site Reliability Engineer, May 2019 – Present, 3 bullets",
        "Seznam.cz / System Administrator, 2014 – 2019, 1 bullet",
      ],
    },
  },
  {
    layout: "resume: opening without a heading",
    text: `Lena Fischer
UX Writer
Zurich, Switzerland
lena@x.ch
+41 79 123 45 67
www.lenafischer.ch
I write words for products used by millions of people every day.
Before that I was a journalist.

Experience
Google Zurich
UX Writer
2018 – Present
• Wrote the voice guide for Maps`,
    expected: {
      name: "Lena Fischer",
      label: "UX Writer",
      email: "lena@x.ch",
      phone: "+41 79 123 45 67",
      city: "Zurich, Switzerland",
      about:
        "I write words for products used by millions of people every day.\nBefore that I was a journalist.",
      work: ["Google Zurich / UX Writer, 2018 – Present, 1 bullet"],
    },
  },
  {
    layout: "resume: graduate",
    text: `Ravi Kumar
B.Tech Student
ravi@x.in | 9876543210

Objective
To work in a challenging environment.

Education
Bachelor of Technology (CSE)
VIT University, Vellore
2021 – 2025
CGPA: 8.7
Intermediate (MPC)
Narayana Junior College
2019 – 2021
Percentage: 96%

Projects
Smart Attendance System
Technologies: Python, OpenCV
Description: A face recognition system for classrooms.
Online Voting
Technologies: PHP, MySQL
Description: A voting website for student elections.

Achievements
Won first prize in Hackathon 2023`,
    expected: {
      name: "Ravi Kumar",
      label: "B.Tech Student",
      email: "ravi@x.in",
      phone: "9876543210",
      about: "To work in a challenging environment.",
      education: [
        "VIT University, Vellore / Bachelor of Technology (CSE) @ 8.7, 2021 – 2025",
        "Narayana Junior College / Intermediate (MPC), 2019 – 2021",
      ],
      projects: [
        "Smart Attendance System / Technologies: Python, OpenCV\nDescription: A face recognition system for classrooms.",
        "Online Voting / Technologies: PHP, MySQL\nDescription: A voting website for student elections.",
      ],
      awards: ["Won first prize in Hackathon, 2023"],
    },
  },
  {
    layout: "resume: executive",
    text: `Victoria Hale
Chief Financial Officer
New York, NY | 212-555-0100 | v.hale@x.com

Executive Summary
CFO with public and private company experience.

Experience
HALE PARTNERS, New York, NY\t2019 – Present
Chief Financial Officer
Private equity firm with $2B under management
• Raised two funds
MERIDIAN BANK, New York, NY\t2008 – 2019
Senior Vice President, Finance (2014 – 2019)
• Led the 2016 merger
Vice President, Treasury (2008 – 2014)
• Rebuilt the liquidity model

Education
Columbia Business School, MBA, 2008
NYU Stern, BS Finance, 2002`,
    expected: {
      name: "Victoria Hale",
      label: "Chief Financial Officer",
      email: "v.hale@x.com",
      phone: "212-555-0100",
      city: "New York, NY",
      about: "CFO with public and private company experience.",
      work: [
        "HALE PARTNERS / Chief Financial Officer @ New York, NY, 2019 – Present, 1 bullet",
        "MERIDIAN BANK / Senior Vice President, Finance @ New York, NY, 2014 – 2019, 1 bullet",
        "MERIDIAN BANK / Vice President, Treasury @ New York, NY, 2008 – 2014, 1 bullet",
      ],
      notes: ["Private equity firm with $2B under management"],
      education: ["Columbia Business School / MBA, 2008", "NYU Stern / BS Finance, 2002"],
    },
  },
];

export const samples = (form: Form): Sample[] => [
  ...generated(form),
  ...single(form),
  ...RESUMES.map(({ text, ...sample }) => ({ ...sample, text: as(form, text) })),
];
