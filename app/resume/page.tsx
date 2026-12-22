import ResumeLibrary from "../components/resume/ResumeLibrary";
import TailoredResumeList from "../components/tailor/TailoredResumeList";

export default function ResumePage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-[90%] flex-col gap-6 py-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Resume library</h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Your old resumes, broken into an experience bank: every bullet you have written, with a stable ID and a link to the
            resume it came from. Imports are read by your local Ollama model and checked against the resume&apos;s own text;
            nothing enters the bank until you approve it.
          </p>
        </div>
        <ResumeLibrary />
        <TailoredResumeList />
      </div>
    </main>
  );
}
