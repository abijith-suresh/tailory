import type { JSX } from "@solidjs/web";
import {
  buildResumeRenderModel,
  type ResumeDesignSettings,
  type ResumeEntryModel,
  type ResumeSchema,
  type ResumeSectionModel,
} from "@tailory/core";
import { type Component, For, omit, Show } from "solid-js";

/** What an agent did to a bullet, drawn the way the app marks a change waiting for review. */
export interface LineMark {
  reworded?: boolean;
  /** How many bullets were left out under this one. */
  leftOutAfter?: number;
}

export interface ResumeDocumentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  design: ResumeDesignSettings;
  resume: ResumeSchema;
  /** Marks for bullets, by their printed text. */
  marks?: Record<string, LineMark>;
}

function renderSectionTitle(
  section: ResumeSectionModel,
  template: ResumeDesignSettings["template"],
  accentColor: string
) {
  if (template === "modern") {
    return (
      <h2
        class="resume-document__section-title mb-1 border-b pb-0.5 text-xs font-bold uppercase tracking-widest"
        style={{ color: accentColor, "border-color": "#ccddd4" }}
      >
        {section.title}
      </h2>
    );
  }

  if (template === "compact-ats") {
    return (
      <h2
        class="resume-document__section-title mb-1 text-xs font-bold uppercase underline"
        style={{ color: accentColor }}
      >
        {section.title}
      </h2>
    );
  }

  return (
    <h2
      class="resume-document__section-title mb-1 text-xs font-bold uppercase tracking-widest"
      style={{ color: accentColor }}
    >
      {section.title}
    </h2>
  );
}

function renderEntry(
  entry: ResumeEntryModel,
  template: ResumeDesignSettings["template"],
  accentColor: string,
  marks: Record<string, LineMark>
) {
  const titleClass =
    template === "compact-ats"
      ? entry.subtitle
        ? "resume-document__entry-title text-xs font-semibold"
        : "resume-document__entry-title text-[13px]"
      : "resume-document__entry-title text-xs font-semibold";

  return (
    <div class={`resume-document__entry ${template === "compact-ats" ? "mb-1.5" : "mb-2"}`}>
      <div class="resume-document__entry-header flex items-baseline justify-between gap-4">
        <span class={titleClass}>
          {entry.title}
          <Show when={entry.subtitle && entry.subtitleMode === "inline"}>
            <span class="text-gray-600"> {`- ${entry.subtitle}`}</span>
          </Show>
        </span>
        <Show when={entry.meta}>
          <span class="resume-document__entry-date shrink-0 text-xs text-gray-400">
            {entry.meta}
          </span>
        </Show>
      </div>
      <Show when={entry.subtitle && entry.subtitleMode === "stacked"}>
        <p class="resume-document__entry-subtitle text-xs italic text-gray-600">{entry.subtitle}</p>
      </Show>
      <Show when={entry.body}>
        <p class="resume-document__entry-text mt-1 text-gray-700">{entry.body}</p>
      </Show>
      <For each={entry.details ?? []}>
        {(detail) => <p class="resume-document__entry-text text-gray-700">{detail.text}</p>}
      </For>
      <Show when={(entry.bullets?.length ?? 0) > 0}>
        <ul class="resume-document__highlights mt-1 space-y-0.5 text-gray-700">
          <For each={entry.bullets?.map(({ text }) => text)}>
            {(highlight) => (
              <li class="resume-document__highlight relative flex gap-2 leading-snug">
                <span aria-hidden="true">-</span>
                <span class={marks[highlight]?.reworded ? "mark-reworded" : undefined}>
                  {highlight}
                </span>
                <Show when={marks[highlight]?.leftOutAfter}>
                  {(count) => (
                    <span class="mark-left-out">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <circle cx="4.5" cy="4.5" r="2" />
                        <circle cx="4.5" cy="11.5" r="2" />
                        <path d="M6.2 5.7 13.5 12M6.2 10.3 13.5 4" />
                      </svg>
                      <Show when={count() > 1}>{count()}</Show>
                    </span>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={entry.address}>
        <p class="resume-document__link mt-0.5 text-xs" style={{ color: accentColor }}>
          {entry.address?.text}
        </p>
      </Show>
    </div>
  );
}

const ResumeDocument: Component<ResumeDocumentProps> = (props) => {
  const local = props;
  const rest = omit(props, "class", "design", "resume", "marks");

  const model = () => buildResumeRenderModel(local.resume, local.design);
  const headerClass = () =>
    local.design.template === "modern"
      ? "resume-document__header mb-4 border-b-2 pb-3"
      : local.design.template === "compact-ats"
        ? "resume-document__header mb-2"
        : "resume-document__header mb-6";
  const sectionClass = () =>
    `resume-document__section ${local.design.template === "compact-ats" ? "mb-3" : "mb-5"}`;
  const nameClass = () =>
    local.design.template === "compact-ats"
      ? "resume-document__name text-lg font-bold leading-tight"
      : "resume-document__name text-2xl font-bold leading-tight";

  return (
    <div
      {...rest}
      class={`resume-document resume-document--${local.design.template} ${local.class ?? ""}`.trim()}
      style={{ "--resume-accent": local.design.accentColor }}
    >
      <div
        class={headerClass()}
        style={
          local.design.template === "modern" ? { "border-color": local.design.accentColor } : {}
        }
      >
        <h1 class={nameClass()}>{model().header.name || "Your Name"}</h1>
        <Show when={model().header.label}>
          <p class="resume-document__label mt-0.5 text-xs text-gray-500">{model().header.label}</p>
        </Show>
        <Show when={model().header.contactItems?.length}>
          <p class="resume-document__contact mt-1 text-xs text-gray-500">
            {model()
              .header.contactItems?.map((item) => item.text)
              .join(" | ")}
          </p>
        </Show>
        <Show when={model().header.dividerAfter}>
          <div class="mt-2 border-b" style={{ "border-color": "#d1d5db" }} />
        </Show>
      </div>

      <For each={model().sections}>
        {(section) => (
          <section class={sectionClass()}>
            {renderSectionTitle(section, local.design.template, local.design.accentColor)}
            <Show
              when={section.kind === "text"}
              fallback={
                <For each={section.entries ?? []}>
                  {(entry) =>
                    renderEntry(
                      entry,
                      local.design.template,
                      local.design.accentColor,
                      local.marks ?? {}
                    )
                  }
                </For>
              }
            >
              <p class="resume-document__entry-text leading-relaxed text-gray-700">
                {section.text}
              </p>
            </Show>
            <Show when={section.dividerAfter}>
              <div class="mt-2 border-b" style={{ "border-color": "#d1d5db" }} />
            </Show>
          </section>
        )}
      </For>
    </div>
  );
};

export default ResumeDocument;
