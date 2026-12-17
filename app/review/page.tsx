import ReviewInbox from "../components/ReviewInbox";

export default function ReviewPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-[90%] flex-col gap-6 py-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Review</h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            New postings from the companies you watch and your job-alert emails, filtered by your search
            profiles. Shortlist to add a job to the Kanban board; nothing is ever applied to automatically.
          </p>
        </div>
        <ReviewInbox />
      </div>
    </main>
  );
}
