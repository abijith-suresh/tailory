import { createSignal } from "solid-js";

import { Icon } from "../Icon";

const IMPORT_ACCEPT =
  ".pdf,.docx,.json,application/pdf,application/json,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Reads a resume file in the browser. */
export const readFile = async (file: File) => {
  // Keeps the PDF and Word readers out of the server's bundle.
  if (import.meta.env.SSR) throw new Error("Files are read in the browser only");
  try {
    const { readResumeFile } = await import("../../lib/import/import-file");
    return await readResumeFile(file);
  } catch {
    // What reads files loads on first use, from the server.
    return {
      ok: false as const,
      error: `Couldn’t open ${file.name}. Reload the page, then try again.`,
    };
  }
};

/** Where a resume file is dropped or chosen. */
export function FileDrop(props: { onFile: (file: File) => void }) {
  const [over, setOver] = createSignal(false);
  const hover = (event: DragEvent) => {
    event.preventDefault();
    setOver(true);
  };
  const take = (file: File | undefined) => {
    if (file) props.onFile(file);
  };
  return (
    <label
      class={["import-drop", { "import-drop--over": over() }]}
      onDragEnter={hover}
      onDragOver={hover}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(event.dataTransfer?.files[0]);
      }}
    >
      <Icon name="upload" class="import-drop__icon" />
      <span class="import-drop__title">Drop your resume here</span>
      <span class="button button--primary">Choose a file</span>
      <span class="import-drop__text">PDF, Word (.docx) or JSON Resume</span>
      <input
        type="file"
        class="visually-hidden"
        accept={IMPORT_ACCEPT}
        data-step-focus="pick"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          take(file);
        }}
      />
    </label>
  );
}

/** Takes the place of FileDrop while the file is read. The page gives it focus and a status. */
export function ReadingFile(props: { name: string }) {
  return (
    <>
      <p class="import-reading" tabindex="-1" data-step-focus="reading">
        Reading <b>{props.name}</b>
      </p>
      <div class="import-progress" aria-hidden="true">
        <span />
      </div>
    </>
  );
}
