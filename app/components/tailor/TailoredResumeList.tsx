"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { TailoredSummary } from "@/lib/resume/tailor/types";

import { errorMessage, fetchJson } from "../resume/api";

type ListResponse = { resumes: TailoredSummary[] };

/** Recent tailored resumes, linking to their review pages and downloads. */
export default function TailoredResumeList() {
  const [resumes, setResumes] = useState<TailoredSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const body = await fetchJson<ListResponse>("/api/tailored-resumes");
        setResumes(body.resumes);
      } catch (loadError) {
        setError(errorMessage(loadError));
      }
    };
    void Promise.resolve().then(load);
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tailored resumes</CardTitle>
        <CardDescription>
          One per job, built from approved bullets only and checked by code. Start one with &quot;Tailor resume&quot; on a Kanban card that came from the
          review inbox.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {resumes && resumes.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
        {resumes && resumes.length > 0 && (
          <ul className="flex flex-col gap-2">
            {resumes.map((resume) => (
              <li key={resume.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Link href={`/tailor/${resume.postingId}?draft=${resume.id}`} className="font-medium underline">
                  {resume.postingTitle}
                </Link>
                <span className="text-muted-foreground">at {resume.companyName}</span>
                <Badge variant="outline">{resume.track === "swe" ? "SWE" : "AppSec"}</Badge>
                <Badge variant="outline">{resume.status}</Badge>
                {resume.exports.map((file) => (
                  <a key={file.id} href={`/api/resume-exports/${file.id}`} download className="inline-flex items-center gap-1 text-xs underline">
                    <Download className="size-3" aria-hidden /> {file.format.toUpperCase()}
                  </a>
                ))}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
