/**
 * Writes the resumes in this folder from people.json: browser prints as PDF, Word files, and the
 * LaTeX sources. ../README.md says how to turn the last two into PDFs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import JSZip from "jszip";

const folder = import.meta.dirname;
const { nurse, developer, researcher, marketer, chef, graduate } = JSON.parse(
  readFileSync(join(folder, "people.json"), "utf8")
);

const dates = ({ startDate, endDate }) => [startDate, endDate].filter(Boolean).join(" – ");
/** "04/2020" as "04/20". */
const shortDates = (entry) => dates(entry).replace(/\/20(\d\d)/g, "/$1");
const html = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const each = (list, write) => list.map(write).join("");

// ─── Printed by a browser ──────────────────────────────────────────────────

const ul = (items) => `<ul>${each(items, (item) => `<li>${html(item)}</li>`)}</ul>`;
const page = (css, body) =>
  `<!doctype html><html lang="en"><style>*{margin:0;padding:0;box-sizing:border-box}${css}</style>${body}`;

const web = {
  "browser-print.pdf": page(
    `body{font:11pt/1.4 Georgia,serif}h1{font-size:24pt}h2{font-size:13pt;margin:16px 0 4px;border-bottom:1px solid}
     h3{font-size:11pt;margin-top:10px}ul{padding-left:24px}li{margin-top:2px}`,
    `<h1>${nurse.basics.name}</h1><p>${nurse.basics.label}</p>
     <p>${nurse.basics.location} · ${nurse.basics.phone} · ${nurse.basics.email}</p>
     <h2>Summary</h2><p>${nurse.basics.summary}</p>
     <h2>Professional Experience</h2>${each(
       nurse.work,
       (job) =>
         `<h3>${job.position} — ${html(job.name)}</h3><p>${dates(job)} | ${job.location}</p>${ul(job.highlights)}`
     )}
     <h2>Academic Qualifications</h2>${each(
       nurse.education,
       (entry) => `<h3>${entry.institution}</h3><p>${entry.studyType}, ${dates(entry)}</p>`
     )}
     <h2>Licenses and Certifications</h2>${each(
       nurse.certificates,
       (entry) => `<h3>${entry.name}</h3><p>${entry.issuer}, ${entry.date}</p>`
     )}
     <h2>Board Positions</h2>${each(
       nurse.volunteer,
       (post) =>
         `<h3>${post.position} — ${post.organization}</h3><p>${dates(post)}</p>${ul(post.highlights)}`
     )}
     <h2>Skills</h2><p>${nurse.skills.join(", ")}</p>`
  ),

  "web-app-sidebar.pdf": page(
    `body{font:10.5pt/1.55 Arial,sans-serif;display:grid;grid-template-columns:31% 1fr}
     aside{background:#243447;color:#fff;padding:36px 20px}main{padding:36px 28px}
     h1{font-size:23pt;line-height:1.1}h2{font-size:10pt;letter-spacing:1.5px;text-transform:uppercase;margin:22px 0 6px}
     h3{font-size:11pt}aside li{list-style:none}main ul{padding-left:18px}main li{margin-top:4px}
     .job{margin-top:16px}.when{color:#667;font-size:9pt}.tag{font-size:12pt;color:#557}`,
    `<aside><h2>Contact</h2><p>${developer.basics.email}</p><p>${developer.basics.phone}</p><p>${developer.basics.location}</p>
      <h2>Skills</h2>${ul(developer.skills)}
      <h2>Languages</h2>${each(developer.languages, (entry) => `<p>${entry.language} (${entry.fluency})</p>`)}
      <h2>Certifications</h2>${each(
        developer.certificates,
        (entry) =>
          `<p style="margin-top:6px"><b>${entry.name}</b></p><p>${entry.issuer}</p><p>${entry.date}</p>`
      )}</aside>
     <main><h1>${developer.basics.name}</h1><p class="tag">${developer.basics.label}</p>
      <h2>Profile</h2><p>${developer.basics.summary}</p>
      <h2>Employment History</h2>${each(
        developer.work,
        (job) =>
          `<div class="job"><h3>${job.position}</h3><p>${job.name}, ${job.location}</p><p class="when">${dates(job)}</p>${ul(job.highlights)}</div>`
      )}
      <h2 style="break-before:page;padding-top:36px">Education</h2>${each(
        developer.education,
        (entry) =>
          `<h3>${entry.institution}</h3><p>${entry.studyType}</p><p class="when">${dates(entry)}</p>`
      )}</main>`
  ),

  // Both columns sit on the same 20px lines, and nothing marks a list item but its indent.
  "web-app-grid.pdf": page(
    `body{font:13px/20px Verdana,sans-serif;padding:40px}h1,h2,h3,p,li{line-height:20px;font-size:13px}
     h1{font-size:22px}h2{color:#a33;margin-top:20px}h3{font-weight:bold}li{list-style:none;padding-left:16px}
     .cols{display:grid;grid-template-columns:1fr 190px;gap:36px}.job{margin-bottom:20px}`,
    `<h1>${chef.basics.name}</h1><p>${chef.basics.label}</p>
     <div class="cols"><div><h2>Work Experience</h2>${each(
       chef.work,
       (job) =>
         `<div class="job"><h3>${html(job.name)}</h3><p>${job.position}</p><p>${dates(job)}</p>${ul(job.highlights)}</div>`
     )}<h2>Education</h2>${each(
       chef.education,
       (entry) => `<h3>${entry.institution}</h3><p>${entry.studyType}</p><p>${dates(entry)}</p>`
     )}</div>
     <div><h2>Contact</h2><p>${chef.basics.phone}</p><p>${chef.basics.email}</p><p>${chef.basics.location}</p>
      <h2>About</h2><p>${chef.basics.summary}</p>
      <h2>Skills</h2>${each(chef.skills, (skill) => `<p>${skill}</p>`)}
      <h2>Languages</h2>${each(chef.languages, (entry) => `<p>${entry.language}: ${entry.fluency}</p>`)}</div></div>`
  ),

  // Google Docs exports with the same engine, sets a list mark as a letter, and tabs to the date.
  "google-docs-style.pdf": page(
    `body{font:11pt/1.38 Arial,sans-serif}h1{font-size:26pt;font-weight:400}h2{font-size:14pt;font-weight:400;margin:18pt 0 4pt}
     .row{display:flex;justify-content:space-between;margin-top:8pt}.item{padding-left:36pt;text-indent:-18pt}
     .item span{display:inline-block;width:18pt;text-indent:0}`,
    `<h1>${marketer.basics.name}</h1><p>${marketer.basics.label}</p>
     <p>${marketer.basics.location} | ${marketer.basics.email} | ${marketer.basics.phone}</p>
     <h2>About</h2><p>${marketer.basics.summary}</p>
     <h2>Experience</h2>${each(
       marketer.work,
       (job) =>
         `<p class="row"><b>${job.name} | ${job.position}</b><i>${dates(job)}</i></p>${each(job.highlights, (item) => `<p class="item"><span>●</span>${item}</p>`)}`
     )}
     <h2>Education</h2>${each(
       marketer.education,
       (entry) =>
         `<p class="row"><b>${entry.institution}</b><i>${dates(entry)}</i></p><p>${entry.studyType}</p>`
     )}
     <h2>Beyond Work</h2>${each(
       marketer.volunteer,
       (post) =>
         `<p class="row"><b>${post.organization} | ${post.position}</b><i>${dates(post)}</i></p>${each(post.highlights, (item) => `<p class="item"><span>●</span>${item}</p>`)}`
     )}
     <h2>Skills</h2><p>${marketer.skills.join(", ")}</p>`
  ),
};

const margins = {
  "browser-print.pdf": "18mm",
  "google-docs-style.pdf": "25mm",
};
const browser = await chromium.launch();
const tab = await browser.newPage();
for (const [name, content] of Object.entries(web)) {
  await tab.setContent(content);
  const margin = margins[name] ?? "0";
  await tab.pdf({
    path: join(folder, name),
    format: "A4",
    printBackground: true,
    margin: { top: margin, bottom: margin, left: margin, right: margin },
  });
}
await browser.close();

// ─── LaTeX ─────────────────────────────────────────────────────────────────

const tex = (text) =>
  text
    .replace(/[&%#$]/g, "\\$&")
    .replace(/ – /g, " -- ")
    .replace(/—/g, "---");
const items = (list) =>
  `\\begin{itemize}\n${each(list, (item) => `\\item ${tex(item)}\n`)}\\end{itemize}\n`;

const pair = (left, right, below, beside) =>
  `\\entry{${tex(left)}}{${tex(right)}}{${tex(below)}}{${tex(beside)}}\n`;

writeFileSync(
  join(folder, "latex-article.tex"),
  `\\documentclass[letterpaper,11pt]{article}
\\usepackage[T1]{fontenc}
\\usepackage{lmodern}
\\usepackage[margin=0.7in]{geometry}
\\usepackage{titlesec}
\\usepackage{enumitem}
\\usepackage[hidelinks]{hyperref}
\\pagestyle{empty}
\\setlength{\\parindent}{0pt}
\\titleformat{\\section}{\\scshape\\large}{}{0em}{}[\\titlerule]
\\setlist[itemize]{leftmargin=0.25in,topsep=2pt,itemsep=1pt}
\\newcommand{\\entry}[4]{\\vspace{4pt}\\textbf{#1}\\hfill #2\\\\\\textit{\\small #3}\\hfill\\textit{\\small #4}\\par}
\\begin{document}
\\begin{center}{\\Huge\\scshape ${graduate.basics.name}}\\\\[2pt]
\\small ${graduate.basics.phone} $|$ ${graduate.basics.email}\\end{center}
\\section{Education}
${each(graduate.education, (entry) => pair(...entry.institution.split(/, (.*)/, 2), entry.studyType, entry.endDate))}
\\section{Research and Work Experience}
${each(graduate.work, (job) => pair(job.position, dates(job), job.name, job.location) + items(job.highlights))}
\\section{Projects}
${each(
  graduate.projects,
  (entry) =>
    `\\vspace{4pt}\\textbf{${entry.name}} $|$ \\emph{${tex(entry.description)}}\\hfill ${tex(dates(entry))}\\par\n${items(entry.highlights)}`
)}
\\section{Leadership}
${each(graduate.volunteer, (post) => pair(post.position, dates(post), post.organization, "") + items(post.highlights))}
\\section{Technical Skills}
${tex(graduate.skills.join(", "))}
\\end{document}
`
);

writeFileSync(
  join(folder, "latex-moderncv.tex"),
  `\\documentclass[11pt,a4paper,sans]{moderncv}
\\moderncvstyle{classic}
\\moderncvcolor{blue}
\\usepackage[scale=0.8]{geometry}
\\name{Amara}{Nwosu}
\\title{${researcher.basics.label}}
\\address{${researcher.basics.location}}
\\phone[mobile]{${researcher.basics.phone}}
\\email{${researcher.basics.email}}
\\begin{document}
\\makecvtitle
\\section{Research Experience}
${each(
  researcher.work,
  (job) =>
    `\\cventry{${tex(dates(job))}}{${job.position}}{${job.name}}{${job.location}}{}{${items(job.highlights)}}\n`
)}
\\section{Education}
${each(researcher.education, (entry) => `\\cventry{${tex(dates(entry))}}{${entry.studyType}}{${entry.institution}}{}{}{}\n`)}
\\section{Honours and Awards}
${each(researcher.awards, (entry) => `\\cvitem{${entry.date}}{${entry.title}, ${entry.awarder}}\n`)}
\\end{document}
`
);

writeFileSync(
  join(folder, "latex-two-column.tex"),
  `\\documentclass[a4paper,10pt]{article}
\\usepackage[T1]{fontenc}
\\usepackage{lmodern}
\\usepackage[margin=0.6in]{geometry}
\\usepackage{titlesec}
\\usepackage{enumitem}
\\usepackage{paracol}
\\usepackage[hidelinks]{hyperref}
\\pagestyle{empty}
\\setlength{\\parindent}{0pt}
\\raggedright
\\titleformat{\\section}{\\large\\bfseries}{}{0em}{}
\\setlist[itemize]{leftmargin=*,topsep=2pt,itemsep=1pt}
\\columnratio{0.34}
\\setlength{\\columnsep}{0.3in}
\\begin{document}
\\begin{center}{\\Huge ${nurse.basics.name}}\\\\[4pt]
${nurse.basics.label}\\\\
${nurse.basics.location} $|$ ${nurse.basics.phone} $|$ ${nurse.basics.email}\\end{center}
\\begin{paracol}{2}
\\section{Education}
${each(nurse.education, (entry) => `\\textbf{${entry.institution}}\\\\${entry.studyType}\\\\${tex(dates(entry))}\\par\n`)}
\\section{Skills}
${nurse.skills.join("\\\\\n")}
\\section{Licenses}
${each(nurse.certificates, (entry) => `\\textbf{${entry.name}}\\\\${entry.issuer}, ${entry.date}\\par\\vspace{4pt}\n`)}
\\switchcolumn
\\section{Profile}
${tex(nurse.basics.summary)}
\\section{Experience}
${each(
  nurse.work,
  (job) =>
    `\\textbf{${tex(job.name)}} $|$ ${job.position}\\\\${tex(dates(job))} $|$ ${job.location}\n${items(job.highlights)}\\vspace{4pt}\n`
)}
\\section{Leadership \\& Activities}
${each(nurse.volunteer, (post) => `\\textbf{${post.organization}} $|$ ${post.position}\\\\${tex(dates(post))}\n${items(post.highlights)}\\vspace{4pt}\n`)}
\\end{paracol}
\\end{document}
`
);

// ─── Word ──────────────────────────────────────────────────────────────────

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";

/** A paragraph. "\t" is a tab, "**" turns bold on and off. */
function p(
  text,
  { style, list = false, right = 0, bold = false, caps = false, size = 0, after } = {}
) {
  const props =
    (style ? `<w:pStyle w:val="${style}"/>` : "") +
    (list ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : "") +
    (right ? `<w:tabs><w:tab w:val="right" w:pos="${right}"/></w:tabs>` : "") +
    (after === undefined ? "" : `<w:spacing w:after="${after}"/>`);
  const runs = text.split("**").map((part, index) => {
    const look =
      (bold || index % 2 ? "<w:b/>" : "") +
      (caps ? "<w:caps/>" : "") +
      (size ? `<w:sz w:val="${size * 2}"/>` : "");
    const cells = part
      .split("\t")
      .map((cell) => `<w:t xml:space="preserve">${html(cell)}</w:t>`)
      .join("<w:tab/>");
    return `<w:r><w:rPr>${look}</w:rPr>${cells}</w:r>`;
  });
  return `<w:p><w:pPr>${props}</w:pPr>${runs.join("")}</w:p>`;
}
const bulletList = (list) => each(list, (item) => p(item, { style: "ListBullet", list: true }));

const styles = [
  ["Normal", "Normal", '<w:spacing w:after="60"/>', '<w:sz w:val="22"/>'],
  ["Title", "Title", '<w:spacing w:after="60"/>', '<w:sz w:val="52"/>'],
  [
    "Heading1",
    "heading 1",
    '<w:spacing w:before="240" w:after="60"/>',
    '<w:b/><w:color w:val="2F5496"/><w:sz w:val="28"/>',
  ],
  ["Heading2", "heading 2", '<w:spacing w:before="120" w:after="20"/>', '<w:b/><w:sz w:val="23"/>'],
  ["ListBullet", "List Bullet", '<w:ind w:left="360" w:hanging="360"/><w:contextualSpacing/>', ""],
];
const xml = {
  "[Content_Types].xml": `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/_rels/document.xml.rels": `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/></Relationships>`,
  "word/styles.xml": `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:rPrDefault></w:docDefaults>${styles
    .map(
      ([id, name, para, look]) =>
        `<w:style w:type="paragraph" w:styleId="${id}"${id === "Normal" ? ' w:default="1"' : ""}><w:name w:val="${name}"/>${id === "Normal" ? "" : '<w:basedOn w:val="Normal"/>'}<w:pPr>${para}</w:pPr><w:rPr>${look}</w:rPr></w:style>`
    )
    .join("")}</w:styles>`,
  "word/numbering.xml": `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
};

const tableCell = (width, content) =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content}</w:tc>`;
const RIGHT = 9360;
const heading = (text) => p(text, { style: "Heading1" });
/** A heading in a file whose author never used Word's styles. */
const plainHeading = (text) => p(text, { bold: true, caps: true, size: 12 });

const word = {
  "word-headings.docx":
    p(researcher.basics.name, { style: "Title" }) +
    p(researcher.basics.label) +
    p(`${researcher.basics.email} | ${researcher.basics.phone} | ${researcher.basics.location}`) +
    heading("Profile") +
    p(researcher.basics.summary) +
    heading("Research Experience") +
    each(
      researcher.work,
      (job) =>
        p(`${job.position}\t${dates(job)}`, { style: "Heading2", right: RIGHT }) +
        p(`${job.name}, ${job.location}`) +
        bulletList(job.highlights)
    ) +
    heading("Academic Qualifications") +
    each(
      researcher.education,
      (entry) =>
        p(`**${entry.studyType}**`, { after: 0 }) +
        p(`${entry.institution}\t${dates(entry)}`, { right: RIGHT })
    ) +
    heading("Selected Publications") +
    each(researcher.publications, (entry) =>
      p(`${entry.authors} (${entry.releaseDate}). ${entry.name}. ${entry.publisher}.`)
    ) +
    heading("Honours and Awards") +
    each(researcher.awards, (entry) => p(`${entry.title}, ${entry.awarder}, ${entry.date}`)),

  "word-table-columns.docx":
    p(chef.basics.name, { style: "Title" }) +
    p(chef.basics.label) +
    `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="2800"/><w:gridCol w:w="6560"/></w:tblGrid><w:tr>${tableCell(
      2800,
      heading("Contact") +
        p(chef.basics.phone) +
        p(chef.basics.email) +
        p(chef.basics.location) +
        heading("Skills") +
        each(chef.skills, (skill) => p(skill)) +
        heading("Languages") +
        each(chef.languages, (entry) => p(`${entry.language}: ${entry.fluency}`))
    )}${tableCell(
      6560,
      heading("Summary") +
        p(chef.basics.summary) +
        heading("Employment") +
        each(
          chef.work,
          (job) =>
            p(job.name, { style: "Heading2" }) +
            p(`${job.position} | ${dates(job)}`) +
            bulletList(job.highlights)
        ) +
        heading("Education") +
        each(
          chef.education,
          (entry) =>
            p(entry.institution, { style: "Heading2" }) + p(`${entry.studyType} | ${dates(entry)}`)
        )
    )}</w:tr></w:tbl>${p("")}`,

  "word-plain.docx":
    p(marketer.basics.name, { bold: true, size: 18 }) +
    p(marketer.basics.label) +
    p(`${marketer.basics.location} | ${marketer.basics.email} | ${marketer.basics.phone}`) +
    plainHeading("Profile") +
    p(marketer.basics.summary) +
    plainHeading("Experience") +
    each(
      marketer.work,
      (job) =>
        p(`**${job.position}, ${job.name}**\t${shortDates(job)}`, { right: RIGHT }) +
        bulletList(job.highlights)
    ) +
    plainHeading("Education") +
    each(
      marketer.education,
      (entry) =>
        p(`**${entry.institution}**\t${dates(entry)}`, { right: RIGHT }) + p(entry.studyType)
    ) +
    plainHeading("Beyond Work") +
    each(
      marketer.volunteer,
      (post) =>
        p(`**${post.position}, ${post.organization}**\t${dates(post)}`, { right: RIGHT }) +
        bulletList(post.highlights)
    ) +
    plainHeading("Skills") +
    p(marketer.skills.join(", ")),
};

for (const [name, body] of Object.entries(word)) {
  const zip = new JSZip();
  const files = {
    ...xml,
    "word/document.xml": `<w:document xmlns:w="${W}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1000" w:bottom="1000" w:left="1440" w:right="1440"/></w:sectPr></w:body></w:document>`,
  };
  for (const [path, content] of Object.entries(files)) {
    zip.file(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`, {
      date: new Date(Date.UTC(2026, 0, 1)),
      createFolders: false,
    });
  }
  writeFileSync(
    join(folder, name),
    await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
  );
}
