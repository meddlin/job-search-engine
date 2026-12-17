"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Download, FileText, Loader2, RefreshCw, Trash2, Upload } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ResumeBank, ResumeDocumentSummary } from "@/lib/resume/types";
import { cn } from "@/lib/utils";

import { errorMessage, fetchJson } from "./api";
import DuplicateClusters from "./DuplicateClusters";
import ExperienceBank from "./ExperienceBank";
import ImportReview from "./ImportReview";

type Tab = "bank" | "imports" | "duplicates" | "skills";

const STATUS_LABEL: Record<ResumeDocumentSummary["status"], string> = {
  extracted: "Text extracted",
  structuring: "Structuring…",
  review: "Ready to review",
  imported: "Imported",
  failed: "Needs attention",
};

const STATUS_STYLE: Record<ResumeDocumentSummary["status"], string> = {
  extracted: "bg-muted text-muted-foreground",
  structuring: "bg-sky-100 text-sky-900 border-sky-200",
  review: "bg-amber-100 text-amber-900 border-amber-200",
  imported: "bg-emerald-100 text-emerald-900 border-emerald-200",
  failed: "bg-red-100 text-red-900 border-red-200",
};

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function ResumeLibrary() {
  const [tab, setTab] = useState<Tab>("bank");
  const [documentList, setDocumentList] = useState<ResumeDocumentSummary[] | null>(null);
  const [bank, setBank] = useState<ResumeBank | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [structuringId, setStructuringId] = useState<number | null>(null);
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadDocuments = useCallback(async () => {
    try {
      const body = await fetchJson<{ documents: ResumeDocumentSummary[] }>("/api/resumes");
      setDocumentList(body.documents);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  const loadBank = useCallback(async () => {
    try {
      setBank(await fetchJson<ResumeBank>("/api/resume-bank"));
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => Promise.all([loadDocuments(), loadBank()]));
  }, [loadDocuments, loadBank]);

  // A structuring run continues on the server if you leave the page; poll until it ends.
  const anyStructuring = documentList?.some((document) => document.status === "structuring") ?? false;
  useEffect(() => {
    if (!anyStructuring || structuringId !== null) return;
    const timer = setInterval(() => void loadDocuments(), 5000);
    return () => clearInterval(timer);
  }, [anyStructuring, structuringId, loadDocuments]);

  const showTab = useCallback(
    (next: Tab) => {
      setTab(next);
      if (next === "imports") void loadDocuments();
      if (next === "bank" || next === "skills") void loadBank();
    },
    [loadDocuments, loadBank],
  );

  const structure = useCallback(
    async (id: number) => {
      setStructuringId(id);
      setError(null);
      try {
        const pending = fetchJson(`/api/resumes/${id}/structure`, { method: "POST" });
        // Show the "structuring" status while the model runs.
        setTimeout(() => void loadDocuments(), 500);
        await pending;
        setReviewingId(id);
      } catch (structureError) {
        setError(errorMessage(structureError));
      } finally {
        setStructuringId(null);
        await loadDocuments();
      }
    },
    [loadDocuments],
  );

  const upload = useCallback(
    async (file: File) => {
      setUploading(true);
      setError(null);
      setNotice(null);
      try {
        const form = new FormData();
        form.append("file", file);
        const document = await fetchJson<ResumeDocumentSummary>("/api/resumes", { method: "POST", body: form });
        setTab("imports");
        await loadDocuments();
        setUploading(false);
        await structure(document.id);
      } catch (uploadError) {
        setError(errorMessage(uploadError));
      } finally {
        setUploading(false);
        if (fileInput.current) fileInput.current.value = "";
      }
    },
    [loadDocuments, structure],
  );

  const remove = useCallback(
    async (document: ResumeDocumentSummary) => {
      if (!window.confirm(`Delete “${document.filename}”? It was never imported, so nothing in your bank cites it.`)) return;
      try {
        await fetchJson(`/api/resumes/${document.id}`, { method: "DELETE" });
        await loadDocuments();
      } catch (deleteError) {
        setError(errorMessage(deleteError));
      }
    },
    [loadDocuments],
  );

  const awaitingReview = documentList?.filter((document) => document.status === "review").length ?? 0;
  const tabs: Array<{ key: Tab; label: string; count?: number }> = [
    { key: "bank", label: "Experience bank", count: bank ? bank.counts.approved + bank.counts.draft : undefined },
    { key: "imports", label: "Resumes", count: documentList?.length },
    { key: "duplicates", label: "Duplicates" },
    { key: "skills", label: "Skills", count: bank?.skills.length },
  ];

  if (reviewingId !== null) {
    return (
      <ImportReview
        id={reviewingId}
        onClose={() => setReviewingId(null)}
        onRerun={(id) => {
          setReviewingId(null);
          void structure(id);
        }}
        onApproved={(message) => {
          setReviewingId(null);
          setNotice(message);
          window.scrollTo({ top: 0 });
          setTab("bank");
          void loadDocuments();
          void loadBank();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Resume library views">
          {tabs.map((entry) => (
            <Button
              key={entry.key}
              role="tab"
              aria-selected={tab === entry.key}
              size="sm"
              variant={tab === entry.key ? "default" : "outline"}
              onClick={() => showTab(entry.key)}
            >
              {entry.label}
              {entry.count !== undefined ? <span className="ml-1 tabular-nums opacity-70">{entry.count}</span> : null}
              {entry.key === "imports" && awaitingReview > 0 ? (
                <Badge className="ml-1 bg-amber-100 text-amber-900">{awaitingReview} to review</Badge>
              ) : null}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="sr-only"
            aria-label="Choose a resume to upload"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <Button size="sm" onClick={() => fileInput.current?.click()} disabled={uploading || structuringId !== null}>
            {uploading ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Upload data-icon="inline-start" />}
            {uploading ? "Uploading…" : "Upload a resume"}
          </Button>
        </div>
      </div>

      {structuringId !== null ? (
        <div className="flex items-center gap-2 rounded-lg border bg-card px-4 py-3 text-sm" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Structuring the resume with your local model. This usually takes one to three minutes; nothing leaves this machine.
        </div>
      ) : null}

      {notice ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      ) : null}

      {tab === "bank" ? <ExperienceBank bank={bank} onChange={loadBank} /> : null}

      {tab === "imports" ? (
        <Card>
          <CardHeader>
            <CardTitle>Your resumes</CardTitle>
            <CardDescription>
              PDF or Word (.docx), up to 5 MB. The file is kept here; its text is read locally and structured by your local
              Ollama model, then you review it before anything enters the bank.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {documentList && documentList.length === 0 ? (
              <p className="text-sm text-muted-foreground">No resumes yet. Upload an old resume to start your experience bank.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>File</TableHead>
                    <TableHead>Uploaded</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(documentList ?? []).map((document) => (
                    <TableRow key={document.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
                          <span className="font-medium">{document.filename}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {document.mimeType === "application/pdf" ? "PDF" : "Word"} · {formatBytes(document.sizeBytes)}
                          {document.pageCount ? ` · ${document.pageCount} page${document.pageCount === 1 ? "" : "s"}` : ""}
                          {document.status === "imported" ? ` · cited by ${document.bulletCount} bullet${document.bulletCount === 1 ? "" : "s"}` : ""}
                        </div>
                        {document.status === "failed" && document.errorMessage ? (
                          <div className="mt-1 max-w-xl text-xs text-destructive">{document.errorMessage}</div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{new Date(document.createdAt).toLocaleDateString()}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn(STATUS_STYLE[document.status])}>
                          {structuringId === document.id ? "Structuring…" : STATUS_LABEL[document.status]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          {document.status === "review" ? (
                            <Button size="sm" onClick={() => setReviewingId(document.id)}>
                              Review
                            </Button>
                          ) : null}
                          {document.status === "extracted" || document.status === "failed" ? (
                            <Button size="sm" variant="outline" disabled={structuringId !== null} onClick={() => void structure(document.id)}>
                              <RefreshCw data-icon="inline-start" />
                              {document.status === "failed" ? "Retry" : "Structure"}
                            </Button>
                          ) : null}
                          <Button size="sm" variant="ghost" asChild>
                            <a href={`/api/resumes/${document.id}/file`} aria-label={`Download ${document.filename}`}>
                              <Download />
                            </a>
                          </Button>
                          {document.status !== "imported" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete ${document.filename}`}
                              disabled={structuringId === document.id}
                              onClick={() => void remove(document)}
                            >
                              <Trash2 />
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      {tab === "duplicates" ? <DuplicateClusters onMerged={loadBank} /> : null}

      {tab === "skills" ? (
        <Card>
          <CardHeader>
            <CardTitle>Skills</CardTitle>
            <CardDescription>
              Bullets are tagged when a skill&apos;s name or alias appears in them (short terms like “Go” match only with that
              capitalization). Suggestions from the local model are added only when you approve them.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Skill</TableHead>
                  <TableHead>Aliases</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Bullets</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(bank?.skills ?? []).map((skill) => (
                  <TableRow key={skill.id}>
                    <TableCell className="font-medium">{skill.name}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{skill.aliases.join(", ") || "—"}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{skill.category ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{skill.bulletCount}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
