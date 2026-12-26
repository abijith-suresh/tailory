// How wide text prints in Roboto, the templates' font. pdfmake can't be asked from a document
// definition, and core never loads it, so this is the font's own table for the ASCII characters.

const UNITS_PER_EM = 2048;

/** Advance widths of Roboto Regular, from the space (32) to the tilde (126). */
const ADVANCE = [
  508, 528, 656, 1261, 1151, 1500, 1274, 358, 701, 713, 882, 1162, 403, 566, 540, 845, 1151, 1151,
  1151, 1151, 1151, 1151, 1151, 1151, 1151, 1151, 496, 433, 1041, 1124, 1071, 968, 1839, 1336, 1276,
  1333, 1344, 1164, 1132, 1395, 1461, 557, 1130, 1285, 1103, 1788, 1461, 1409, 1292, 1409, 1262,
  1216, 1222, 1328, 1304, 1817, 1284, 1230, 1227, 543, 841, 543, 856, 924, 633, 1114, 1150, 1072,
  1155, 1086, 712, 1150, 1128, 498, 490, 1038, 498, 1796, 1131, 1168, 1150, 1164, 694, 1057, 670,
  1129, 992, 1539, 1016, 969, 1016, 693, 500, 693, 1393,
];

/**
 * The width of `text` in points at `size`, without kerning. An accented letter counts as its
 * letter, and a character outside the table as a full square.
 */
export function textWidth(text: string, size: number): number {
  let units = 0;
  for (const character of text.normalize("NFD").replace(/\p{Diacritic}/gu, "")) {
    const code = character === "\u00a0" ? 32 : (character.codePointAt(0) as number);
    units += ADVANCE[code - 32] ?? UNITS_PER_EM;
  }
  return (units / UNITS_PER_EM) * size;
}
