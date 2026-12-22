"use client";

import { diffWords } from "diff";

import { cn } from "@/lib/utils";

/** Word-level diff (jsdiff, BSD-3-Clause): source words removed in red, tailored words added in green. */
export function WordDiff({ source, tailored, className }: { source: string; tailored: string; className?: string }) {
  const parts = diffWords(source, tailored);
  if (parts.every((part) => !part.added && !part.removed)) {
    return <p className={cn("text-sm leading-6", className)}>{tailored}</p>;
  }
  return (
    <p className={cn("text-sm leading-6", className)} aria-label={`Changed from: ${source}. To: ${tailored}`}>
      {parts.map((part, index) =>
        part.added ? (
          <ins key={index} className="rounded-sm bg-emerald-100 px-0.5 text-emerald-950 no-underline dark:bg-emerald-950 dark:text-emerald-100">
            {part.value}
          </ins>
        ) : part.removed ? (
          <del key={index} className="rounded-sm bg-red-100 px-0.5 text-red-900 dark:bg-red-950 dark:text-red-200">
            {part.value}
          </del>
        ) : (
          <span key={index}>{part.value}</span>
        ),
      )}
    </p>
  );
}
