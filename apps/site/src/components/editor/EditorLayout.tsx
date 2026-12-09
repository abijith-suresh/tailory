import { createEffect, createSignal, onSettled, Show } from "solid-js";

import EditorShell from "@/components/editor/EditorShell";
import ResumePreview from "@/components/preview/ResumePreview";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import {
  draftStorageError,
  exportError,
  importError,
  importFeedback,
  otherTabActive,
  setDraftStorageError,
  setExportError,
  setImportError,
  setImportFeedback,
} from "@/store/resume";

type Pane = "editor" | "preview";

const MOBILE_BREAKPOINT = 768;
const OTHER_TAB_MESSAGE = "Tailory is open in another tab. Changes here aren't saved.";

// ── Confidence helpers ────────────────────────────────────────────────────────

function confidenceLabel(score: number): string {
  if (score >= 80) return "High confidence";
  if (score >= 50) return "Medium confidence";
  return "Low confidence — review carefully";
}

function confidenceAccent(score: number): string {
  if (score >= 80) return "#1d6648";
  if (score >= 50) return "#b45309";
  return "#b91c1c";
}

function confidenceBorder(score: number): string {
  if (score >= 80) return "#ccddd4";
  if (score >= 50) return "#fcd34d";
  return "#fca5a5";
}

// ── Toast components ──────────────────────────────────────────────────────────

const TOAST_DISMISS_DELAY = 5000;

function useAutoDismiss(isActive: () => boolean, dismiss: () => void) {
  createEffect(isActive, (active) => {
    if (!active) return;
    const timer = setTimeout(dismiss, TOAST_DISMISS_DELAY);
    return () => clearTimeout(timer);
  });
}

function DismissButton(props: { onDismiss: () => void; class: string }) {
  return (
    <button type="button" onClick={props.onDismiss} class={props.class} aria-label="Dismiss">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  );
}

function ErrorToast(props: {
  message: () => string;
  onDismiss?: () => void;
  persistent?: boolean;
  action?: { label: string; onClick: () => void };
}) {
  useAutoDismiss(
    () => !props.persistent && props.message().length > 0,
    () => props.onDismiss?.()
  );

  return (
    <Show when={props.message()}>
      <div
        role="alert"
        aria-live="assertive"
        class="flex w-full items-start gap-3 rounded-lg border border-red-200 bg-white px-4 py-3 shadow-xl shadow-black/10"
        style={{ "pointer-events": "auto" }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#b91c1c"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="mt-0.5 shrink-0"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <p class="flex-1 text-sm leading-snug text-red-700">{props.message()}</p>
        <Show when={props.action}>
          {(action) => (
            <button
              type="button"
              onClick={() => action().onClick()}
              class="shrink-0 text-sm font-medium text-red-700 underline underline-offset-2 transition-colors hover:text-red-900"
            >
              {action().label}
            </button>
          )}
        </Show>
        <Show when={props.onDismiss}>
          {(onDismiss) => (
            <DismissButton
              onDismiss={onDismiss()}
              class="shrink-0 text-red-400 transition-colors hover:text-red-600"
            />
          )}
        </Show>
      </div>
    </Show>
  );
}

const MAX_LISTED_IGNORED_FIELDS = 5;

function ignoredFieldsMessage(fields: string[]): string {
  const listed = fields.slice(0, MAX_LISTED_IGNORED_FIELDS).join(", ");
  const rest = fields.length - MAX_LISTED_IGNORED_FIELDS;
  const names = rest > 0 ? `${listed}, and ${rest} more` : listed;
  return `Tailory doesn't use these fields, so they weren't imported: ${names}.`;
}

function IgnoredFieldsNotice(props: { fields: string[] }) {
  return (
    <div
      role="status"
      aria-live="polite"
      class="flex w-full items-start gap-3 rounded-lg border bg-white px-4 py-3 shadow-xl shadow-black/10"
      style={{ "border-color": "#fcd34d", "pointer-events": "auto" }}
    >
      <div
        class="mt-0.5 h-4 w-1 shrink-0 rounded-full"
        style={{ background: "#b45309" }}
        aria-hidden="true"
      />
      <p class="flex-1 text-sm leading-snug text-gray-700">{ignoredFieldsMessage(props.fields)}</p>
      <DismissButton
        onDismiss={() => setImportFeedback(null)}
        class="shrink-0 text-gray-400 transition-colors hover:text-gray-600"
      />
    </div>
  );
}

function ImportSuccessToast() {
  useAutoDismiss(
    () => importFeedback() !== null,
    () => setImportFeedback(null)
  );

  return (
    <Show when={importFeedback()}>
      {(feedback) => {
        const fb = feedback();
        if ("ignoredFields" in fb) {
          return <IgnoredFieldsNotice fields={fb.ignoredFields} />;
        }

        const parts: string[] = [];
        if (fb.work > 0) parts.push(`${fb.work} job${fb.work > 1 ? "s" : ""}`);
        if (fb.education > 0) parts.push(`${fb.education} degree${fb.education > 1 ? "s" : ""}`);
        if (fb.skills > 0) parts.push(`${fb.skills} skill${fb.skills > 1 ? "s" : ""}`);
        if (fb.projects > 0) parts.push(`${fb.projects} project${fb.projects > 1 ? "s" : ""}`);
        if (fb.certificates > 0)
          parts.push(`${fb.certificates} cert${fb.certificates > 1 ? "s" : ""}`);

        return (
          <div
            role="status"
            aria-live="polite"
            class="flex w-full items-start gap-3 rounded-lg border bg-white px-4 py-3 shadow-xl shadow-black/10"
            style={{
              "border-color": confidenceBorder(fb.confidence),
              "pointer-events": "auto",
            }}
          >
            {/* Colored left accent bar */}
            <div
              class="mt-0.5 h-4 w-1 shrink-0 rounded-full"
              style={{ background: confidenceAccent(fb.confidence) }}
              aria-hidden="true"
            />
            <div class="flex-1 text-sm leading-snug">
              <span class="font-semibold" style={{ color: confidenceAccent(fb.confidence) }}>
                {confidenceLabel(fb.confidence)}
              </span>
              <span class="ml-1 text-gray-500">
                {parts.length > 0
                  ? `— imported ${parts.join(", ")}.`
                  : "— check each section for accuracy."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setImportFeedback(null)}
              class="shrink-0 text-gray-400 transition-colors hover:text-gray-600"
              aria-label="Dismiss"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        );
      }}
    </Show>
  );
}

function ToastContainer() {
  return (
    <div
      style={{
        position: "fixed",
        top: "60px",
        left: "50%",
        transform: "translateX(-50%)",
        "z-index": "9999",
        display: "flex",
        "flex-direction": "column",
        gap: "8px",
        width: "calc(100% - 2rem)",
        "max-width": "28rem",
        "pointer-events": "none",
      }}
    >
      <ErrorToast message={exportError} onDismiss={() => setExportError("")} />
      <ErrorToast message={importError} onDismiss={() => setImportError("")} />
      <ErrorToast
        message={draftStorageError}
        onDismiss={() => setDraftStorageError("")}
        persistent
      />
      <ErrorToast
        message={() => (otherTabActive() ? OTHER_TAB_MESSAGE : "")}
        action={{ label: "Use this tab", onClick: () => otherTabActive()?.takeOver() }}
        persistent
      />
      <ImportSuccessToast />
    </div>
  );
}

// ── EditorLayout ──────────────────────────────────────────────────────────────

export default function EditorLayout() {
  const [activePane, setActivePane] = createSignal<Pane>("editor");
  const [isMobile, setIsMobile] = createSignal(
    typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT
  );

  onSettled(() => {
    const handler = () => setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  });

  const showEditor = () => !isMobile() || activePane() === "editor";
  const showPreview = () => !isMobile() || activePane() === "preview";

  const focusPaneTab = (pane: Pane) => {
    setActivePane(pane);
    document.getElementById(`${pane}-pane-tab`)?.focus();
  };

  const handlePaneTabKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "End") {
      e.preventDefault();
      focusPaneTab("preview");
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "Home") {
      e.preventDefault();
      focusPaneTab("editor");
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flex: "1",
        "flex-direction": "column",
        overflow: "hidden",
        "min-height": "0",
      }}
    >
      <ToastContainer />

      {/* Panels row */}
      <div
        style={{
          display: "flex",
          flex: "1",
          overflow: "hidden",
          "min-height": "0",
          position: "relative",
        }}
      >
        {/* Editor panel */}
        <div
          id="editor-pane"
          style={{
            display: "flex",
            width: isMobile() ? "100%" : "50%",
            "flex-direction": "column",
            "border-right": isMobile() ? "none" : "1px solid #ccddd4",
            overflow: "hidden",
            opacity: showEditor() ? "1" : "0",
            "pointer-events": showEditor() ? "auto" : "none",
            transform: showEditor() ? "translateX(0)" : "translateX(-12px)",
            transition: "opacity 180ms ease, transform 180ms ease",
            position: isMobile() ? "absolute" : "relative",
            inset: isMobile() ? "0" : "auto",
          }}
          role="region"
          aria-label="Resume editor"
          aria-hidden={!showEditor() ? "true" : "false"}
          inert={!showEditor()}
        >
          <ErrorBoundary>
            <EditorShell />
          </ErrorBoundary>
        </div>

        {/* Preview panel */}
        <div
          id="preview-pane"
          style={{
            display: "flex",
            width: isMobile() ? "100%" : "50%",
            "flex-direction": "column",
            overflow: "hidden",
            opacity: showPreview() ? "1" : "0",
            "pointer-events": showPreview() ? "auto" : "none",
            transform: showPreview() ? "translateX(0)" : "translateX(12px)",
            transition: "opacity 180ms ease, transform 180ms ease",
            position: isMobile() ? "absolute" : "relative",
            inset: isMobile() ? "0" : "auto",
          }}
          role="region"
          aria-label="Resume preview"
          aria-hidden={!showPreview() ? "true" : "false"}
          inert={!showPreview()}
        >
          <ErrorBoundary>
            <ResumePreview />
          </ErrorBoundary>
        </div>
      </div>

      {/* Mobile tab bar — part of normal flow (not fixed), sits below panels */}
      <Show when={isMobile()}>
        <div
          style={{ background: "#f4f8f5", "flex-shrink": "0" }}
          class="border-t border-[#ccddd4]"
        >
          <div class="flex" role="tablist" aria-label="Switch between editor and preview">
            <button
              id="editor-pane-tab"
              role="tab"
              aria-selected={activePane() === "editor" ? "true" : "false"}
              aria-controls="editor-pane"
              tabindex={activePane() === "editor" ? 0 : -1}
              class="flex flex-1 flex-col items-center gap-1 rounded-md py-3 text-xs font-medium transition-colors active:scale-[0.97] hover:bg-[#dceae2]"
              style={{
                color: activePane() === "editor" ? "#1d6648" : "#5a7a68",
                "background-color": activePane() === "editor" ? "#edf4f0" : "transparent",
              }}
              onClick={() => setActivePane("editor")}
              onKeyDown={handlePaneTabKeyDown}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              Edit
            </button>

            <button
              id="preview-pane-tab"
              role="tab"
              aria-selected={activePane() === "preview" ? "true" : "false"}
              aria-controls="preview-pane"
              tabindex={activePane() === "preview" ? 0 : -1}
              class="flex flex-1 flex-col items-center gap-1 rounded-md py-3 text-xs font-medium transition-colors active:scale-[0.97] hover:bg-[#dceae2]"
              style={{
                color: activePane() === "preview" ? "#1d6648" : "#5a7a68",
                "background-color": activePane() === "preview" ? "#edf4f0" : "transparent",
              }}
              onClick={() => setActivePane("preview")}
              onKeyDown={handlePaneTabKeyDown}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Preview
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
