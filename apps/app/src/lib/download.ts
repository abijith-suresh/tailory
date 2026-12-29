import { getDownloadUrl } from "../server/functions";
import { toast } from "./toast";

/** Downloads an application's resume, or the profile's for a null id. */
export async function startDownload(id: string | null, format: "pdf" | "json" = "pdf") {
  try {
    window.location.assign(await getDownloadUrl(id, format));
  } catch {
    toast("Couldn’t start the download. Try again.", { tone: "error" });
  }
}
