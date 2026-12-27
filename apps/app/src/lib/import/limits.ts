/** Upper bound on extracted text, shared by the PDF and DOCX extractors. */
export const MAX_EXTRACTED_TEXT_LENGTH = 250_000;

export const tooMuchText = (fileName: string) =>
  new Error(`${fileName} has too much text for a resume. Choose a shorter file.`);
