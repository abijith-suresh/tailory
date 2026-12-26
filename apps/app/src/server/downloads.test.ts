import { afterAll, beforeAll, expect, it } from "vitest";

import { createDownloadLink } from "./downloads";
import { startTestServer, type TestServer, works } from "./testing/server";

// The web app's Download buttons.

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(() => server.close());

const download = (applicationId: string | null, format: "pdf" | "json", now?: number) =>
  fetch(createDownloadLink(server.url, { applicationId, format }, now).url);

it("downloads the profile and an application, named after what they are", async () => {
  expect((await download(null, "pdf")).status).toBe(422);

  const work = [{ name: "Acme", position: "Engineer" }];
  await works("profile update", { replace: { basics: { name: "Zoë Example" }, work } });
  const { id } = await works("application create", { company: "Lumen", role: "Lead" });
  const pdf = await download(id, "pdf");
  expect(pdf.headers.get("content-type")).toBe("application/pdf");
  expect(pdf.headers.get("content-disposition")).toContain('"zoe-example-lumen-lead.pdf"');
  expect((await pdf.text()).slice(0, 5)).toBe("%PDF-");

  const json = await download(null, "json");
  expect(json.headers.get("content-disposition")).toContain('"zoe-example.json"');
  expect((await json.json()).basics.name).toBe("Zoë Example");
});

it("refuses a link that is old, changed, or for an application that is gone", async () => {
  const twoHours = 2 * 60 * 60 * 1000;
  expect((await download(null, "json", Date.now() - twoHours)).status).toBe(404);
  expect((await download("no-such-id", "pdf")).status).toBe(404);
  const { url } = createDownloadLink(server.url, { applicationId: null, format: "json" });
  expect((await fetch(`${url}x`)).status).toBe(404);
});
