import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ResumeExportValidationError } from "@tailory/core";

import { DataError, getApplication, getProfile } from "./data";
import { renderJsonResume, renderPdf } from "./render";
import { getDb } from "./state";

// A resume as a file: for `tailory profile export` and `application export`, and for the web app's
// Download buttons. A button's link holds a token naming the resume and the format, signed with a
// key this process made at start-up and good for an hour. Links stop working when Tailory stops. The
// download renders the resume as it is then.

export const DOWNLOAD_PATH = "/download/";

/** How long a download link works. */
export const DOWNLOAD_TTL_SECONDS = 60 * 60;

export type DownloadFormat = "pdf" | "json";

export type DownloadClaims = {
  /** The application, or null for the bare profile. */
  applicationId: string | null;
  format: DownloadFormat;
  /** Unix seconds. */
  expiresAt: number;
};

const signingKey = randomBytes(32);

const sign = (body: string) => createHmac("sha256", signingKey).update(body).digest();

export const createDownloadToken = (claims: DownloadClaims): string => {
  const body = Buffer.from(
    JSON.stringify({
      a: claims.applicationId,
      f: claims.format,
      e: claims.expiresAt,
    })
  ).toString("base64url");
  return `${body}.${sign(body).toString("base64url")}`;
};

/** The claims of a token this server signed and that hasn't expired, or null. */
export const readDownloadToken = (token: string, now = Date.now()): DownloadClaims | null => {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = sign(body);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let raw: { a?: unknown; f?: unknown; e?: unknown };
  try {
    raw = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    !(raw.a === null || typeof raw.a === "string") ||
    (raw.f !== "pdf" && raw.f !== "json") ||
    typeof raw.e !== "number" ||
    raw.e * 1000 <= now
  ) {
    return null;
  }
  return { applicationId: raw.a, format: raw.f, expiresAt: raw.e };
};

/** A download link for `origin`, good for DOWNLOAD_TTL_SECONDS. */
export const createDownloadLink = (
  origin: string,
  claims: Omit<DownloadClaims, "expiresAt">,
  now = Date.now()
) => {
  const expiresAt = Math.floor(now / 1000) + DOWNLOAD_TTL_SECONDS;
  const token = createDownloadToken({ ...claims, expiresAt });
  return {
    url: `${origin}${DOWNLOAD_PATH}${token}`,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  };
};

const slug = (...parts: (string | undefined)[]) =>
  parts
    .filter(Boolean)
    .join(" ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // An accent on its own, so é is e.
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "resume";

/**
 * An application's resume as a file, or the profile's when `applicationId` is null. Throws
 * DataError for an unknown application and ResumeExportValidationError for a resume that has
 * nothing to print yet.
 */
export const exportFile = async (applicationId: string | null, format: DownloadFormat) => {
  const ctx = { db: getDb() };
  const application = applicationId ? getApplication(ctx, applicationId) : null;
  const { resume: profile } = getProfile(ctx);
  const name = slug(profile.basics.name, application?.company, application?.role);
  const body =
    format === "pdf"
      ? await renderPdf(profile, application)
      : `${JSON.stringify(renderJsonResume(profile, application), null, 2)}\n`;
  return { name: `${name}.${format}`, body: Buffer.from(body) };
};

const plain = (status: number, text: string) =>
  new Response(`${text}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

/** Serves GET /download/<token>. */
export const handleDownload = async (request: Request): Promise<Response> => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(405, "Method not allowed");
  }
  const token = new URL(request.url).pathname.slice(DOWNLOAD_PATH.length);
  const claims = readDownloadToken(token);
  if (!claims) {
    return plain(
      404,
      "This download link is invalid or has expired. Download it again from Tailory."
    );
  }
  try {
    const { name, body } = await exportFile(claims.applicationId, claims.format);
    return new Response(body, {
      headers: {
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "content-type":
          claims.format === "pdf" ? "application/pdf" : "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${name}"`,
      },
    });
  } catch (error) {
    if (error instanceof DataError) return plain(404, "This application no longer exists.");
    if (error instanceof ResumeExportValidationError) return plain(422, error.message);
    throw error;
  }
};
