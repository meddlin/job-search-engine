import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { MAX_RESUME_BYTES } from "@/lib/resume/import/detect";
import { listDocuments, uploadResume } from "@/lib/resume/import/pipeline";
import { readLimitedBody, rejectCrossSite } from "@/lib/resume/http";

export const runtime = "nodejs";

/** Room for the multipart envelope around a file at the size cap. */
const MAX_UPLOAD_BODY = MAX_RESUME_BYTES + 64 * 1024;
const TOO_LARGE = `The file is larger than ${MAX_RESUME_BYTES / 1024 / 1024} MB.`;

export async function GET() {
  try {
    return NextResponse.json({ documents: await listDocuments(prisma) });
  } catch (error) {
    console.error("Error listing resumes:", error);
    return NextResponse.json({ error: "Failed to list resumes" }, { status: 500 });
  }
}

/** Upload one resume (multipart field `file`): PDF or DOCX, detected by its bytes, at most 5 MB. */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      return NextResponse.json({ error: "Upload the file as multipart/form-data" }, { status: 415 });
    }
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_UPLOAD_BODY) return NextResponse.json({ error: TOO_LARGE }, { status: 413 });

    const body = await readLimitedBody(request, MAX_UPLOAD_BODY);
    if (!body) return NextResponse.json({ error: TOO_LARGE }, { status: 413 });

    let form: FormData;
    try {
      form = await new Response(body, { headers: { "content-type": contentType } }).formData();
    } catch {
      return NextResponse.json({ error: "Couldn't read the upload" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Attach the resume as the `file` field" }, { status: 400 });
    if (file.size > MAX_RESUME_BYTES) return NextResponse.json({ error: TOO_LARGE }, { status: 413 });

    const result = await uploadResume(prisma, new Uint8Array(await file.arrayBuffer()), file.name);
    if (result.status === 201) return NextResponse.json(result.document, { status: 201 });
    if (result.status === 409) return NextResponse.json({ error: result.error, id: result.id }, { status: 409 });
    return NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    console.error("Error uploading resume:", error);
    return NextResponse.json({ error: "Failed to upload the resume" }, { status: 500 });
  }
}
