"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Loader2, Merge } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BulletCluster } from "@/lib/resume/types";

import { errorMessage, fetchJson } from "./api";

const THRESHOLDS = [0.4, 0.5, 0.6, 0.7];

function ClusterCard({ cluster, onMerged }: { cluster: BulletCluster; onMerged: () => Promise<void> }) {
  const [keepId, setKeepId] = useState(cluster.bullets[0].id);
  const wordings = Array.from(
    new Set(cluster.bullets.flatMap((bullet) => [bullet.text, ...bullet.sources.map((source) => source.originalText)])),
  );
  const [wording, setWording] = useState(cluster.bullets[0].text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const merge = async () => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson("/api/resume-bank/clusters", {
        method: "POST",
        json: { keepId, mergeIds: cluster.bullets.filter((bullet) => bullet.id !== keepId).map((bullet) => bullet.id), text: wording },
      });
      await onMerged();
    } catch (mergeError) {
      setError(errorMessage(mergeError));
      setBusy(false);
    }
  };

  const sourceCount = cluster.bullets.reduce((total, bullet) => total + bullet.sources.length, 0);
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">{cluster.roleLabel}</CardTitle>
            <CardDescription>
              {cluster.bullets.length} similar bullets from {sourceCount} source{sourceCount === 1 ? "" : "s"}
            </CardDescription>
          </div>
          <Badge variant="outline">similarity {cluster.score.toFixed(2)}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">Keep this bullet (its ID and approval stay)</legend>
          {cluster.bullets.map((bullet) => (
            <label key={bullet.id} className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
              <input
                type="radio"
                name={`keep-${cluster.bullets[0].id}`}
                className="mt-1"
                checked={keepId === bullet.id}
                onChange={() => {
                  setKeepId(bullet.id);
                  setWording(bullet.text);
                }}
              />
              <span className="flex flex-col gap-1">
                <span>{bullet.text}</span>
                <span className="text-xs text-muted-foreground">
                  #{bullet.id} · {bullet.status} · from {bullet.sources.map((source) => source.filename).join(", ") || "no source"}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {wordings.length > 1 ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">Wording to keep</legend>
            {wordings.map((text) => (
              <label key={text} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={`wording-${cluster.bullets[0].id}`}
                  className="mt-1"
                  checked={wording === text}
                  onChange={() => setWording(text)}
                />
                <span>{text}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={busy} onClick={() => void merge()}>
            {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Merge data-icon="inline-start" />}
            Merge {cluster.bullets.length} into one
          </Button>
          <span className="text-xs text-muted-foreground">Every source resume stays linked. A new wording goes back to draft.</span>
        </div>
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function DuplicateClusters({ onMerged }: { onMerged: () => Promise<void> }) {
  const [threshold, setThreshold] = useState(0.5);
  const [clusterList, setClusterList] = useState<BulletCluster[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await fetchJson<{ clusters: BulletCluster[] }>(`/api/resume-bank/clusters?threshold=${threshold}`);
      setClusterList(body.clusters);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [threshold]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <p className="max-w-3xl text-sm text-muted-foreground">
          The same accomplishment often appears in several old resumes with slightly different wording. These groups are
          bullets of the same role whose trigram similarity (Postgres <code>pg_trgm</code>) is at least the threshold.
        </p>
        <div className="flex items-center gap-1" role="group" aria-label="Similarity threshold">
          {THRESHOLDS.map((value) => (
            <Button
              key={value}
              size="sm"
              variant={threshold === value ? "secondary" : "ghost"}
              aria-pressed={threshold === value}
              onClick={() => setThreshold(value)}
            >
              ≥ {value.toFixed(1)}
            </Button>
          ))}
        </div>
      </div>
      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      ) : null}
      {clusterList === null ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Looking for duplicates…
        </div>
      ) : clusterList.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground">No near-duplicate bullets at this threshold.</p>
      ) : (
        clusterList.map((cluster) => (
          <ClusterCard
            key={cluster.bullets.map((bullet) => bullet.id).join("-")}
            cluster={cluster}
            onMerged={async () => {
              await Promise.all([load(), onMerged()]);
            }}
          />
        ))
      )}
    </div>
  );
}
