import React, { useState } from "react";
import { Calendar, Clock, RotateCcw, Scissors, Sparkles, Trash2 } from "lucide-react";
import type { RemovedClipRecord } from "../types";
import { formatTimePrecise } from "../lib/mediaEngine";

interface RemovedClipsViewProps {
  removedClips: RemovedClipRecord[];
  onRestoreClip: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  onEmptyRemoved: () => void;
}

export default function RemovedClipsView({
  removedClips,
  onRestoreClip,
  onPermanentDelete,
  onEmptyRemoved,
}: RemovedClipsViewProps) {
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-violet-950/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs text-slate-400 tabular-nums">
            {removedClips.length} removed {removedClips.length === 1 ? "clip" : "clips"} stored locally
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
            Removed Clips
          </h1>
        </div>

        {removedClips.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmEmpty(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5 text-red-400" />
            Empty Removed Clips
          </button>
        )}
      </div>

      {confirmEmpty && removedClips.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-empty-title"
          className="rounded-xl border border-red-500/50 bg-[#1A0E18] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <h2 id="confirm-empty-title" className="text-sm font-semibold text-white">
              Permanently delete all {removedClips.length} removed clips?
            </h2>
            <p className="text-xs text-red-200/80">
              This clears your Removed Clips history and permanently deletes archived clip files.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmEmpty(false)}
              className="rounded-lg border border-violet-800/70 bg-[#110E1C] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#181428]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onEmptyRemoved();
                setConfirmEmpty(false);
              }}
              className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
            >
              Confirm Empty All
            </button>
          </div>
        </div>
      )}

      {removedClips.length === 0 ? (
        <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-10 text-center space-y-2">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-violet-800/60 bg-[#181428] text-violet-400">
            <Trash2 className="h-5 w-5" />
          </div>
          <h2 className="font-display text-base font-semibold text-white">No removed clips</h2>
          <p className="mx-auto max-w-md text-xs text-slate-400">
            Any clip you remove from the Clip Queue or Library is safely archived here with the exact date and time it was removed, so you can restore it anytime.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {removedClips.map((item) => (
            <article
              key={item.id}
              className="flex flex-col justify-between rounded-xl border border-violet-950/80 bg-[#110E1C] p-4 space-y-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                      item.source === "ai"
                        ? "bg-violet-600/20 text-violet-300"
                        : "bg-sky-500/15 text-sky-300"
                    }`}
                  >
                    {item.source === "ai" ? (
                      <Sparkles className="h-3 w-3" />
                    ) : (
                      <Scissors className="h-3 w-3" />
                    )}
                    {item.source === "ai" ? "AI" : "Manual"}
                  </span>
                  <span className="font-mono text-slate-400">
                    {item.origin === "library" ? "Library" : "Clip Queue"}
                  </span>
                </div>

                <div>
                  <h3 className="font-display text-sm font-semibold text-white line-clamp-2">
                    {item.title}
                  </h3>
                  <p className="mt-0.5 truncate text-xs text-slate-400">{item.projectName}</p>
                </div>

                <div className="rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2 space-y-1 text-xs">
                  <div className="flex items-center justify-between font-mono tabular-nums text-slate-300">
                    <span>
                      {formatTimePrecise(item.start)} – {formatTimePrecise(item.end)}
                    </span>
                    <span className="text-violet-300">{item.duration.toFixed(1)}s</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 tabular-nums pt-0.5 border-t border-violet-950/70">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3 text-violet-400" />
                      {item.removedDate}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3 text-violet-400" />
                      {item.removedTime}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onRestoreClip(item.id)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-violet-500 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore Clip
                </button>
                <button
                  type="button"
                  onClick={() => onPermanentDelete(item.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-200 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5 text-red-400" />
                  Delete Forever
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
