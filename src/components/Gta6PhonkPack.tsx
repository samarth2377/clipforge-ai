import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Flame,
  Loader2,
  Play,
  Square,
} from "lucide-react";
import type { MusicTrackItem } from "../types";
import { api, apiUrl, formatFriendlyYoutubeError } from "../lib/api";
import { formatBytes, formatTime } from "../lib/mediaEngine";
import {
  findMatchingSavedTrack,
  GTA6_PHONK_CATEGORIES,
  GTA6_TRENDING_PHONK_PACK,
  type Gta6PhonkCategory,
  type Gta6PhonkTrack,
} from "../lib/phonkPresets";

interface Gta6PhonkPackProps {
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  selectedFilename?: string;
  auditioningFilename?: string | null;
  onToggleAudition?: (track: MusicTrackItem) => void;
  onUseInTimeline: (track: MusicTrackItem) => void;
  onNotify?: (msg: string, kind?: "ok" | "error") => void;
  externalBusy?: boolean;
  defaultExpanded?: boolean;
}

export default function Gta6PhonkPack({
  musicTracks,
  onMusicTracksUpdated,
  selectedFilename = "",
  auditioningFilename,
  onToggleAudition,
  onUseInTimeline,
  onNotify,
  externalBusy = false,
  defaultExpanded = true,
}: Gta6PhonkPackProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [activeCategory, setActiveCategory] = useState<"all" | Gta6PhonkCategory>("all");
  const [busyTrackId, setBusyTrackId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [packError, setPackError] = useState("");
  const [localAuditioning, setLocalAuditioning] = useState<string | null>(null);

  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const cancelBatchRef = useRef(false);

  useEffect(() => {
    return () => {
      cancelBatchRef.current = true;
      if (localAudioRef.current) {
        localAudioRef.current.pause();
        localAudioRef.current.src = "";
      }
    };
  }, []);

  const savedByPresetId = useMemo(() => {
    const map = new Map<string, MusicTrackItem>();
    for (const item of GTA6_TRENDING_PHONK_PACK) {
      const match = findMatchingSavedTrack(item.title, musicTracks, item.id);
      if (match) {
        map.set(item.id, match);
      }
    }
    return map;
  }, [musicTracks]);

  const savedCount = savedByPresetId.size;
  const totalCount = GTA6_TRENDING_PHONK_PACK.length;
  const allSaved = savedCount === totalCount;
  const isBusy = Boolean(busyTrackId) || Boolean(batchProgress) || externalBusy;

  const stopLocalAudition = () => {
    if (localAudioRef.current) {
      localAudioRef.current.pause();
      localAudioRef.current.currentTime = 0;
    }
    setLocalAuditioning(null);
  };

  const handleAudition = async (track: MusicTrackItem) => {
    if (onToggleAudition) {
      onToggleAudition(track);
      return;
    }
    if (localAuditioning === track.filename) {
      stopLocalAudition();
      return;
    }
    try {
      if (!localAudioRef.current) {
        localAudioRef.current = new Audio();
      }
      const audio = localAudioRef.current;
      audio.src = apiUrl(track.url);
      audio.loop = true;
      audio.volume = 0.75;
      audio.onended = () => setLocalAuditioning(null);
      await audio.play();
      setLocalAuditioning(track.filename);
    } catch {
      onNotify?.("Click anywhere on the studio page to enable audio preview.", "error");
    }
  };

  const handleDownloadSingle = async (item: Gta6PhonkTrack) => {
    if (isBusy) return;
    setPackError("");
    const existing = savedByPresetId.get(item.id);
    if (existing) {
      onUseInTimeline(existing);
      return;
    }
    setBusyTrackId(item.id);
    try {
      const res = await api.downloadMusicPreset({
        title: item.title,
        category: item.category,
        presetId: item.id,
      });
      if (Array.isArray(res.tracks) && res.tracks.length > 0) {
        onMusicTracksUpdated(res.tracks);
      }
      const saved = res.track;
      if (saved) {
        onUseInTimeline(saved);
        onNotify?.(
          res.alreadySaved
            ? `Saved (Ready): ${item.title}`
            : `Downloaded MP3 & saved: ${item.title}`,
          "ok"
        );
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : `Failed to download "${item.title}".`;
      const clean = formatFriendlyYoutubeError(rawMsg);
      setPackError(clean);
      onNotify?.(clean, "error");
    } finally {
      setBusyTrackId(null);
    }
  };

  const handleDownloadAll = async () => {
    if (isBusy || allSaved) return;
    setPackError("");
    cancelBatchRef.current = false;

    const missing = GTA6_TRENDING_PHONK_PACK.filter((item) => !savedByPresetId.has(item.id));
    if (missing.length === 0) return;

    let latestTracks = musicTracks;
    let downloadedCount = 0;

    setBatchProgress({ current: 0, total: missing.length });

    try {
      for (let i = 0; i < missing.length; i++) {
        if (cancelBatchRef.current) break;
        const item = missing[i];
        setBatchProgress({ current: i + 1, total: missing.length });
        setBusyTrackId(item.id);
        try {
          const res = await api.downloadMusicPreset({
            title: item.title,
            category: item.category,
            presetId: item.id,
          });
          if (Array.isArray(res.tracks) && res.tracks.length > 0) {
            latestTracks = res.tracks;
            onMusicTracksUpdated(latestTracks);
          }
          downloadedCount += 1;
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : `Failed downloading "${item.title}".`;
          const clean = formatFriendlyYoutubeError(rawMsg);
          setPackError(`Skipped "${item.title}": ${clean}`);
          if (clean !== rawMsg) {
            break;
          }
        }
      }

      if (downloadedCount > 0) {
        onNotify?.(
          `Saved ${downloadedCount} GTA 6 Trending Phonk MP3 track${downloadedCount === 1 ? "" : "s"} to disk library`,
          "ok"
        );
      }
    } finally {
      setBusyTrackId(null);
      setBatchProgress(null);
    }
  };

  const visibleCategories =
    activeCategory === "all"
      ? GTA6_PHONK_CATEGORIES
      : GTA6_PHONK_CATEGORIES.filter((cat) => cat === activeCategory);

  const currentPlaying = auditioningFilename ?? localAuditioning;

  return (
    <div className="rounded-xl border border-violet-700/60 bg-[#0D0A17] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-violet-950/80 bg-[#141023] px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-violet-600/60 bg-violet-600/20 text-violet-300">
            <Flame className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-xs font-bold text-white sm:text-sm">
                GTA 6 Trending Phonk Pack
              </h3>
              <span className="rounded border border-violet-800/70 bg-[#09070F] px-2 py-0.5 font-mono text-[10px] tabular-nums text-violet-200">
                {savedCount}/{totalCount} Saved
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              15 curated Phonk &amp; Montagem MP3s across 3 Vice City vibes · saved permanently on disk
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="ml-1 h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="ml-1 h-4 w-4 text-slate-400" />
          )}
        </button>

        <div className="flex items-center gap-2">
          {batchProgress && (
            <button
              type="button"
              onClick={() => {
                cancelBatchRef.current = true;
              }}
              className="rounded-lg border border-red-500/50 bg-red-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-red-200 hover:bg-red-900/50 whitespace-nowrap"
            >
              Stop
            </button>
          )}
          <button
            type="button"
            disabled={isBusy || allSaved}
            onClick={handleDownloadAll}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              allSaved
                ? "border border-emerald-500/40 bg-emerald-950/35 text-emerald-200"
                : "bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50"
            }`}
          >
            {batchProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : allSaved ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {batchProgress
              ? `Downloading ${batchProgress.current}/${batchProgress.total}…`
              : allSaved
              ? "All 15 Saved (Ready)"
              : "Download All 15"}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-3.5">
          {/* Category Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCategory("all")}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                activeCategory === "all"
                  ? "border-violet-500 bg-violet-600/25 text-white"
                  : "border-violet-950/80 bg-[#09070F] text-slate-400 hover:text-white"
              }`}
            >
              All ({totalCount})
            </button>
            {GTA6_PHONK_CATEGORIES.map((category) => {
              const catItems = GTA6_TRENDING_PHONK_PACK.filter((t) => t.category === category);
              const catSaved = catItems.filter((t) => savedByPresetId.has(t.id)).length;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setActiveCategory(category)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    activeCategory === category
                      ? "border-violet-500 bg-violet-600/25 text-white"
                      : "border-violet-950/80 bg-[#09070F] text-slate-400 hover:text-white"
                  }`}
                >
                  {category} ({catSaved}/{catItems.length})
                </button>
              );
            })}
          </div>

          {packError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs font-mono text-red-200"
            >
              {packError}
            </div>
          )}

          {/* Categorized Track List */}
          <div className="space-y-4">
            {visibleCategories.map((category) => {
              const catTracks = GTA6_TRENDING_PHONK_PACK.filter((t) => t.category === category);
              return (
                <div key={category} className="space-y-2">
                  <div className="flex items-center justify-between border-b border-violet-950/70 pb-1">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                      {category}
                    </h4>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {catTracks.filter((t) => savedByPresetId.has(t.id)).length}/{catTracks.length}{" "}
                      Ready
                    </span>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {catTracks.map((item) => {
                      const savedTrack = savedByPresetId.get(item.id) || null;
                      const downloadingThis = busyTrackId === item.id;
                      const isPlaying = Boolean(
                        savedTrack && currentPlaying === savedTrack.filename
                      );
                      const isSelectedInTimeline = Boolean(
                        savedTrack && selectedFilename === savedTrack.filename
                      );

                      return (
                        <div
                          key={item.id}
                          className={`flex flex-col justify-between gap-2 rounded-lg border p-2.5 transition-colors ${
                            isSelectedInTimeline
                              ? "border-violet-500 bg-violet-600/20"
                              : savedTrack
                              ? "border-emerald-500/35 bg-[#0A1312]"
                              : "border-violet-950/80 bg-[#09070F] hover:border-violet-800/80"
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-violet-900/70 bg-[#141022] font-mono text-[10px] tabular-nums text-violet-300">
                              {String(item.number).padStart(2, "0")}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div
                                title={item.title}
                                className="truncate text-xs font-semibold text-white"
                              >
                                {item.title}
                              </div>
                              {savedTrack ? (
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums text-emerald-300">
                                  <span className="inline-flex items-center gap-1">
                                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                                    Saved (Ready)
                                  </span>
                                  <span className="text-slate-400">
                                    {savedTrack.duration ? `· ${formatTime(savedTrack.duration)} ` : ""}
                                    · {formatBytes(savedTrack.sizeBytes)}
                                  </span>
                                </div>
                              ) : (
                                <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                                  {downloadingThis ? "Fetching MP3 via yt-dlp…" : "MP3 · Click to save"}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            {savedTrack ? (
                              <>
                                <button
                                  type="button"
                                  aria-label={
                                    isPlaying ? `Stop ${item.title}` : `Preview ${item.title}`
                                  }
                                  onClick={() => handleAudition(savedTrack)}
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                                    isPlaying
                                      ? "border-violet-400 bg-violet-500 text-white"
                                      : "border-violet-800/70 bg-[#141022] text-violet-300 hover:text-white"
                                  }`}
                                >
                                  {isPlaying ? (
                                    <Square className="h-3 w-3 fill-current" />
                                  ) : (
                                    <Play className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUseInTimeline(savedTrack)}
                                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                    isSelectedInTimeline
                                      ? "border-violet-400 bg-violet-600 text-white"
                                      : "border-violet-700/70 bg-[#181428] text-violet-100 hover:border-violet-400 hover:text-white"
                                  }`}
                                >
                                  Use in Timeline
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDownloadSingle(item)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-violet-700/70 bg-[#181428] px-2.5 py-1 text-[11px] font-semibold text-violet-100 transition-colors hover:border-violet-500 hover:bg-violet-700/40 disabled:opacity-50 whitespace-nowrap"
                              >
                                {downloadingThis ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
                                ) : (
                                  <Download className="h-3 w-3 text-violet-400" />
                                )}
                                {downloadingThis ? "Downloading…" : "Download MP3"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
