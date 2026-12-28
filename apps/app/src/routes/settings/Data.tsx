import { createSignal, Show } from "solid-js";

import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Copyable } from "../../components/Copyable";
import { describeCopy, type Replacement, RestoreDialog } from "../../components/RestoreDialog";
import { fullTime } from "../../lib/applications";
import { live } from "../../lib/live";
import { MAX_EXPORT_BYTES, RESTORE_PATH, type RestoreReply, TOO_LARGE } from "../../lib/restore";
import { plural } from "../../lib/review";
import { toast } from "../../lib/toast";
import { eraseAllData, exportAllData, undoLastRestore } from "../../server/functions";
import { type DataInfo, getDataInfo } from "../../server/settings-functions";

/** Saves `data` as a JSON file through the browser's download. */
export function saveJson(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Sends the picked file to be restored, or with `?preview` only to be looked at. */
async function send(file: File, query: string): Promise<RestoreReply> {
  // The server refuses it too; this one spares reading it.
  if (file.size > MAX_EXPORT_BYTES) return { ok: false, error: TOO_LARGE };
  const response = await fetch(`${RESTORE_PATH}${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: file,
  });
  if (!response.ok) throw new Error(response.statusText);
  return response.json();
}

// A fresh page load, so nothing on screen still shows what was replaced.
const reload = () => window.location.reload();

export default function Data() {
  let last: DataInfo | null = null;
  // While Tailory isn't running the rest of the page still works, and these rows come once it does.
  const [info, askAgain] = live(
    () => "",
    () =>
      getDataInfo().then(
        (next) => {
          last = next;
          return next;
        },
        (error) => {
          // What fetch throws when nothing answers.
          if (!(error instanceof TypeError)) throw error;
          return last;
        }
      )
  );
  const [exporting, setExporting] = createSignal(false);
  const [erasing, setErasing] = createSignal(false);
  const [reading, setReading] = createSignal(false);
  const [replacement, setReplacement] = createSignal<Replacement | null>(null);
  const [asking, setAsking] = createSignal(false);
  let picker: HTMLInputElement | undefined;

  const ask = (next: Replacement) => {
    setReplacement(next);
    setAsking(true);
  };

  const restore = async (file: File, drops: string | undefined) => {
    let reply: RestoreReply;
    try {
      reply = await send(file, drops ? `?${new URLSearchParams({ drops })}` : "");
    } catch {
      throw new Error("Couldn’t restore. Try again.");
    }
    if (!reply.ok) throw new Error(reply.error);
    reload();
  };

  const pick = async (file: File) => {
    setReading(true);
    try {
      const reply = await send(file, "?preview");
      if (!reply.ok) toast(reply.error, { tone: "error" });
      else if (reply.preview) {
        const { preview } = reply;
        ask({
          ...preview,
          title: "Restore this export?",
          action: "Restore",
          timed: "Exported",
          run: () => restore(file, preview.drops?.exportedAt),
        });
      }
    } catch {
      toast("Couldn’t read that file. Try again.", { tone: "error" });
    } finally {
      setReading(false);
    }
  };

  const undo = async (until: string) => {
    let reply: RestoreReply;
    try {
      reply = await undoLastRestore(until);
    } catch {
      throw new Error("Couldn’t undo the restore. Try again.");
    }
    if (!reply.ok) {
      // The row under the dialog shows what there is to undo now.
      await askAgain();
      throw new Error(reply.error);
    }
    reload();
  };

  const exportEverything = async () => {
    setExporting(true);
    try {
      const file = await exportAllData();
      saveJson(file.fileName, file.data);
    } catch {
      toast("Couldn’t export. Try again.", {
        tone: "error",
        action: { label: "Try again", run: () => void exportEverything() },
      });
    } finally {
      setExporting(false);
    }
  };

  const erase = async () => {
    try {
      await eraseAllData();
    } catch {
      throw new Error("Couldn’t erase your data. Try again.");
    }
    // A fresh page load, so nothing on screen still shows what was erased.
    window.location.assign("/");
  };

  const what = (count: number) =>
    count === 0 ? "your profile" : `your profile and ${plural(count, "application")}`;

  return (
    <Show when={info()}>
      {(info) => (
        <>
          <section class="settings__group" aria-labelledby="settings-data">
            <h2 class="settings__heading" id="settings-data">
              Data
            </h2>
            <div class="settings-rows">
              <div class="settings-row settings-row--path">
                <span class="settings-row__name">Stored on this computer</span>
                <Copyable text={info().folder} name="the folder path" />
              </div>
              <div class="settings-row">
                <div class="settings-row__text">
                  <span class="settings-row__name">Export everything</span>
                  <span class="settings-row__desc">
                    Your profile, applications and recent changes, including deleted text, in one
                    JSON file.
                  </span>
                </div>
                <Button busy={exporting()} onClick={() => void exportEverything()}>
                  Export
                </Button>
              </div>
              <div class="settings-row">
                <div class="settings-row__text">
                  <span class="settings-row__name">Restore from an export</span>
                  <span class="settings-row__desc">
                    Replaces what’s here with a file you exported.
                  </span>
                </div>
                <Button busy={reading()} onClick={() => picker?.click()}>
                  Restore…
                </Button>
                <input
                  ref={(element) => {
                    picker = element;
                  }}
                  type="file"
                  accept=".json,application/json"
                  aria-label="Export file"
                  hidden
                  onChange={(event) => {
                    const [file] = event.currentTarget.files ?? [];
                    // Picking the same file again is a new pick.
                    event.currentTarget.value = "";
                    if (file) void pick(file);
                  }}
                />
              </div>
              <Show when={info().replaced}>
                {(replaced) => (
                  <div class="settings-row">
                    <div class="settings-row__text">
                      <span class="settings-row__name">Undo the last restore</span>
                      <span class="settings-row__desc">
                        Brings back what was here until {fullTime(replaced().exportedAt)}.
                      </span>
                    </div>
                    <Button
                      onClick={() => {
                        // The copy shown: `replaced()` may be another one by the time they confirm.
                        const summary = replaced();
                        ask({
                          title: "Undo the last restore?",
                          action: "Undo restore",
                          summary,
                          undo: info().empty ? null : "here",
                          drops: null,
                          timed: "Here until",
                          run: () => undo(summary.exportedAt),
                        });
                      }}
                    >
                      Undo…
                    </Button>
                  </div>
                )}
              </Show>
            </div>
          </section>
          {/* What can't be undone comes last, and apart. */}
          <div class="settings-rows">
            <div class="settings-row settings-row--danger">
              <div class="settings-row__text">
                <span class="settings-row__name">Erase all data</span>
                <span class="settings-row__desc">
                  Deletes your profile and applications from this computer.
                </span>
              </div>
              <Button variant="danger" onClick={() => setErasing(true)}>
                Erase all data…
              </Button>
            </div>
          </div>

          <ConfirmDialog
            open={erasing()}
            onClose={() => setErasing(false)}
            title="Erase all data?"
            word="erase"
            action="Erase all data"
            onConfirm={erase}
          >
            <p>
              This deletes {what(info().applications)} for good. Export first if you might want them
              back.
            </p>
            <Show when={info().replaced}>
              {(replaced) => (
                <p>
                  The copy Undo holds goes too, and an export doesn’t include it:{" "}
                  {describeCopy(replaced())}.
                </p>
              )}
            </Show>
          </ConfirmDialog>

          <RestoreDialog
            open={asking()}
            replacement={replacement()}
            onClose={() => setAsking(false)}
          />
        </>
      )}
    </Show>
  );
}
