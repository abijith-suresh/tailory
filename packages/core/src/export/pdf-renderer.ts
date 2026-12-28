import type { Content, Margins, TDocumentDefinitions } from "pdfmake/interfaces";
import type {
  ResumeEntryModel,
  ResumeLineModel,
  ResumeRenderModel,
  ResumeSectionModel,
} from "../templates/render-model.ts";
import {
  getContentWidth,
  renderBulletLines,
  renderDivider,
  renderEntryHeader,
  SEPARATOR,
  spacing,
} from "./template-helpers.ts";
import { textWidth } from "./text-width.ts";

/** The font family every template renders with; the browser registers its files before export. */
export const PDF_FONT_FAMILY = "Roboto";

/**
 * Marks nodes with the part of the resume they print: a section key, `section/itemId` for one entry,
 * or `section/itemId/lineId` for a line under it. A node already marked keeps its own mark. `buildPdfDocument` turns the marks into block
 * ids, so the preview can find them.
 */
function mark(nodes: Content[], anchor: string): Content[] {
  return nodes.map((node) =>
    typeof node === "object" && node !== null && !Array.isArray(node) && !("anchor" in node)
      ? ({ ...node, anchor } as unknown as Content)
      : node
  );
}

const entryAnchor = (section: ResumeSectionModel, entry: ResumeEntryModel) =>
  entry.itemId ? `${section.id}/${entry.itemId}` : section.id;

/** A margin, not an empty line: at the foot of a page a line would move on and open the next one. */
const space = (points: number) => ({ stack: [], margin: spacing.after(points) }) satisfies Content;

const hasBody = (entry: ResumeEntryModel) =>
  Boolean(entry.body || entry.details?.length || entry.bullets?.length || entry.address);

function renderEntryBody(
  section: ResumeSectionModel,
  entry: ResumeEntryModel,
  bulletStyle: string,
  bodyStyle: string
): Content[] {
  const markLines = (lines: ResumeLineModel[] | undefined, nodes: Content[]) =>
    nodes.flatMap((node, index) => {
      const lineId = lines?.[index]?.lineId;
      return entry.itemId && lineId
        ? mark([node], `${entryAnchor(section, entry)}/${lineId}`)
        : [node];
    });
  return [
    ...(entry.body ? [{ text: entry.body, style: bodyStyle } satisfies Content] : []),
    ...markLines(
      entry.details,
      (entry.details ?? []).map(({ text }) => ({ text, style: bodyStyle }) satisfies Content)
    ),
    ...markLines(
      entry.bullets,
      renderBulletLines(
        entry.bullets?.map(({ text }) => text),
        { marker: "-", style: bulletStyle }
      )
    ),
    ...(entry.address ? [{ ...entry.address, style: "link" } satisfies Content] : []),
    ...(entry.spacerAfter ? [space(entry.spacerAfter)] : []),
  ];
}

function renderMinimalSection(section: ResumeSectionModel, model: ResumeRenderModel): Content {
  const body =
    section.kind === "text"
      ? [{ text: section.text ?? "", style: "body" } satisfies Content]
      : (section.entries ?? []).flatMap((entry) =>
          mark(
            [
              ...renderEntryHeader({
                hasBody: hasBody(entry),
                dateStyle: "date",
                dateText: entry.meta,
                margin: spacing.before(6),
                pageMargins: model.pageMargins,
                subtitle: entry.subtitle,
                subtitleMode: entry.subtitleMode ?? "stacked",
                title: entry.title,
                titleLink: entry.titleLink,
                titleStyle: "entryTitle",
              }),
              ...renderEntryBody(section, entry, "body", "body"),
            ],
            entryAnchor(section, entry)
          )
        );

  return {
    anchor: section.id,
    stack: [
      { text: section.title.toUpperCase(), style: "sectionTitle", headlineLevel: 1 },
      ...body,
    ],
    margin: spacing.after(8),
  } as unknown as Content;
}

function renderModernSection(section: ResumeSectionModel, model: ResumeRenderModel): Content[] {
  const title = {
    anchor: section.id,
    stack: [
      { text: section.title.toUpperCase(), style: "sectionTitle", headlineLevel: 1 },
      {
        ...(renderDivider({
          color: model.design.accentColor,
          lineWidth: 1,
          margin: spacing.before(6),
          pageMargins: model.pageMargins,
        }) as object),
        headlineLevel: 1,
      } as Content,
    ],
  } as unknown as Content;

  const body =
    section.kind === "text"
      ? // The same gap under the rule as above a section's first entry.
        mark([{ text: section.text ?? "", style: "body", margin: spacing.before(6) }], section.id)
      : (section.entries ?? []).flatMap((entry) =>
          mark(
            [
              ...renderEntryHeader({
                hasBody: hasBody(entry),
                dateStyle: "dateRange",
                dateText: entry.meta,
                margin: spacing.before(6),
                pageMargins: model.pageMargins,
                subtitle: entry.subtitle,
                subtitleMode: entry.subtitleMode ?? "stacked",
                subtitleStyle: "entrySubtitle",
                title: entry.title,
                titleLink: entry.titleLink,
                titleStyle: "entryTitle",
              }),
              ...renderEntryBody(section, entry, "bullet", "body"),
            ],
            entryAnchor(section, entry)
          )
        );

  return [title, ...body, space(12)];
}

function renderCompactSection(section: ResumeSectionModel, model: ResumeRenderModel): Content[] {
  const body =
    section.kind === "text"
      ? [{ text: section.text ?? "", style: "body" } satisfies Content]
      : (section.entries ?? []).flatMap((entry) =>
          mark(
            [
              ...renderEntryHeader({
                hasBody: hasBody(entry),
                dateStyle: "date",
                dateText: entry.meta,
                margin: spacing.before(3),
                pageMargins: model.pageMargins,
                subtitle: entry.subtitle,
                subtitleMode: entry.subtitleMode ?? "stacked",
                subtitleStyle: "role",
                title: entry.title,
                titleLink: entry.titleLink,
                // A project's name stays bold with or without roles beside it.
                titleStyle: entry.subtitle || section.id === "projects" ? "company" : "body",
              }),
              ...renderEntryBody(section, entry, "body", "body"),
            ],
            entryAnchor(section, entry)
          )
        );

  return mark(
    [
      {
        text: section.title.toUpperCase(),
        style: "sectionTitle",
        headlineLevel: 1,
      } satisfies Content,
      ...body,
      space(4),
      ...(section.dividerAfter
        ? [
            renderDivider({
              color: "#d1d5db",
              pageMargins: model.pageMargins,
            }),
          ]
        : []),
    ],
    section.id
  );
}

/** The size the contact line prints at, in every template. */
const CONTACT_PT = 9;

function renderContactLine(
  model: ResumeRenderModel,
  style: string,
  margin?: Margins
): Content | null {
  const items = model.header.contactItems;
  if (!items?.length) return null;

  const room = getContentWidth(model.pageMargins);
  const text: Content = items.flatMap(({ text, link }, index) => {
    // An item stays on one line, with the bar after it, unless it is too wide to have a line.
    const after = index < items.length - 1 ? SEPARATOR.trimEnd() : "";
    const noWrap = textWidth(text + after, CONTACT_PT) <= room;
    const part = { text, ...(link && { link }), noWrap };
    return index === 0 ? [part] : [SEPARATOR, part];
  });

  return { text, style, ...(margin ? { margin } : {}) } satisfies Content;
}

export function renderPdfResumeModel(model: ResumeRenderModel): TDocumentDefinitions {
  if (model.template === "modern") {
    return {
      content: [
        {
          anchor: "basics",
          stack: [
            { text: model.header.name, style: "name" },
            model.header.label ? { text: model.header.label, style: "label" } : null,
            renderContactLine(model, "contactLine"),
          ].filter(Boolean) as Content[],
          margin: spacing.after(16),
        } as Content,
        ...model.sections.flatMap((section) => renderModernSection(section, model)),
      ],
      styles: {
        name: { fontSize: 22, bold: true, color: "#111827", lineHeight: 1.2 },
        label: { fontSize: 12, color: "#6b7280", margin: [0, 2, 0, 0] },
        contactLine: { fontSize: CONTACT_PT, color: "#6b7280", margin: [0, 1, 0, 0] },
        sectionTitle: {
          fontSize: 10,
          bold: true,
          color: model.design.accentColor,
          margin: [0, 8, 0, 3],
        },
        entryTitle: { fontSize: 11, bold: true, color: "#111827" },
        entrySubtitle: { fontSize: 10, italics: true, color: "#6b7280", margin: [0, 1, 0, 2] },
        dateRange: { fontSize: 9, color: "#6b7280" },
        body: { fontSize: 10, color: "#111827", lineHeight: 1.4 },
        bullet: { fontSize: 10, color: "#111827", lineHeight: 1.4 },
        link: { fontSize: 9, color: model.design.accentColor, decoration: "underline" },
      },
      defaultStyle: { font: PDF_FONT_FAMILY, fontSize: 10 },
      pageMargins: model.pageMargins,
      pageSize: "A4",
    };
  }

  if (model.template === "compact-ats") {
    const contact = renderContactLine(model, "contact", spacing.y(1, 8));
    return {
      content: [
        ...mark(
          [{ text: model.header.name, style: "name" }, ...(contact ? [contact] : [])],
          "basics"
        ),
        ...(model.header.dividerAfter
          ? mark(
              [
                renderDivider({
                  color: "#d1d5db",
                  pageMargins: model.pageMargins,
                }),
              ],
              "basics"
            )
          : []),
        ...model.sections.flatMap((section) => renderCompactSection(section, model)),
      ],
      styles: {
        name: { fontSize: 16, bold: true, color: "#000000" },
        contact: { fontSize: CONTACT_PT, color: "#374151" },
        sectionTitle: {
          fontSize: 10,
          bold: true,
          color: model.design.accentColor,
          decoration: "underline",
          margin: [0, 6, 0, 3],
        },
        company: { fontSize: 10, bold: true, color: "#111827" },
        role: { fontSize: 9, italics: true, color: "#374151", margin: [0, 1, 0, 1] },
        date: { fontSize: 9, color: "#6b7280" },
        body: { fontSize: 9.5, color: "#111827", lineHeight: 1.35 },
        link: { fontSize: 9, color: model.design.accentColor, decoration: "underline" },
      },
      defaultStyle: { font: PDF_FONT_FAMILY, fontSize: 9.5 },
      pageMargins: model.pageMargins,
      pageSize: "A4",
    };
  }

  return {
    content: [
      {
        anchor: "basics",
        stack: [
          { text: model.header.name, style: "name" },
          model.header.label ? { text: model.header.label, style: "label" } : null,
          renderContactLine(model, "contact"),
        ].filter(Boolean) as Content[],
        margin: spacing.after(20),
      } as Content,
      ...model.sections.map((section) => renderMinimalSection(section, model)),
    ],
    styles: {
      name: { fontSize: 20, bold: true, color: "#111827" },
      label: { fontSize: 11, color: "#6b7280", margin: [0, 2, 0, 0] },
      contact: { fontSize: CONTACT_PT, color: "#6b7280", margin: [0, 2, 0, 0] },
      sectionTitle: {
        fontSize: 9,
        bold: true,
        color: model.design.accentColor,
        margin: [0, 10, 0, 4],
      },
      entryTitle: { fontSize: 10, bold: true, color: "#111827" },
      date: { fontSize: 9, color: "#9ca3af" },
      body: { fontSize: 10, color: "#374151", lineHeight: 1.4 },
      link: { fontSize: 9, color: model.design.accentColor, decoration: "underline" },
    },
    defaultStyle: { font: PDF_FONT_FAMILY, fontSize: 10 },
    pageMargins: model.pageMargins,
    pageSize: "A4",
  };
}
