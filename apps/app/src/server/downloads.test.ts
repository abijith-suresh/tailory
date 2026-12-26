import { describe, expect, it, onTestFinished } from "vitest";

import {
  createDownloadLink,
  createDownloadToken,
  DOWNLOAD_TTL_SECONDS,
  handleDownload,
  readDownloadToken,
} from "./downloads";
import { startTestServer, works } from "./testing/server";

const claims = { applicationId: "a1", format: "pdf" as const };

describe("download tokens", () => {
  it("round-trips its claims until it expires", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    const link = createDownloadLink("http://127.0.0.1:4413", claims, now);
    expect(link.expiresAt).toBe(new Date(now + DOWNLOAD_TTL_SECONDS * 1000).toISOString());
    const token = link.url.split("/download/")[1] ?? "";
    expect(readDownloadToken(token, now)).toMatchObject(claims);
    expect(readDownloadToken(token, now + DOWNLOAD_TTL_SECONDS * 1000)).toBeNull();
  });

  it("refuses tokens it didn't sign or can't read", () => {
    const token = createDownloadToken({ ...claims, expiresAt: Date.now() / 1000 + 60 });
    const [body, signature] = token.split(".");
    expect(readDownloadToken(`${body}.${signature}x`)).toBeNull();
    expect(readDownloadToken(`${body}x.${signature}`)).toBeNull();
    expect(readDownloadToken(`${token}.extra`)).toBeNull();
    expect(readDownloadToken("")).toBeNull();
  });

  it("answers bad methods and bad links without touching the database", async () => {
    expect(
      (await handleDownload(new Request("http://x/download/t", { method: "POST" }))).status
    ).toBe(405);
    expect((await handleDownload(new Request("http://x/download/nope"))).status).toBe(404);
  });
});

it("downloads the profile and an application, named after what they are", async () => {
  const server = await startTestServer();
  onTestFinished(() => server.close());
  const download = (applicationId: string | null, format: "pdf" | "json") =>
    fetch(createDownloadLink(server.url, { applicationId, format }).url);
  expect((await download(null, "pdf")).status).toBe(422);
  expect((await download("no-such-id", "pdf")).status).toBe(404);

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
