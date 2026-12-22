/**
 * DOCX export with the `docx` package (MIT), from the same render model as
 * the PDF. ATS-safe per appendix 04 §5.3: real Heading styles, Word's
 * native bulleted list, contact details in the body (no page headers or
 * footers), and no tables or text boxes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Document, HeadingLevel, Packer, Paragraph, Tab, TabStopPosition, TabStopType, TextRun } from "docx";

import type { RenderModel } from "./model";

function docxVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "node_modules", "docx", "package.json"), "utf8")) as { version?: string };
    return pkg.version ? `docx@${pkg.version}` : "docx";
  } catch {
    return "docx";
  }
}

const FONT = "Calibri";
const RIGHT_TAB = [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }];

function heading(text: string): Paragraph {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240, after: 80 }, children: [new TextRun({ text, bold: true, font: FONT, size: 24 })] });
}

/** "Bold lead, rest<TAB>right-aligned" lines for roles and education. */
function leadLine(bold: string, rest: string[], right: string): Paragraph {
  const children: Array<TextRun> = [new TextRun({ text: bold, bold: true, font: FONT })];
  for (const part of rest) if (part) children.push(new TextRun({ text: `, ${part}`, font: FONT }));
  if (right) children.push(new TextRun({ children: [new Tab(), right], font: FONT }));
  return new Paragraph({ tabStops: RIGHT_TAB, spacing: { before: 160, after: 60 }, keepNext: true, children });
}

export async function renderDocx(model: RenderModel): Promise<{ bytes: Uint8Array; renderer: string }> {
  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 60 }, children: [new TextRun({ text: model.name, bold: true, font: FONT, size: 36 })] }),
    new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: model.contact.join(" | "), font: FONT })] }),
  ];

  if (model.experience.length > 0) {
    children.push(heading(model.headings.experience));
    for (const role of model.experience) {
      children.push(leadLine(role.title, [role.employer, role.location ?? ""], role.dates));
      for (const bullet of role.bullets) {
        children.push(new Paragraph({ bullet: { level: 0 }, spacing: { after: 40 }, children: [new TextRun({ text: bullet, font: FONT })] }));
      }
    }
  }
  if (model.skills.length > 0) {
    children.push(heading(model.headings.skills));
    for (const line of model.skills) {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: `${line.category}:`, bold: true, font: FONT }), new TextRun({ text: ` ${line.names}`, font: FONT })],
        }),
      );
    }
  }
  if (model.education.length > 0) {
    children.push(heading(model.headings.education));
    for (const entry of model.education) children.push(leadLine(entry.institution, [entry.detail], entry.dates));
  }
  if (model.certifications.length > 0) {
    children.push(heading(model.headings.certifications));
    for (const entry of model.certifications) children.push(leadLine(entry.name, [entry.detail], ""));
  }

  const document = new Document({
    creator: model.name,
    title: model.title,
    description: "Resume",
    styles: { default: { document: { run: { font: FONT, size: 21 } } } },
    sections: [{ properties: { page: { margin: { top: 864, bottom: 864, left: 1008, right: 1008 } } }, children }],
  });
  const buffer = await Packer.toBuffer(document);
  return { bytes: new Uint8Array(buffer), renderer: docxVersion() };
}
