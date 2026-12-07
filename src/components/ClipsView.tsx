import React, { useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  Clock,
  Download,
  Flame,
  History,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Table2,
  Upload,
} from "lucide-react";
import type {
  ClipItem,
  ExportFormat,
  ExportRecord,
  MusicTrackItem,
  PhonkMixConfig,
  VideoProject,
} from "../types";
import ClipCard from "./ClipCard";
import PhonkMixerPanel from "./PhonkMixerPanel";
import DualTrackTimelineEditor from "./DualTrackTimelineEditor";
import {
  formatBytes,
  formatDateTime,
  formatTime,
  formatTimePrecise,
  isVerticalFormat,
  renderClipVideo,
} from "../lib/mediaEngine";
import { api, apiUrl, handleDownloadClip } from "../lib/api";

interface ClipsViewProps {
  project: VideoProject;
  exportsList: ExportRecord[];
  videoUrl: string;
  videoBlob: Blob | null;
  cachedMediaId: string | null;
  onMediaCached: (projectId: string, mediaId: string) => void;
  onExportSaved: (record: ExportRecord) => void;
  onClipUpdated: (clip: ClipItem) => void;
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  mixConfig: PhonkMixConfig;
  onChangeMixConfig: (next: PhonkMixConfig) => void;
  reelClipIds: string[];
  isAnalyzing: boolean;
  isPredictingViral: boolean;
  viralInsight: string;
  restoringStreamText?: string;
  onRestoreStream?: () => void;
  onRelinkVideoFile?: (file: File) => void;
  onReanalyze: (opts: { maxClips: number; minLen: number; maxLen: number }) => void;
  onPredictViral: () => void;
  onOpenExport: (clip: ClipItem) => void;
  onAddToReel: (clip: ClipItem) => void;
  onAddManualClip: (opts: { start: number; end: number; title?: string }) => void;
  onDeleteClip: (id: string) => void;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
}

const PRESETS = {
  short: { label: "Shorts (15–28s)", minLen: 15, maxLen: 28 },
  standard: { label: "Standard (15–55s)", minLen: 15, maxLen: 55 },
  long: { label: "Deep Dive (25–75s)", minLen: 25, maxLen: 75 },
} as const;

type PresetKey = keyof typeof PRESETS;
type HistoryFilter = "all" | "exported" | "extracted";

interface ClipHistoryEntry {
  id: string;
  kind: "exported" | "extracted";
  title: string;
  subtitle: string;
  durationSec: number;
  createdAt: number;
  exportRecord?: ExportRecord;
  clipItem?: ClipItem;
}

export default function ClipsView({
  project,
  exportsList,
  videoUrl,
  videoBlob,
  cachedMediaId,
  onMediaCached,
  onExportSaved,
  onClipUpdated,
  musicTracks,
  onMusicTracksUpdated,
  mixConfig,
  onChangeMixConfig,
  reelClipIds,
  isAnalyzing,
  isPredictingViral,
  viralInsight,
  restoringStreamText = "",
  onRestoreStream,
  onRelinkVideoFile,
  onReanalyze,
  onPredictViral,
  onOpenExport,
  onAddToReel,
  onAddManualClip,
  onDeleteClip,
  onNotify,
}: ClipsViewProps) {
  const manualVideoRef = useRef<HTMLVideoElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const timelineSectionRef = useRef<HTMLDivElement>(null);

  const [preset, setPreset] = useState<PresetKey>("standard");
  const [maxClips, setMaxClips] = useState<number>(5);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [timelineClipId, setTimelineClipId] = useState<string | null>(
    () => project.clips[0]?.id ?? null
  );
  const [batchFormat, setBatchFormat] = useState<ExportFormat>("shorts");
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchStatus, setBatchStatus] = useState("");
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);
  const [mixingClipIds, setMixingClipIds] = useState<string[]>([]);
  const [batchMixBusy, setBatchMixBusy] = useState(false);
  const [batchMixLabel, setBatchMixLabel] = useState("");
  const [viewMode, setViewMode] = useState<"cards" | "history">("cards");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

  const [showManualBuilder, setShowManualBuilder] = useState(false);
  const [manualPlaying, setManualPlaying] = useState(false);
  const [manualPlayTime, setManualPlayTime] = useState(0);
  const [markIn, setMarkIn] = useState(0);
  const [markOut, setMarkOut] = useState(() =>
    Math.min(project.duration || 20, Math.max(5, Math.min(25, project.duration || 20)))
  );
  const [manualTitle, setManualTitle] = useState("");
  const [manualUseFallback, setManualUseFallback] = useState(false);
  const [manualVideoError, setManualVideoError] = useState(false);

  const manualFallbackUrl = project.downloadedFileUrl ? apiUrl(project.downloadedFileUrl) : "";
  const effectiveManualUrl =
    !manualUseFallback && videoUrl ? videoUrl : manualFallbackUrl || videoUrl;

  React.useEffect(() => {
    setManualUseFallback(false);
    setManualVideoError(false);
    setTimelineClipId((prev) =>
      prev && project.clips.some((c) => c.id === prev) ? prev : project.clips[0]?.id ?? null
    );
  }, [project.id, project.clips, videoUrl, manualFallbackUrl]);

  const historyEntries = useMemo<ClipHistoryEntry[]>(() => {
    const exportedEntries: ClipHistoryEntry[] = exportsList.map((exp) => ({
      id: `hist_exp_${exp.id}`,
      kind: "exported",
      title: exp.title,
      subtitle: `${exp.format} · ${formatBytes(exp.sizeBytes)}`,
      durationSec: exp.seconds,
      createdAt: exp.createdAt,
      exportRecord: exp,
    }));

    const extractedEntries: ClipHistoryEntry[] = project.clips.map((clip) => ({
      id: `hist_clip_${clip.id}`,
      kind: "extracted",
      title: clip.title,
      subtitle: `${clip.source === "manual" ? "Manual" : "AI"} · ${formatTime(clip.start)}–${formatTime(clip.end)}`,
      durationSec: clip.duration,
      createdAt: clip.createdAt ?? project.createdAt,
      clipItem: clip,
    }));

    const merged =
      historyFilter === "exported"
        ? exportedEntries
        : historyFilter === "extracted"
          ? extractedEntries
          : [...exportedEntries, ...extractedEntries];

    return merged.sort((a, b) => b.createdAt - a.createdAt);
  }, [exportsList, project.clips, project.createdAt, historyFilter]);

  const handleDownloadHistoryExport = async (record: ExportRecord) => {
    const target = record.filename || record.fileUrl || "";
    if (!target) {
      onNotify("Exported file URL is unavailable.", "error");
      return;
    }
    const ext = record.mimeType.includes("webm") ? "webm" : "mp4";
    const downloadAs =
      record.filename ||
      `${String(record.title || "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${ext}`;
    try {
      await handleDownloadClip(target, downloadAs);
      onNotify(`Downloaded ${downloadAs}`, "ok");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Clip download failed.", "error");
    }
  };

  const handleMixPhonkForClip = async (clip: ClipItem, cfg: PhonkMixConfig) => {
    if (!cfg.musicFilename) {
      onNotify("Select, upload, or fetch a Phonk/Funk track first.", "error");
      return;
    }
    setMixingClipIds((prev) => (prev.includes(clip.id) ? prev : [...prev, clip.id]));
    try {
      let activeMediaId = cachedMediaId || project.serverMediaId || "";
      if (!activeMediaId && videoBlob) {
        const cached = await api.cacheMedia(videoBlob, project.name);
        activeMediaId = cached.mediaId;
        onMediaCached(project.id, activeMediaId);
      }

      const mixed = await api.mixClipPhonk({
        mediaId: activeMediaId || undefined,
        clipId: clip.id,
        clipFileUrl: clip.exportFileUrl,
        clipFilename: clip.exportFilename,
        projectId: project.id,
        projectName: project.name,
        title: clip.title,
        start: clip.start,
        end: clip.end,
        format: batchFormat,
        aspectRatio: clip.aspectRatio || (batchFormat === "1080p" ? "16:9" : batchFormat === "square" ? "1:1" : "9:16"),
        musicFilename: cfg.musicFilename,
        phonkVolume: cfg.phonkVolume,
        originalVolume: cfg.originalVolume,
        muteOriginal: cfg.muteOriginal,
        loopSyncFade: cfg.loopSyncFade,
        musicVibe: cfg.musicVibe,
        viralScore: clip.viralScore,
      });

      const cacheBustedUrl = `${mixed.fileUrl}${mixed.fileUrl.includes("?") ? "&" : "?"}v=${Date.now()}`;
      onClipUpdated({
        ...clip,
        exportFileUrl: cacheBustedUrl,
        exportFilename: mixed.filename,
        exportSizeBytes: mixed.sizeBytes,
        mixedMusicFilename: mixed.mixedMusicFilename,
        mixedMusicTitle: mixed.mixedMusicTitle,
        phonkVolume: mixed.phonkVolume,
        originalVolume: mixed.originalVolume,
        muteOriginal: mixed.muteOriginal,
        loopSyncFade: mixed.loopSyncFade,
      });
      if (mixed.exportRecord) {
        onExportSaved({
          ...mixed.exportRecord,
          projectId: project.id,
          projectName: project.name,
        });
      }
      onNotify(`Mixed "${clip.title}" with ${mixed.mixedMusicTitle}`, "ok");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to mix Phonk track into clip.",
        "error"
      );
    } finally {
      setMixingClipIds((prev) => prev.filter((id) => id !== clip.id));
    }
  };

  const handleMixBatchClips = async () => {
    if (!mixConfig.musicFilename) {
      onNotify("Select, upload, or fetch a Phonk track first.", "error");
      return;
    }
    const targets =
      selectedIds.length > 0
        ? project.clips.filter((c) => selectedIds.includes(c.id))
        : project.clips;
    if (targets.length === 0) return;

    setBatchMixBusy(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        setBatchMixLabel(`Mixing ${i + 1}/${targets.length}…`);
        await handleMixPhonkForClip(targets[i], mixConfig);
      }
      onNotify(`Mixed Phonk track into ${targets.length} clip(s)`, "ok");
    } finally {
      setBatchMixBusy(false);
      setBatchMixLabel("");
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAll = () => {
    if (selectedIds.length === project.clips.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(project.clips.map((c) => c.id));
    }
  };

  const toggleManualPlay = () => {
    const v = manualVideoRef.current;
    if (!v || manualVideoError) return;
    if (v.paused) {
      v.play()
        .then(() => setManualPlaying(true))
        .catch(() => {
          if (!v.muted) {
            v.muted = true;
            v.play()
              .then(() => setManualPlaying(true))
              .catch(() => {});
          }
        });
    } else {
      v.pause();
      setManualPlaying(false);
    }
  };

  const handleMarkInClick = () => {
    const t = Number(manualPlayTime.toFixed(2));
    setMarkIn(t);
    if (markOut <= t + 0.5) {
      setMarkOut(Number(Math.min(project.duration, t + 15).toFixed(2)));
    }
  };

  const handleMarkOutClick = () => {
    const t = Number(manualPlayTime.toFixed(2));
    if (t <= markIn + 0.5) {
      const shiftedIn = Math.max(0, Number((t - 10).toFixed(2)));
      setMarkIn(shiftedIn);
      setMarkOut(Math.max(shiftedIn + 1, t));
    } else {
      setMarkOut(t);
    }
  };

  const handleConfirmManualClip = () => {
    const safeStart = Math.max(0, Math.min(markIn, project.duration - 1));
    const safeEnd = Math.min(project.duration, Math.max(safeStart + 1, markOut));
    onAddManualClip({
      start: Number(safeStart.toFixed(2)),
      end: Number(safeEnd.toFixed(2)),
      title: manualTitle.trim() || undefined,
    });
    setManualTitle("");
    setShowManualBuilder(false);
  };

  const renderSingleClip = async (
    clip: ClipItem,
    format: ExportFormat,
    onProgressPct?: (pct: number) => void
  ) => {
    if (!videoBlob && !cachedMediaId) throw new Error("Source video unavailable.");
    const verticalMode = (
      isVerticalFormat(format) || format === "square" ? "blur" : "crop"
    ) as "blur" | "crop";

    try {
      let mediaId = cachedMediaId;
      if (!mediaId && videoBlob) {
        const cached = await api.cacheMedia(videoBlob, project.name, onProgressPct);
        mediaId = cached.mediaId;
        onMediaCached(project.id, mediaId);
      }
      if (!mediaId) throw new Error("Source video unavailable.");
      const buildPayload = (activeMediaId: string) => ({
        mediaId: activeMediaId,
        segments: [{ start: clip.start, end: clip.end, speed: 1, volume: 1 }],
        words: project.words,
        customCaptions: clip.captions,
        format,
        verticalMode,
        burnSubtitles: true,
        captionStyle: "violet" as const,
        captionPosition: "bottom" as const,
        captionConfig: clip.captionConfig,
        fade: true,
        normalizeAudio: true,
        transition: clip.transition || "cut",
        transitionDuration: 0.45,
        audioCrossfade: true,
        panOffset: 0,
        watermark: "",
        saveToLibrary: true,
        clipTitle: clip.title,
        projectId: project.id,
        projectName: project.name,
        clipId: clip.id,
        viralScore: clip.viralScore,
      });
      let rendered;
      try {
        rendered = await api.renderFfmpeg(buildPayload(mediaId));
      } catch (firstErr) {
        if (videoBlob) {
          const reCached = await api.cacheMedia(videoBlob, project.name, onProgressPct);
          mediaId = reCached.mediaId;
          onMediaCached(project.id, mediaId);
          rendered = await api.renderFfmpeg(buildPayload(mediaId));
        } else {
          throw firstErr;
        }
      }
      return { ...rendered, savedOnServer: Boolean(rendered.exportFileUrl) };
    } catch (ffmpegErr) {
      if (!videoBlob) throw ffmpegErr;
      const rendered = await renderClipVideo({
        videoBlob,
        segments: [{ start: clip.start, end: clip.end }],
        words: project.words,
        customCaptions: clip.captions,
        format,
        verticalMode,
        burnSubtitles: true,
        captionStyle: "violet",
        captionPosition: "bottom",
        captionConfig: clip.captionConfig,
        fade: true,
        normalizeAudio: true,
        transition: clip.transition || "cut",
        transitionDuration: 0.45,
        onProgress: onProgressPct || (() => {}),
      });
      return { ...rendered, savedOnServer: false };
    }
  };

  const handleQuickExport = async (clip: ClipItem) => {
    const safe =
      String(clip.title || "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "clip";
    const defaultFilename = `clip_${safe}_${clip.start.toFixed(1)}-${clip.end.toFixed(1)}.mp4`;

    if (clip.exportFileUrl || clip.exportFilename) {
      const target = clip.exportFilename || clip.exportFileUrl || defaultFilename;
      const downloadAs = clip.exportFilename || defaultFilename;
      try {
        await handleDownloadClip(target, downloadAs);
        onNotify(`Downloaded trimmed clip: ${downloadAs}`, "ok");
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "Clip download failed.", "error");
      }
      return;
    }

    if (!videoBlob && !cachedMediaId) {
      onNotify("Source video unavailable for export.", "error");
      return;
    }
    setQuickBusyId(clip.id);
    try {
      const res = await renderSingleClip(clip, batchFormat);
      const ext = res.mimeType.includes("mp4") ? "mp4" : "webm";
      const filename = `clip_${safe}_${clip.start.toFixed(1)}-${clip.end.toFixed(1)}.${ext}`;
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      let savedRecord: ExportRecord;
      if (res.savedOnServer) {
        savedRecord = {
          id: `exp_${Date.now()}`,
          projectId: project.id,
          projectName: project.name,
          clipId: clip.id,
          title: clip.title,
          format: batchFormat,
          seconds: res.seconds || clip.duration,
          sizeBytes: res.blob.size,
          mimeType: res.mimeType,
          createdAt: Date.now(),
          start: clip.start,
          end: clip.end,
          viralScore: clip.viralScore,
          filename: res.exportFilename,
          fileUrl: res.exportFileUrl,
        };
      } else {
        savedRecord = await api.saveExportToLibrary(res.blob, {
          id: `exp_${Date.now()}`,
          projectId: project.id,
          projectName: project.name,
          clipId: clip.id,
          title: clip.title,
          format: batchFormat,
          seconds: res.seconds || clip.duration,
          mimeType: res.mimeType,
          createdAt: Date.now(),
          start: clip.start,
          end: clip.end,
          viralScore: clip.viralScore,
          filename,
        });
      }
      onExportSaved(savedRecord);
      onNotify(`Exported trimmed clip (${res.seconds.toFixed(1)}s): ${filename}`, "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Quick export failed", "error");
    } finally {
      setQuickBusyId(null);
    }
  };

  const runBatchZip = async () => {
    if (!videoBlob && !cachedMediaId) {
      onNotify("Source video unavailable for batch rendering.", "error");
      return;
    }
    const targets = project.clips.filter((c) => selectedIds.includes(c.id));
    if (targets.length === 0) return;

    setBatchBusy(true);
    try {
      const zip = new JSZip();
      for (let i = 0; i < targets.length; i++) {
        const clip = targets[i];
        setBatchStatus(`Rendering ${i + 1}/${targets.length}: ${clip.title}`);
        const res = await renderSingleClip(clip, batchFormat, (pct) => {
          setBatchStatus(`Clip ${i + 1}/${targets.length} · ${pct}%`);
        });
        const ext = res.mimeType.includes("mp4") ? "mp4" : "webm";
        const safe = String(clip.title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-") || `clip-${i + 1}`;
        zip.file(`${i + 1}-${safe}.${ext}`, res.blob);
        if (res.savedOnServer && res.exportFileUrl) {
          onExportSaved({
            id: `exp_${Date.now()}_${i}`,
            projectId: project.id,
            projectName: project.name,
            clipId: clip.id,
            title: clip.title,
            format: batchFormat,
            seconds: res.seconds || clip.duration,
            sizeBytes: res.blob.size,
            mimeType: res.mimeType,
            createdAt: Date.now(),
            start: clip.start,
            end: clip.end,
            viralScore: clip.viralScore,
            filename: res.exportFilename,
            fileUrl: res.exportFileUrl,
          });
        } else {
          const savedRecord = await api.saveExportToLibrary(res.blob, {
            id: `exp_${Date.now()}_${i}`,
            projectId: project.id,
            projectName: project.name,
            clipId: clip.id,
            title: clip.title,
            format: batchFormat,
            seconds: res.seconds || clip.duration,
            mimeType: res.mimeType,
            createdAt: Date.now(),
            start: clip.start,
            end: clip.end,
            viralScore: clip.viralScore,
            filename: `${i + 1}-${safe}.${ext}`,
          });
          onExportSaved(savedRecord);
        }
      }

      setBatchStatus("Packaging .zip archive…");
      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.name.replace(/\.[^.]+$/, "")}-clips-${batchFormat}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Exported ${targets.length} trimmed clips as .zip bundle`, "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Batch export failed", "error");
    } finally {
      setBatchBusy(false);
      setBatchStatus("");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-violet-950/70 pb-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span className="font-mono">{formatTime(project.duration)}</span>
            <span aria-hidden="true">·</span>
            <span>{project.clips.length} clips in unified queue</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
            Clip Queue & AI Viral Finder
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Target clip length"
            value={preset}
            onChange={(e) => setPreset(e.target.value as PresetKey)}
            className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-3 py-2 text-xs font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            {Object.entries(PRESETS).map(([key, cfg]) => (
              <option key={key} value={key}>
                {cfg.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Clip count"
            value={maxClips}
            onChange={(e) => setMaxClips(Number(e.target.value))}
            className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-3 py-2 text-xs font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            {[3, 5, 6, 9, 12].map((n) => (
              <option key={n} value={n}>
                {n} clips
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={isAnalyzing || isPredictingViral || project.duration <= 0}
            onClick={() =>
              onReanalyze({
                maxClips,
                minLen: PRESETS[preset].minLen,
                maxLen: PRESETS[preset].maxLen,
              })
            }
            className="inline-flex items-center gap-2 rounded-lg border border-violet-900/70 bg-[#110E1C] px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-[#181428] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-violet-400" />
            )}
            {isAnalyzing ? "Finding Clips…" : "AI Find Clips"}
          </button>

          <button
            type="button"
            disabled={isPredictingViral || isAnalyzing || project.duration <= 0}
            onClick={onPredictViral}
            className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isPredictingViral ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Flame className="h-3.5 w-3.5" />
            )}
            {isPredictingViral ? "Predicting…" : "AI Viral Predictor"}
          </button>

          <button
            type="button"
            onClick={() => setShowManualBuilder((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              showManualBuilder
                ? "border-violet-500 bg-violet-600/20 text-white"
                : "border-violet-800/70 bg-[#1D1730] text-violet-300 hover:bg-violet-900/50"
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
            Manual Clip
          </button>
        </div>
      </div>

      {showManualBuilder && (
        <section className="rounded-xl border border-violet-800/60 bg-[#110E1C] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Manual Clip Trimmer (Mark In / Mark Out)
              </h2>
              <p className="text-xs text-slate-400">
                Scrub the timeline to set In and Out points, then add the trimmed clip directly to your unified Clip Queue.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-violet-300">
              Range: {formatTimePrecise(markIn)} – {formatTimePrecise(markOut)} ({Math.max(0.5, markOut - markIn).toFixed(1)}s)
            </span>
          </div>

          <div className="grid gap-5 lg:grid-cols-12 items-center">
            <div className="lg:col-span-5 relative aspect-video overflow-hidden rounded-lg border border-violet-900/70 bg-black">
              {restoringStreamText ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#09070F] p-4 text-center">
                  <Loader2 className="h-5 w-5 animate-spin text-violet-400" />
                  <span className="text-xs text-violet-200">{restoringStreamText}</span>
                </div>
              ) : effectiveManualUrl && !manualVideoError ? (
                <video
                  ref={manualVideoRef}
                  src={effectiveManualUrl}
                  playsInline
                  preload="auto"
                  onError={() => {
                    if (!manualUseFallback && manualFallbackUrl && manualFallbackUrl !== videoUrl) {
                      setManualUseFallback(true);
                    } else {
                      setManualVideoError(true);
                    }
                  }}
                  onTimeUpdate={(e) => setManualPlayTime(e.currentTarget.currentTime)}
                  onPlay={() => setManualPlaying(true)}
                  onPause={() => setManualPlaying(false)}
                  onClick={toggleManualPlay}
                  className="h-full w-full cursor-pointer object-contain"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-[#09070F] p-4 text-center text-xs text-slate-300">
                  <input
                    ref={relinkInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,video/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onRelinkVideoFile?.(file);
                      e.target.value = "";
                    }}
                  />
                  <span>Video preview stream unavailable</span>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {project.sourceUrl && onRestoreStream && (
                      <button
                        type="button"
                        onClick={onRestoreStream}
                        className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-violet-500"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Restore Stream
                      </button>
                    )}
                    {onRelinkVideoFile && (
                      <button
                        type="button"
                        onClick={() => relinkInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-md border border-violet-700/70 bg-[#181326] px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:border-violet-500"
                      >
                        <Upload className="h-3 w-3" />
                        Reload File
                      </button>
                    )}
                  </div>
                </div>
              )}
              <button
                type="button"
                aria-label={manualPlaying ? "Pause video" : "Play video"}
                onClick={toggleManualPlay}
                className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-500"
              >
                {manualPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-400">
                  <span>Playhead: {formatTimePrecise(manualPlayTime)}</span>
                  <span>Total: {formatTime(project.duration)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, project.duration)}
                  step={0.1}
                  value={Math.min(project.duration, manualPlayTime)}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    setManualPlayTime(t);
                    if (manualVideoRef.current) manualVideoRef.current.currentTime = t;
                  }}
                  aria-label="Manual clip scrubber"
                  className="w-full accent-violet-500"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center gap-2 rounded-lg border border-violet-950/80 bg-[#09070F] p-2.5">
                  <button
                    type="button"
                    onClick={handleMarkInClick}
                    className="rounded-md bg-[#1D1730] px-2.5 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-700 whitespace-nowrap shrink-0"
                  >
                    Mark In
                  </button>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={Math.max(0, markOut - 1)}
                    value={markIn}
                    onChange={(e) => setMarkIn(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full bg-transparent text-right font-mono text-xs tabular-nums text-white focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 rounded-lg border border-violet-950/80 bg-[#09070F] p-2.5">
                  <button
                    type="button"
                    onClick={handleMarkOutClick}
                    className="rounded-md bg-[#1D1730] px-2.5 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-700 whitespace-nowrap shrink-0"
                  >
                    Mark Out
                  </button>
                  <input
                    type="number"
                    step={0.5}
                    min={markIn + 1}
                    max={project.duration}
                    value={markOut}
                    onChange={(e) =>
                      setMarkOut(Math.min(project.duration, Math.max(markIn + 1, Number(e.target.value) || project.duration)))
                    }
                    className="w-full bg-transparent text-right font-mono text-xs tabular-nums text-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  placeholder="Optional clip title (e.g. Opening Hook)…"
                  className="flex-1 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleConfirmManualClip}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Clip
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <PhonkMixerPanel
        musicTracks={musicTracks}
        onMusicTracksUpdated={onMusicTracksUpdated}
        mixConfig={mixConfig}
        onChangeMixConfig={onChangeMixConfig}
        onUseInTimeline={(track) => {
          onChangeMixConfig({ ...mixConfig, musicFilename: track.filename });
          timelineSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          onNotify(`Loaded "${track.title}" into 4-Track Timeline Editor`, "ok");
        }}
        onNotify={onNotify}
        onMixBatchClips={handleMixBatchClips}
        batchMixBusy={batchMixBusy}
        batchMixLabel={batchMixLabel}
        clipCount={project.clips.length}
        selectedCount={selectedIds.length}
      />

      <DualTrackTimelineEditor
        containerRef={timelineSectionRef}
        project={project}
        videoUrl={effectiveManualUrl || videoUrl}
        videoBlob={videoBlob}
        cachedMediaId={cachedMediaId}
        onMediaCached={onMediaCached}
        activeClipId={timelineClipId}
        onSelectClipId={setTimelineClipId}
        musicTracks={musicTracks}
        onMusicTracksUpdated={onMusicTracksUpdated}
        mixConfig={mixConfig}
        onChangeMixConfig={onChangeMixConfig}
        onClipUpdated={onClipUpdated}
        onExportSaved={onExportSaved}
        onNotify={onNotify}
        batchFormat={batchFormat}
      />

      {project.clips.length > 0 && (
        <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Flame className="h-4 w-4 text-violet-400" />
              <span>Timeline Clip Coverage</span>
            </div>
            <span className="font-mono tabular-nums text-slate-400">
              0:00 — {formatTime(project.duration)}
            </span>
          </div>

          <div className="relative h-8 w-full overflow-hidden rounded-lg bg-[#09070F] border border-violet-950/80">
            {project.clips.map((c) => {
              const leftPct = (c.start / Math.max(1, project.duration)) * 100;
              const widthPct = Math.max(
                2,
                ((c.end - c.start) / Math.max(1, project.duration)) * 100
              );
              const score = c.viralScore ?? 75;
              const bgClass =
                c.source === "manual"
                  ? "bg-sky-500/75 hover:bg-sky-400"
                  : score >= 85
                  ? "bg-emerald-500/75 hover:bg-emerald-400"
                  : score >= 70
                  ? "bg-violet-500/75 hover:bg-violet-400"
                  : "bg-slate-500/65 hover:bg-slate-400";
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenExport(c)}
                  title={`${c.title} · ${formatTime(c.start)}–${formatTime(c.end)}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={`absolute inset-y-1 rounded transition-colors ${bgClass}`}
                />
              );
            })}
          </div>

          {viralInsight && (
            <p className="text-xs leading-relaxed text-violet-200/90">
              {viralInsight}
            </p>
          )}
        </div>
      )}

      {project.clips.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-950/70 bg-[#110E1C] px-4 py-3">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={selectAll}
              className="font-medium text-violet-300 hover:text-violet-200"
            >
              {selectedIds.length === project.clips.length ? "Clear selection" : "Select all"}
            </button>
            <span className="text-slate-400 tabular-nums">
              {selectedIds.length} selected for batch export
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex rounded-lg border border-violet-900/70 bg-[#09070F] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "cards"
                    ? "bg-violet-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode("history")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "history"
                    ? "bg-violet-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                History Table
              </button>
            </div>

            <select
              aria-label="Quick and batch export format"
              value={batchFormat}
              onChange={(e) => setBatchFormat(e.target.value as ExportFormat)}
              disabled={batchBusy}
              className="rounded-lg border border-violet-900/70 bg-[#09070F] px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="shorts">1080p Full HD Shorts (9:16)</option>
              <option value="shorts_1440">1440p QHD Shorts (9:16)</option>
              <option value="1080p">1080p Full HD (16:9)</option>
              <option value="1440p">1440p 2K QHD (16:9)</option>
              <option value="square">1080p Square (1:1)</option>
              <option value="720p">720p Fast Draft</option>
            </select>

            <button
              type="button"
              disabled={selectedIds.length === 0 || batchBusy}
              onClick={runBatchZip}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {batchBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {batchBusy ? batchStatus : `Batch Export .ZIP (${selectedIds.length})`}
            </button>
          </div>
        </div>
      )}

      {project.clips.length === 0 ? (
        <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-10 text-center space-y-3">
          <p className="font-display text-lg font-semibold text-white">
            No clips in queue yet
          </p>
          <p className="mx-auto max-w-md text-sm text-slate-400">
            Click &ldquo;AI Find Clips&rdquo; to automatically discover viral highlights, or use &ldquo;Manual Clip&rdquo; to mark custom In/Out timestamps.
          </p>
          <div className="flex justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setShowManualBuilder(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500"
            >
              <Scissors className="h-4 w-4" />
              Open Manual Clipper
            </button>
          </div>
        </div>
      ) : viewMode === "history" ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <History className="h-4 w-4 text-violet-400" />
              <span>Clip History Ledger</span>
            </div>
            <div className="inline-flex rounded-lg border border-violet-900/70 bg-[#110E1C] p-0.5 text-xs">
              {(["all", "exported", "extracted"] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setHistoryFilter(filterKey)}
                  className={`rounded-md px-2.5 py-1 font-medium capitalize transition-colors ${
                    historyFilter === filterKey
                      ? "bg-violet-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {filterKey === "all" ? "All Made" : filterKey}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-violet-950/70 bg-[#110E1C]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-violet-950/70 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Clip</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                  <th className="px-4 py-3 font-medium text-right">Length</th>
                  <th className="px-4 py-3 font-medium">Date Made</th>
                  <th className="px-4 py-3 font-medium">Time Made</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-950/60">
                {historyEntries.map((entry) => {
                  const dt = formatDateTime(entry.createdAt);
                  return (
                    <tr key={entry.id} className="hover:bg-[#181428]">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{entry.title}</div>
                        <div className="text-xs text-slate-500">
                          {entry.exportRecord ? entry.exportRecord.projectName : project.name}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-300">
                        {entry.kind === "exported" ? "Exported · " : "Queued · "}
                        {entry.subtitle}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                        {entry.durationSec.toFixed(1)}s
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-xs text-slate-200 whitespace-nowrap">
                        {dt.date}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-xs text-violet-300 whitespace-nowrap">
                        {dt.time}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {entry.exportRecord ? (
                          <button
                            type="button"
                            onClick={() => handleDownloadHistoryExport(entry.exportRecord!)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#1D1730] px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                        ) : entry.clipItem ? (
                          <button
                            type="button"
                            onClick={() => onOpenExport(entry.clipItem!)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap"
                          >
                            Edit
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="grid gap-6 xl:grid-cols-12 items-start">
          <div className="grid gap-5 sm:grid-cols-2 xl:col-span-8">
            {project.clips.map((clip) => (
              <ClipCard
                key={clip.id}
                clip={clip}
                projectCreatedAt={project.createdAt}
                videoUrl={videoUrl}
                selected={selectedIds.includes(clip.id)}
                inReel={reelClipIds.includes(clip.id)}
                exporting={quickBusyId === clip.id}
                mixingPhonk={mixingClipIds.includes(clip.id)}
                musicTracks={musicTracks}
                studioMixConfig={mixConfig}
                onMusicTracksUpdated={onMusicTracksUpdated}
                onMixPhonkClip={handleMixPhonkForClip}
                onNotify={onNotify}
                onToggleSelect={toggleSelect}
                onAddToReel={onAddToReel}
                onQuickExport={handleQuickExport}
                onOpenExport={onOpenExport}
                onDeleteClip={onDeleteClip}
              />
            ))}
          </div>

          <aside className="xl:col-span-4 rounded-xl border border-violet-950/70 bg-[#110E1C] overflow-hidden xl:sticky xl:top-6">
            <div className="border-b border-violet-950/70 px-4 py-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Clock className="h-4 w-4 text-violet-400" />
                  <span>Clip History</span>
                </div>
                <span className="font-mono tabular-nums text-xs text-slate-400">
                  {historyEntries.length} total
                </span>
              </div>
              <div className="inline-flex w-full rounded-lg border border-violet-900/70 bg-[#09070F] p-0.5 text-xs">
                {(["all", "exported", "extracted"] as const).map((filterKey) => (
                  <button
                    key={filterKey}
                    type="button"
                    onClick={() => setHistoryFilter(filterKey)}
                    className={`flex-1 rounded-md px-2 py-1 font-medium capitalize transition-colors ${
                      historyFilter === filterKey
                        ? "bg-violet-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {filterKey === "all" ? "All Made" : filterKey}
                  </button>
                ))}
              </div>
            </div>

            {historyEntries.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Clips you generate, mark manually, or export will be logged here with exact date and time.
              </div>
            ) : (
              <div className="max-h-[680px] overflow-y-auto divide-y divide-violet-950/60">
                {historyEntries.map((entry) => {
                  const dt = formatDateTime(entry.createdAt);
                  return (
                    <div
                      key={entry.id}
                      className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-[#181428] transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate text-xs font-semibold text-white">
                          {entry.title}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-400">
                          {entry.kind === "exported" ? "Exported" : "Queued"} · {entry.subtitle}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-violet-300">
                          {dt.date} · {dt.time}
                        </div>
                      </div>
                      {entry.exportRecord ? (
                        <button
                          type="button"
                          onClick={() => handleDownloadHistoryExport(entry.exportRecord!)}
                          title="Download rendered clip"
                          className="inline-flex items-center gap-1 rounded-md border border-violet-800/70 bg-[#09070F] px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-violet-700 hover:text-white shrink-0"
                        >
                          <Download className="h-3 w-3" />
                          Download
                        </button>
                      ) : entry.clipItem ? (
                        <button
                          type="button"
                          onClick={() => onOpenExport(entry.clipItem!)}
                          className="rounded-md border border-violet-800/70 bg-[#09070F] px-2 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-700 hover:text-white shrink-0"
                        >
                          Edit
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
