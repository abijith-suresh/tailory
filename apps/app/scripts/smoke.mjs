// Installs the packed app the way a user would, in an empty folder, and checks that it starts and
// serves pages. Prints sizes and timings; in GitHub Actions they also go to the job summary.
//
//   node apps/app/scripts/smoke.mjs [--tarball <absolute path>]

import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { findTarball } from "./pack.mjs";

const windows = process.platform === "win32";

const npm = (args, cwd) =>
  execFileSync("npm", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    shell: windows,
  });

const check = (condition, message) => {
  if (!condition) throw new Error(`Smoke test failed: ${message}`);
};

const folderSize = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((total, entry) => total + statSync(path.join(entry.parentPath, entry.name)).size, 0);

/** GET with an explicit Host and Origin, which fetch() doesn't let callers set freely. */
const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });

/** Starts the installed bin and resolves with its URL and data folder once it prints them. */
const start = (bin, args, env) =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, [bin, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`tailory did not start in 60 s:\n${output}`));
    }, 60_000);
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/\S+)\r?\nData: (.+)\r?\n/);
      if (match) {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        resolve({
          child,
          url: match[1],
          dataDir: match[2],
          output,
          ms: performance.now() - started,
        });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`tailory exited with ${code}:\n${output}`));
    });
  });

const stop = (child) =>
  new Promise((resolve) => {
    child.removeAllListeners("exit");
    child.on("exit", (code, signal) => resolve({ code, signal }));
    child.kill("SIGTERM");
  });

/** A resume that runs onto a second page as designed, and fits one page tightened. */
const twoPageResume = () => ({
  basics: {
    name: "Ada Smoke",
    label: "Software Engineer",
    email: "ada@example.com",
    summary: "Builds small, reliable tools that run in the browser.",
    location: {},
    profiles: [],
  },
  work: ["A", "B", "C", "D"].map((company, index) => ({
    id: `work-${company}`,
    name: `Company ${company}`,
    position: "Senior Software Engineer",
    startDate: `${2016 + index * 2}-01`,
    endDate: `${2017 + index * 2}-12`,
    highlights: [1, 2, 3, 4, 5].map((item) => ({
      id: `bullet-${company}${item}`,
      text: `Led work item ${item} at Company ${company}, shipping a faster editor and a calmer review process for the team.`,
    })),
  })),
  education: [{ id: "education-1", institution: "Example University", area: "Computer Science" }],
  skills: [{ id: "skill-1", name: "Languages", keywords: ["TypeScript", "Rust", "Go"] }],
});

const work = mkdtempSync(path.join(tmpdir(), "tailory-smoke-"));
try {
  const tarball = findTarball();

  const project = path.join(work, "project");
  const home = path.join(work, "home");
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(path.join(project, "package.json"), '{ "private": true }\n');

  const installStarted = performance.now();
  // An empty cache, so the timing matches a first `npx tailory` on a new machine.
  const cache = path.join(work, "npm-cache");
  npm(["install", "--no-audit", "--no-fund", "--cache", cache, tarball], project);
  const installMs = performance.now() - installStarted;

  const modules = path.join(project, "node_modules");
  const installed = readdirSync(modules).filter((name) => !name.startsWith("."));
  const packages = installed.flatMap((name) =>
    name.startsWith("@") ? readdirSync(path.join(modules, name)).map((n) => `${name}/${n}`) : [name]
  );
  check(
    packages.join(",") === "tailory",
    `the installed package should have no dependencies, found ${packages.join(", ")}`
  );

  // The bundled pdfmake fits and prints a resume from the installed package.
  const render = await import(
    pathToFileURL(path.join(modules, "tailory", "dist", "server", "render.js")).href
  );
  const application = {
    excluded: [],
    rewordings: [],
    sectionOrder: [],
    templateId: "modern",
    pageTarget: 1,
    autoFit: true,
  };
  const coldStarted = performance.now();
  const fitted = await render.fitApplicationResult(twoPageResume(), application);
  const pdf = await render.renderPdf(twoPageResume(), application);
  const coldRenderMs = performance.now() - coldStarted;
  const warmStarted = performance.now();
  await render.fitApplicationResult(twoPageResume(), application);
  await render.renderPdf(twoPageResume(), application);
  const warmRenderMs = performance.now() - warmStarted;
  check(
    fitted.page.message === "1 page, fits with tighter spacing",
    `fit said "${fitted.page.message}"`
  );
  const pdfPages = Buffer.from(pdf)
    .toString("latin1")
    .match(/\/Type \/Page\b/g)?.length;
  check(pdfPages === 1, `the fitted PDF has ${pdfPages} pages`);
  const untargeted = await render.fitApplicationResult(twoPageResume(), {
    ...application,
    pageTarget: null,
  });
  check(
    untargeted.page.message === "2 pages",
    `fit without a target said "${untargeted.page.message}"`
  );

  const bin = path.join(modules, "tailory", "bin", "tailory.mjs");
  const args = ["--port", "0"];
  // Every folder the app could take its data folder from points inside `work`.
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: path.join(work, "xdg"),
    LOCALAPPDATA: path.join(work, "local"),
  };

  const first = await start(bin, args, env);
  check(
    first.dataDir.startsWith(work),
    `the data folder ${first.dataDir} is outside the test folder`
  );
  check(!first.output.includes("Warning"), `starting printed a warning:\n${first.output}`);
  const homePage = await get(first.url);
  check(homePage.status === 200, `GET / answered ${homePage.status}`);
  check(homePage.body.includes("Ask your agent"), "GET / is missing the first-run screen");
  // Nothing but the app: no sign-in, OAuth, MCP or health endpoints.
  for (const target of [
    "/no-such-page",
    "/sign-in",
    "/settings/account",
    "/healthz",
    "/api/auth/get-session",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server/api/auth",
  ]) {
    const { status } = await get(`${first.url}${target}`);
    check(status === 404, `GET ${target} answered ${status}`);
  }
  for (const target of ["/mcp", "/api/auth/sign-in/email"]) {
    const { status } = await fetch(`${first.url}${target}`, { method: "POST", body: "{}" });
    check(status === 404, `POST ${target} answered ${status}`);
  }

  // Tailory refuses foreign Host and Origin headers, static files included.
  const asset = homePage.body.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  check(asset, "the page references no client script");
  check((await get(`${first.url}${asset}`)).status === 200, "the client script isn't served");
  for (const [target, headers] of [
    ["/", { host: "evil.example" }],
    [asset, { host: "evil.example" }],
    ["/", { origin: "http://evil.example" }],
  ]) {
    const { status } = await get(`${first.url}${target}`, headers);
    check(status === 403, `GET ${target} with ${JSON.stringify(headers)} answered ${status}`);
  }

  // An agent on this computer uses the command line, which goes to the running server.
  const tailory = (cliArgs) =>
    execFileSync(process.execPath, [bin, ...cliArgs], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  check(tailory(["help"]).includes("export-resume"), "tailory help lists no resume commands");
  const call = async (name, args) => {
    let out;
    try {
      out = tailory([name.replaceAll("_", "-"), "--input", JSON.stringify(args)]);
    } catch (error) {
      check(false, `${name} failed: ${error.stderr}`);
    }
    return JSON.parse(out.slice(out.indexOf("\n") + 1));
  };
  // The installed package fits and prints: set up a profile, start an application, download it.
  await call("update_profile", {
    replace: {
      basics: { name: "Smoke Test" },
      work: [{ name: "Acme", position: "Engineer", highlights: ["Shipped the thing"] }],
    },
  });
  const created = await call("create_application", { company: "Acme", role: "Engineer" });
  check(
    created.page.pagesNeeded === 1,
    `the application prints on ${created.page.pagesNeeded} pages`
  );
  const exported = await call("export_resume", { applicationId: created.application.id });
  const download = await fetch(exported.url);
  const bytes = Buffer.from(await download.arrayBuffer());
  check(download.status === 200, `the download answered ${download.status}`);
  check(bytes.subarray(0, 5).toString() === "%PDF-", "the download isn't a PDF");

  // The built app shows the new application: in the list on the home screen, and on its own page
  // with the page result and the resume to preview.
  const list = await get(first.url);
  check(list.status === 200, `GET / answered ${list.status} after creating an application`);
  check(
    list.body.includes(`href="/applications/${created.application.id}"`),
    "the applications list doesn't link to the new application"
  );
  check(list.body.includes("Drafting"), "the applications list has no Drafting group");
  const page = await get(`${first.url}/applications/${created.application.id}`);
  check(page.status === 200, `GET the application answered ${page.status}`);
  check(page.body.includes("1 page"), "the application page shows no page result");
  check(page.body.includes("Acme"), "the application page doesn't name the company");

  // A second process can't open the same data folder.
  const second = spawn(process.execPath, [bin, ...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let secondError = "";
  second.stderr.on("data", (chunk) => {
    secondError += chunk;
  });
  const secondCode = await new Promise((resolve) => second.on("exit", resolve));
  check(secondCode === 1, `a second process on the same data folder exited with ${secondCode}`);
  check(secondError.includes("Another Tailory"), `unexpected lock message: ${secondError}`);

  await stop(first.child);
  // Windows has no SIGTERM: Node ends the process at once, so it can't clean up. There, the steps
  // below check that Tailory recovers from that. The launch test covers a clean stop on Windows.
  if (!windows) {
    const left = readdirSync(first.dataDir).join(",");
    check(left === "tailory.db,tailory.db-journal", `stopping left ${left} in the data folder`);
  }

  // With Tailory stopped, a command opens the data folder itself.
  const offline = await call("get_profile", {});
  check(
    offline.profile.basics.name === "Smoke Test",
    "a command without the server lost the profile"
  );

  // A saved change is a success even when the page can't be measured, here for want of pdfmake.
  const assets = path.join(modules, "tailory", "dist", "server", "assets");
  const pdfmake = readdirSync(assets).find((name) => name.startsWith("pdfmake"));
  check(pdfmake, "the package has no pdfmake chunk");
  renameSync(path.join(assets, pdfmake), path.join(work, pdfmake));
  const unmeasured = await call("create_application", { company: "Unmeasured", role: "Engineer" });
  check(
    unmeasured.page === null && unmeasured.warning.includes("saved"),
    `a page that can't be measured answered ${JSON.stringify(unmeasured)}`
  );
  renameSync(path.join(work, pdfmake), path.join(assets, pdfmake));

  const warm = await start(bin, args, env);
  await stop(warm.child);

  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
  const summary = [
    `### Packed app smoke test on ${process.platform}`,
    "",
    "| Measure | Value |",
    "| --- | --- |",
    `| Tarball (packed / unpacked) | ${mb(statSync(tarball).size)} / ${mb(folderSize(path.join(modules, "tailory")))} |`,
    `| Installed node_modules | ${mb(folderSize(modules))} |`,
    `| Installed packages | ${packages.join(", ")} |`,
    `| npm install (empty cache) | ${s(installMs)} |`,
    `| First start (creates the database) | ${s(first.ms)} |`,
    `| Warm start | ${s(warm.ms)} |`,
    `| Fit and print a two-page resume to one page (first, then warm) | ${s(coldRenderMs)}, ${s(warmRenderMs)} |`,
    "",
  ].join("\n");
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log("Smoke test passed.");
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
