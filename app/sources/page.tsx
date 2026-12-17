import SourcesPanel from "../components/SourcesPanel";

export default function SourcesPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-[90%] flex-col gap-6 py-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Sources</h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Where postings come from and how they are filtered. Big job boards are reached only through the job-alert
            emails they send you; employer job boards are read through their public APIs.
          </p>
        </div>
        <SourcesPanel />
      </div>
    </main>
  );
}
