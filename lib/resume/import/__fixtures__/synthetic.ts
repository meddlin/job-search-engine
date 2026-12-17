/**
 * Builds small synthetic resumes in memory for tests and local checks. Never
 * put a real resume in this repository.
 */
import { crc32 } from "node:zlib";

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const WIN_ANSI: Record<string, number> = {
  "•": 0x95, // •
  "–": 0x96, // –
  "—": 0x97, // —
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
};

function pdfString(text: string): string {
  let out = "";
  for (const char of text) {
    const code = WIN_ANSI[char] ?? char.charCodeAt(0);
    if (code > 0xff) throw new Error(`makePdf can't encode ${JSON.stringify(char)}`);
    const byte = String.fromCharCode(code);
    out += byte === "(" || byte === ")" || byte === "\\" ? `\\${byte}` : byte;
  }
  return `(${out})`;
}

/** A text-based PDF with one page per entry of `pages`, one line per string. */
export function makePdf(pages: string[][]): Uint8Array {
  const objects: string[] = [];
  const pageIds: number[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES_PLACEHOLDER");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  for (const lines of pages) {
    const stream = ["BT", "/F1 11 Tf", "14 TL", "72 760 Td", ...lines.map((line) => `${pdfString(line)} Tj T*`), "ET"].join("\n");
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(
      add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}

// ---------------------------------------------------------------------------
// ZIP / DOCX
// ---------------------------------------------------------------------------

export interface ZipInput {
  name: string;
  data: Uint8Array | string;
  /** Lie about the expanded size in the central directory (zip-bomb tests). */
  declaredSize?: number;
}

/** A ZIP archive with stored (uncompressed) entries. */
export function makeZip(inputs: ZipInput[]): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const input of inputs) {
    const name = Buffer.from(input.name, "utf8");
    const data = typeof input.data === "string" ? Buffer.from(input.data, "utf8") : Buffer.from(input.data);
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(input.declaredSize ?? data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(inputs.length, 8);
  end.writeUInt16LE(inputs.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, directory, end]));
}

function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function docxParts(paragraphs: string[]): ZipInput[] {
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`)
    .join("");
  return [
    {
      name: "[Content_Types].xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        "</Types>",
    },
    {
      name: "_rels/.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>",
    },
    {
      name: "word/document.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body>${body}</w:body></w:document>`,
    },
  ];
}

/** A minimal Word document with one paragraph per string. */
export function makeDocx(paragraphs: string[]): Uint8Array {
  return makeZip(docxParts(paragraphs));
}

// ---------------------------------------------------------------------------
// A made-up candidate
// ---------------------------------------------------------------------------

export const SYNTHETIC_RESUME_LINES = [
  "Jordan Example",
  "jordan.example@example.com | (555) 010-4477 | Springfield, IL | github.com/jordan-example",
  "EXPERIENCE",
  "Senior Software Engineer, Contoso Robotics",
  "Jan 2021 – Present | Remote",
  "• Led migration of 40 services from VMs to k8s, cutting deploy time by 60%",
  "• Built a threat modeling program adopted by 12 product teams",
  "• Added SAST with Semgrep to CI/CD for every repository",
  "Software Engineer, Fabrikam Payments",
  "06/2017 – 12/2020 | Austin, TX",
  "• Designed a Python service that reconciled $2M in daily card transactions",
  "• Reduced p99 API latency from 900 ms to 250 ms with Redis caching",
  "EDUCATION",
  "B.S. Computer Science, State University, 2017",
  "CERTIFICATIONS",
  "OSCP, Offensive Security, 2022",
  "SKILLS",
  "Python, Go, Kubernetes, Terraform, AWS, Threat Modeling, Burp Suite",
];
