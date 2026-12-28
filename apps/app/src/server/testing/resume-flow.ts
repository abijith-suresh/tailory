import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";

import { listChanges } from "../data";
import { refused, type TestServer, works } from "./server";

// The whole flow, driven the way an agent would through the command line: set up the profile,
// start an application, tailor it to one page (overflow first, then fitted), move it along, list
// it, and export it. Along the way it checks the model: every section of the profile, link
// networks, contact keys, the four statuses with outcome and offer, the profile's section order,
// and review state.

const LINE =
  "Led a cross-team migration of the billing pipeline to an event-driven design, cutting failed charges and on-call pages while keeping every invoice reconciled";

/** A career long enough to run past one page, with every section the profile has. */
const longResume = () => ({
  basics: {
    name: "Ada Example",
    label: "Backend engineer",
    email: "ada@example.com",
    phone: "+44 20 7946 0000",
    profiles: [
      { url: "https://github.com/ada-example" },
      { url: "https://www.linkedin.com/in/ada-example" },
    ],
  },
  work: Array.from({ length: 7 }, (_, index) => ({
    name: `Company ${index + 1}`,
    position: "Senior Engineer",
    startDate: `${2010 + index}-01`,
    endDate: `${2011 + index}-01`,
    highlights: Array.from({ length: 5 }, (_, bullet) => `${LINE} (${index + 1}.${bullet + 1}).`),
  })),
  skills: [{ name: "Languages", keywords: ["TypeScript", "Go", "SQL"] }],
  volunteer: [
    {
      organization: "Code Club",
      position: "Mentor",
      startDate: "2019-01",
      highlights: ["Taught Python to twenty students."],
    },
  ],
  awards: [{ title: "Engineer of the Year", awarder: "Company 7", date: "2016-12" }],
  certificates: [{ name: "AWS Solutions Architect", issuer: "Amazon", date: "2020-03" }],
  languages: [{ language: "French", fluency: "Professional" }],
});

/** Runs the flow, writing its files in `folder`. */
export const driveResumeFlow = async (server: TestServer, folder: string) => {
  // 1. Set up the profile from an old resume, then add a line to it by id.
  const imported = await works("profile update", { replace: longResume() });
  expect(imported).toMatchObject({ entries: 12, bullets: 36, url: `${server.url}/profile` });
  expect(imported.changed).toMatchObject({ added: 48, basics: expect.arrayContaining(["name"]) });
  const { profile } = await works("profile get");
  // Each link has an id, and its network is read from the URL.
  expect(profile.basics.profiles).toEqual([
    {
      id: expect.any(String),
      network: "GitHub",
      username: "ada-example",
      url: "https://github.com/ada-example",
    },
    {
      id: expect.any(String),
      network: "LinkedIn",
      username: "ada-example",
      url: "https://www.linkedin.com/in/ada-example",
    },
  ]);
  expect(profile.volunteer[0]).toMatchObject({ organization: "Code Club", position: "Mentor" });
  expect(profile.awards[0]).toMatchObject({ title: "Engineer of the Year" });
  expect(profile.certificates[0]).toMatchObject({ name: "AWS Solutions Architect" });
  expect(profile.languages[0]).toMatchObject({ language: "French", fluency: "Professional" });
  const [github] = profile.basics.profiles;
  const [first, second, ...older] = profile.work;
  const added = await works("profile update", {
    add: [{ entryId: first.id, bullet: "Mentored four engineers." }],
    change: [{ id: first.id, fields: { position: "Staff Engineer" } }],
  });
  expect(added).toMatchObject({ changed: { added: 1, edited: 1 }, newIds: [expect.any(String)] });
  expect(await refused("profile update", { remove: ["no-such-id"] })).toContain("profile get");

  // The profile's section order is where new applications start.
  await works("profile update", { sectionOrder: ["summary", "work", "skills"] });
  expect((await works("profile get")).profile.sectionOrder.slice(0, 3)).toEqual([
    "summary",
    "work",
    "skills",
  ]);

  // 2. Start an application for a job.
  const { id, ...created } = await works("application create", {
    company: "Stripe",
    role: "Backend Engineer",
    postingUrl: "https://example.com/jobs/1",
    jobDescription: "Build payment systems.",
  });
  const url = `${server.url}/applications/${id}`;
  expect(created.url).toBe(url);
  expect(created.page.pagesNeeded).toBeGreaterThan(1);
  const started = await works("application get", { id });
  expect(started).toMatchObject({ company: "Stripe", status: "drafting", url });
  expect(started.tailoring.sectionOrder.slice(0, 3)).toEqual(["summary", "work", "skills"]);

  // 3. Aim for one page with tightening off: the page result says how far over it runs.
  const over = await works("application tailor", { id, pageTarget: 1, autoFit: false });
  expect(over).toMatchObject({ changed: { pageTarget: 1, autoFit: false }, url });
  expect(over.page.fits).toBe(false);
  expect(over.page.linesOver).toBeGreaterThan(0);
  expect(over.page.message).toMatch(/over 1 page; tightening is off/);

  // 4. Leave out the older jobs and reword a line: now it fits.
  const bullet = first.highlights[0];
  const exclude = older.map((entry: { id: string }) => entry.id);
  const fitted = await works("application tailor", {
    id,
    exclude,
    reword: [{ itemId: bullet.id, field: "text", text: "Moved billing to events." }],
    autoFit: true,
    sectionOrder: ["skills", "work"],
  });
  expect(fitted.page).toMatchObject({ pagesNeeded: 1, fits: true });
  expect(fitted.changed).toMatchObject({ excluded: exclude, reworded: [bullet.id], autoFit: true });

  // Contact details leave out by key; links by their id.
  await works("application tailor", {
    id,
    exclude: ["contact:phone", `contact:profile:${github.id}`],
  });
  expect(await refused("application tailor", { id, exclude: ["contact:fax"] })).toContain(
    "contact:fax"
  );
  const reword = [{ itemId: bullet.id, field: "title", text: "x" }];
  expect(await refused("application tailor", { id, reword })).toContain("fields: text");

  // The application prints the rewording and leaves out the older jobs.
  const read = await works("application get", { id, resume: true });
  expect(read).toMatchObject({ company: "Stripe", jobDescription: "Build payment systems." });
  expect(read.resume.work.map((entry: { name: string }) => entry.name)).toEqual([
    first.name,
    second.name,
  ]);
  expect(read.resume.work[0].highlights[0].text).toBe("Moved billing to events.");
  expect(read.tailoring.sectionOrder.slice(0, 3)).toEqual(["summary", "skills", "work"]);
  expect(read.page.fits).toBe(true);
  expect(read.resume.basics).not.toHaveProperty("phone");
  expect(read.resume.basics.email).toBe("ada@example.com");
  expect(read.resume.basics.profiles.map((link: { network: string }) => link.network)).toEqual([
    "LinkedIn",
  ]);
  expect(read.resume.languages[0]).toMatchObject({ language: "French", fluency: "Professional" });
  // Every one of the agent's writes waits for the user.
  expect(read.pendingChanges).toBeGreaterThanOrEqual(4);

  // A profile change under a rewording shows up beside it.
  await works("profile update", {
    change: [{ id: bullet.id, fields: { text: "Rewrote billing." } }],
  });
  expect((await works("application get", { id })).tailoring.rewordings).toEqual([
    {
      itemId: bullet.id,
      field: "text",
      text: "Moved billing to events.",
      profileText: "Rewrote billing.",
    },
  ]);

  // 5. Move it along, then find it again.
  const applied = await works("application update", { id, status: "applied", notes: "Referred" });
  expect(applied.changed).toEqual({
    status: "applied",
    appliedAt: expect.any(String),
    notes: "Referred",
  });
  // What was sent is kept, so there is nothing to fit or to reword any more.
  expect(applied).toEqual({ changed: applied.changed, url });
  await works("profile update", {
    change: [{ id: first.id, fields: { name: "Renamed since" } }],
  });
  const sent = await works("application get", { id, resume: true });
  expect(sent).not.toHaveProperty("page");
  expect(sent.resume.work[0].name).toBe(first.name);
  expect(sent.tailoring.rewordings[0]).not.toHaveProperty("profileText");
  expect(await refused("application tailor", { id, pageTarget: 2 })).toContain(
    `application update ${id} --status drafting`
  );

  const waiting = await works("application list", { status: ["applied", "interviewing"] });
  expect(waiting.applications).toEqual([
    expect.objectContaining({ id, company: "Stripe", status: "applied" }),
  ]);
  expect((await works("application list", { search: "stri" })).applications).toHaveLength(1);

  const offer = await works("application update", { id, status: "interviewing", offer: true });
  expect(offer.changed).toEqual({ status: "interviewing", offer: true });

  expect(await refused("application update", { id, status: "closed" })).toContain("outcome");
  const declined = await works("application update", {
    id,
    status: "closed",
    outcome: "declined",
    archived: true,
  });
  expect(declined.changed).toMatchObject({ status: "closed", outcome: "declined", offer: false });
  expect(JSON.stringify(await works("application list"))).not.toContain(id);
  const { applications } = await works("application list", { archived: "only" });
  expect(applications[0]).toMatchObject({ id, status: "closed", archived: true });
  const closed = await works("application list", { status: ["closed"], archived: "include" });
  expect(closed.applications).toHaveLength(1);

  // 6. Export: a PDF of the application, and the whole profile as JSON Resume.
  const pdf = await works("application export", { id, output: path.join(folder, "stripe.pdf") });
  expect(pdf).toEqual({ path: path.join(folder, "stripe.pdf"), format: "pdf" });
  expect(readFileSync(pdf.path, "latin1").slice(0, 5)).toBe("%PDF-");
  const json = await works("profile export", { output: path.join(folder, "ada.json") });
  expect(json.format).toBe("json");
  const document = JSON.parse(readFileSync(json.path, "utf8"));
  expect(document.basics.name).toBe("Ada Example");
  expect(document.work).toHaveLength(7);

  expect(await refused("application get", { id: "no-such-application" })).toContain(
    "`tailory application list"
  );

  // Every write was logged as the agent, by its name.
  const [latest] = listChanges({ db: server.db }, undefined, { limit: 1 });
  expect(latest).toMatchObject({
    actor: { kind: "agent", client: "Claude Code" },
  });
};
