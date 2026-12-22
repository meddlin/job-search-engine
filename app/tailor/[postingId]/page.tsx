import Link from "next/link";
import { notFound } from "next/navigation";

import TailorReview from "../../components/tailor/TailorReview";

type PageProps = {
  params: Promise<{ postingId: string }>;
  searchParams: Promise<{ draft?: string | string[] }>;
};

function positive(value: string | undefined): number | null {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 ? id : null;
}

export default async function TailorPage({ params, searchParams }: PageProps) {
  const postingId = positive((await params).postingId);
  if (!postingId) notFound();
  const draft = (await searchParams).draft;
  const draftId = positive(Array.isArray(draft) ? draft[0] : draft);
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-[90%] flex-col gap-6 py-6">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            <Link href="/kanban" className="underline">
              Kanban
            </Link>{" "}
            ·{" "}
            <Link href="/resume" className="underline">
              Resume library
            </Link>
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">Tailor resume</h1>
        </div>
        <TailorReview postingId={postingId} initialDraftId={draftId} />
      </div>
    </main>
  );
}
