import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Download,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import type {
  CaptionPosition,
  CaptionStyleId,
  ClipItem,
  ExportFormat,
  ExportRecord,
  TimelineSegment,
  TransitionType,
  VerticalMode,
  VideoProject,
} from "../types";
import {
  CAPTION_STYLES,
  formatTime,
  formatTimePrecise,
  isSquareFormat,
  isVerticalFormat,
  renderClipVideo,
} from "../lib/mediaEngine";
import { api, apiUrl, handleDownloadClip } from "../lib/api";

interface ReelBuilderProps {
  project: VideoProject;
  videoUrl: string;
  videoBlob: Blob | null;
  cachedMediaId: string | null;
  onMediaCached: (projectId: string, mediaId: string) => void;
  reelClips: TimelineSegment[];
  onReorderReel: (next: TimelineSegment[]) => void;
  onAddClipToReel: (clip: ClipItem) => void;
  onExportSaved: (record: ExportRecord, blob: Blob) => void;
  onRemoveVideo?: () => void;
  restoringStreamText?: string;
  onRestoreStream?: () => void;
  onRelinkVideoFile?: (file: File) => void;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
}

const TRANSITIONS: Array<{ id: TransitionType; label: string; desc: string }> = [
  { id: "crossfade", label: "Crossfade", desc: "Smooth dissolve" },
  { id: "dip", label: "Dip to Black", desc: "Cinema fade pulse" },
  { id: "slide", label: "Slide Left", desc: "Horizontal push" },
  { id: "wipe", label: "Wipe Right", desc: "Crisp sweep reveal" },
  { id: "zoom", label: "Zoom Punch", desc: "Circular scale in" },
  { id: "blur", label: "Blur Blend", desc: "Soft motion focus" },
  { id: "flash", label: "White Flash", desc: "High-energy strobe" },
  { id: "cut", label: "Hard Cut", desc: "Instant jump cut" },
];

export default function ReelBuilder({
  project,
  videoUrl,
  videoBlob,
  cachedMediaId,
  onMediaCached,
  reelClips,
  onReorderReel,
  onAddClipToReel,
  onExportSaved,
  onRemoveVideo,
  restoringStreamText = "",
  onRestoreStream,
  onRelinkVideoFile,
  onNotify,
}: ReelBuilderProps) {
  const previewRef = useRef<HTMLVideoElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playAll, setPlayAll] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [useFallbackSource, setUseFallbackSource] = useState(false);
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);

  const downloadedFallbackUrl = project.downloadedFileUrl ? apiUrl(project.downloadedFileUrl) : "";
  const effectiveStageUrl =
    !useFallbackSource && videoUrl ? videoUrl : downloadedFallbackUrl || videoUrl;

  useEffect(() => {
    setUseFallbackSource(false);
    setVideoLoadFailed(false);
  }, [project.id, videoUrl, downloadedFallbackUrl]);

  const [transition, setTransition] = useState<TransitionType>("crossfade");
  const [transitionDur, setTransitionDur] = useState<number>(0.45);
  const [audioCrossfade, setAudioCrossfade] = useState(true);
  const [format, setFormat] = useState<ExportFormat>("1080p");
  const [verticalMode, setVerticalMode] = useState<VerticalMode>("blur");
  const [burnSubs, setBurnSubs] = useState(true);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleId>("violet");
  const [captionPos, setCaptionPos] = useState<CaptionPosition>("bottom");
  const [normalizeAudio, setNormalizeAudio] = useState(true);
  const [fadeEdges, setFadeEdges] = useState(true);
  const [watermark, setWatermark] = useState("");

  const [rendering, setRendering] = useState(false);
  const [renderStatus, setRenderStatus] = useState("");
  const [renderPct, setRenderPct] = useState(0);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [outputName, setOutputName] = useState("edited-timeline.mp4");

  useEffect(() => {
    if (selectedIdx >= reelClips.length) {
      setSelectedIdx(Math.max(0, reelClips.length - 1));
    }
  }, [reelClips.length, selectedIdx]);

  const activeSeg = reelClips[selectedIdx] ?? null;
  const activeSegId = activeSeg?.id ?? "";
  const activeSegStart = activeSeg?.start ?? 0;

  useEffect(() => {
    const v = previewRef.current;
    if (!v || !activeSegId) return;
    if (v.paused) {
      v.currentTime = activeSegStart;
      setPlayTime(activeSegStart);
    }
  }, [activeSegId, activeSegStart]);

  useEffect(() => {
    const v = previewRef.current;
    if (!v || !activeSeg) return;
    v.playbackRate = activeSeg.speed;
    v.volume = Math.min(1, activeSeg.volume);
  }, [activeSeg]);

  const selectSegment = (idx: number, seek = true) => {
    setSelectedIdx(idx);
    const seg = reelClips[idx];
    if (seg && seek && previewRef.current) {
      previewRef.current.currentTime = seg.start;
      setPlayTime(seg.start);
    }
  };

  const togglePlay = (sequenceMode = false) => {
    const v = previewRef.current;
    if (!v || !activeSeg) return;
    if (!v.paused && sequenceMode === playAll) {
      v.pause();
      setPlaying(false);
      return;
    }
    setPlayAll(sequenceMode);
    if (v.currentTime < activeSeg.start || v.currentTime >= activeSeg.end) {
      v.currentTime = activeSeg.start;
    }
    v.playbackRate = activeSeg.speed;
    v.volume = Math.min(1, activeSeg.volume);
    v.play()
      .then(() => setPlaying(true))
      .catch(() => {
        if (!v.muted) {
          v.muted = true;
          v.play()
            .then(() => setPlaying(true))
            .catch(() => {});
        }
      });
  };

  const rawSum = reelClips.reduce((acc, c) => acc + (c.end - c.start) / c.speed, 0);
  const overlapLoss =
    transition !== "cut" && reelClips.length > 1
      ? reelClips.slice(1).reduce((acc, c, idx) => {
          const prev = reelClips[idx];
          const prevDur = (prev.end - prev.start) / prev.speed;
          const curDur = (c.end - c.start) / c.speed;
          return acc + Math.min(transitionDur, prevDur * 0.42, curDur * 0.42);
        }, 0)
      : 0;
  const totalSec = Math.max(0, rawSum - overlapLoss);

  const updateSegment = (idx: number, patch: Partial<TimelineSegment>) => {
    onReorderReel(reelClips.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const moveItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= reelClips.length) return;
    const copy = [...reelClips];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onReorderReel(copy);
    setSelectedIdx(target);
  };

  const splitSegment = (idx: number) => {
    const seg = reelClips[idx];
    if (!seg || seg.end - seg.start < 1.0) {
      onNotify("Segment must be at least 1.0s long to split.", "error");
      return;
    }
    const usePlayhead =
      idx === selectedIdx && playTime > seg.start + 0.4 && playTime < seg.end - 0.4;
    const splitAt = Number(
      (usePlayhead ? playTime : (seg.start + seg.end) / 2).toFixed(2)
    );
    const left: TimelineSegment = {
      ...seg,
      id: `${seg.id}_a_${Date.now()}`,
      title: `${seg.title} (Part 1)`,
      end: splitAt,
    };
    const right: TimelineSegment = {
      ...seg,
      id: `${seg.id}_b_${Date.now()}`,
      title: `${seg.title} (Part 2)`,
      start: splitAt,
    };
    const next = [...reelClips];
    next.splice(idx, 1, left, right);
    onReorderReel(next);
    setSelectedIdx(idx + 1);
    onNotify(`Split "${seg.title}" at ${formatTimePrecise(splitAt)}`, "ok");
  };

  const duplicateSegment = (idx: number) => {
    const seg = reelClips[idx];
    if (!seg) return;
    const copy: TimelineSegment = {
      ...seg,
      id: `seg_dup_${Date.now()}`,
      title: `${seg.title} (Copy)`,
    };
    const next = [...reelClips];
    next.splice(idx + 1, 0, copy);
    onReorderReel(next);
    setSelectedIdx(idx + 1);
  };

  const removeItem = (idx: number) => {
    onReorderReel(reelClips.filter((_, i) => i !== idx));
  };

  const addCustomSegment = () => {
    const start = Math.max(0, Math.min(project.duration - 4, playTime || 0));
    const end = Math.min(project.duration, start + 10);
    const seg: TimelineSegment = {
      id: `seg_custom_${Date.now()}`,
      title: `Cut Segment ${reelClips.length + 1}`,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      speed: 1,
      volume: 1,
    };
    onReorderReel([...reelClips, seg]);
    setSelectedIdx(reelClips.length);
  };

  const renderReel = async () => {
    if (!videoBlob && !cachedMediaId) {
      onNotify("Source video unavailable for rendering.", "error");
      return;
    }
    if (reelClips.length === 0) {
      onNotify("Add at least one clip to build your timeline.", "error");
      return;
    }

    setRendering(true);
    setRenderPct(0);
    setOutputUrl(null);
    try {
      let result: { blob: Blob; mimeType: string; seconds: number };

      try {
        let mediaId = cachedMediaId;
        if (!mediaId && videoBlob) {
          setRenderStatus("Uploading media…");
          const cached = await api.cacheMedia(videoBlob, project.name, (p) => setRenderPct(p));
          mediaId = cached.mediaId;
          onMediaCached(project.id, mediaId);
        }
        if (!mediaId) throw new Error("Source media unavailable.");
        setRenderPct(0);
        setRenderStatus("Rendering FFmpeg MP4…");
        const buildPayload = (activeMediaId: string) => ({
          mediaId: activeMediaId,
          segments: reelClips.map((c) => ({
            start: c.start,
            end: c.end,
            speed: c.speed,
            volume: c.volume,
          })),
          words: project.words,
          format,
          verticalMode,
          burnSubtitles: burnSubs,
          captionStyle,
          captionPosition: captionPos,
          fade: fadeEdges,
          normalizeAudio,
          transition,
          transitionDuration: transitionDur,
          audioCrossfade,
          panOffset: 0,
          watermark,
        });
        try {
          result = await api.renderFfmpeg(buildPayload(mediaId));
        } catch (firstErr) {
          if (videoBlob) {
            setRenderStatus("Re-syncing media…");
            const reCached = await api.cacheMedia(videoBlob, project.name, (p) => setRenderPct(p));
            mediaId = reCached.mediaId;
            onMediaCached(project.id, mediaId);
            setRenderPct(0);
            setRenderStatus("Rendering FFmpeg MP4…");
            result = await api.renderFfmpeg(buildPayload(mediaId));
          } else {
            throw firstErr;
          }
        }
      } catch (ffmpegErr) {
        if (!videoBlob) throw ffmpegErr;
        setRenderStatus("Rendering locally in browser…");
        result = await renderClipVideo({
          videoBlob,
          segments: reelClips.map((c) => ({
            start: c.start,
            end: c.end,
            label: c.title,
            speed: c.speed,
            volume: c.volume,
          })),
          words: project.words,
          format,
          verticalMode,
          burnSubtitles: burnSubs,
          captionStyle,
          captionPosition: captionPos,
          fade: fadeEdges,
          normalizeAudio,
          transition,
          transitionDuration: transitionDur,
          watermark,
          onProgress: setRenderPct,
        });
      }

      const ext = result.mimeType.includes("mp4") ? "mp4" : "webm";
      const fileName = `${project.name.replace(/\.[^.]+$/, "")}-edited.${ext}`;
      const url = URL.createObjectURL(result.blob);
      setOutputUrl(url);
      setOutputName(fileName);

      onExportSaved(
        {
          id: `exp_${Date.now()}`,
          projectId: project.id,
          projectName: project.name,
          title: `${project.name} (Timeline · ${reelClips.length} cuts)`,
          format,
          seconds: result.seconds || totalSec,
          sizeBytes: result.blob.size,
          mimeType: result.mimeType,
          createdAt: Date.now(),
        },
        result.blob
      );
      onNotify("Edited video rendered with transitions & cuts", "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Timeline render failed", "error");
    } finally {
      setRendering(false);
      setRenderStatus("");
    }
  };

  const availableToAdd = project.clips;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-violet-950/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span>{reelClips.length} timeline clips</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-violet-300">{formatTime(totalSec)} edited runtime</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
            Timeline Editor & Transitions
          </h1>
        </div>

        <button
          type="button"
          disabled={rendering || reelClips.length === 0}
          onClick={renderReel}
          className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {rendering ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Layers className="h-4 w-4" />
          )}
          {rendering
            ? renderPct > 0
              ? `${renderStatus} ${renderPct}%`
              : renderStatus || "Rendering…"
            : "Render Edited Video"}
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Preview Monitor + Visual Timeline Sequence */}
        <div className="lg:col-span-7 space-y-5">
          {/* Interactive Monitor */}
          {(effectiveStageUrl || restoringStreamText || videoLoadFailed) && activeSeg && (
            <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-4 space-y-3">
              <div className="relative overflow-hidden rounded-lg border border-violet-900/60 bg-black aspect-video">
                {restoringStreamText ? (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center">
                    <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
                    <span className="text-xs font-medium text-violet-200">{restoringStreamText}</span>
                  </div>
                ) : effectiveStageUrl && !videoLoadFailed ? (
                  <video
                    ref={previewRef}
                    src={effectiveStageUrl}
                    playsInline
                    preload="auto"
                    onClick={() => togglePlay(false)}
                    onLoadedMetadata={(e) => {
                      e.currentTarget.currentTime = activeSeg.start;
                    }}
                    onLoadedData={(e) => {
                      if (
                        e.currentTarget.paused &&
                        Math.abs(e.currentTarget.currentTime - activeSeg.start) > 0.25
                      ) {
                        e.currentTarget.currentTime = activeSeg.start;
                      }
                    }}
                    onError={() => {
                      if (!useFallbackSource && downloadedFallbackUrl && downloadedFallbackUrl !== videoUrl) {
                        setUseFallbackSource(true);
                      } else {
                        setVideoLoadFailed(true);
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setPlayTime(t);
                      if (t >= activeSeg.end) {
                        if (playAll && selectedIdx < reelClips.length - 1) {
                          const nextSeg = reelClips[selectedIdx + 1];
                          setSelectedIdx(selectedIdx + 1);
                          e.currentTarget.currentTime = nextSeg.start;
                          e.currentTarget.playbackRate = nextSeg.speed;
                          e.currentTarget.volume = Math.min(1, nextSeg.volume);
                        } else if (playAll) {
                          e.currentTarget.pause();
                          setPlaying(false);
                          setPlayAll(false);
                        } else {
                          e.currentTarget.currentTime = activeSeg.start;
                        }
                      }
                    }}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    className="h-full w-full cursor-pointer object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center text-xs text-slate-300">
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
                    <span>Timeline video stream expired or unavailable</span>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {project.sourceUrl && onRestoreStream && (
                        <button
                          type="button"
                          onClick={onRestoreStream}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Restore Stream
                        </button>
                      )}
                      {onRelinkVideoFile && (
                        <button
                          type="button"
                          onClick={() => relinkInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181326] px-3 py-1.5 text-xs font-medium text-violet-200 hover:border-violet-500 hover:text-white"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Reload Video File
                        </button>
                      )}
                    </div>
                  </div>
                )}
                <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/75 px-2.5 py-1 text-xs font-mono tabular-nums text-violet-300">
                  Clip {selectedIdx + 1} · {formatTimePrecise(playTime)} / {formatTimePrecise(activeSeg.end)}
                </div>
                {onRemoveVideo && (
                  <button
                    type="button"
                    onClick={onRemoveVideo}
                    aria-label="Remove video"
                    className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-black/75 px-2.5 py-1 text-xs font-medium text-red-200 hover:border-red-400 hover:bg-red-950/90"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove Video
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => togglePlay(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                  >
                    {playing && !playAll ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {playing && !playAll ? "Pause" : "Loop Segment"}
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePlay(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 bg-[#09070F] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#181428]"
                  >
                    {playing && playAll ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 text-violet-400" />}
                    Play Full Sequence
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => splitSegment(selectedIdx)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-700/40"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  Split at Playhead
                </button>
              </div>
            </div>
          )}

          {/* Sequence Blocks */}
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Sequence Track
              </h2>
              <button
                type="button"
                onClick={addCustomSegment}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 bg-[#09070F] px-3 py-1.5 text-xs font-medium text-violet-300 hover:border-violet-500 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Cut Segment
              </button>
            </div>

            {reelClips.length === 0 ? (
              <div className="rounded-lg border border-dashed border-violet-900/70 bg-[#09070F] p-8 text-center text-sm text-slate-400">
                Your timeline is empty. Add clips from the tray below or create a custom cut.
              </div>
            ) : (
              <div className="space-y-2.5">
                {reelClips.map((c, idx) => {
                  const isSelected = idx === selectedIdx;
                  const outLen = (c.end - c.start) / c.speed;
                  return (
                    <div key={c.id} className="space-y-2">
                      <div
                        onClick={() => selectSegment(idx)}
                        className={`cursor-pointer rounded-lg border px-3.5 py-2.5 transition-colors ${
                          isSelected
                            ? "border-violet-500 bg-violet-600/10"
                            : "border-violet-900/60 bg-[#09070F] hover:border-violet-800"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-violet-400">
                              <span>0{idx + 1}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {formatTimePrecise(c.start)} – {formatTimePrecise(c.end)}
                              </span>
                              <span className="text-slate-500">
                                ({outLen.toFixed(1)}s @ {c.speed.toFixed(2)}x · {Math.round(c.volume * 100)}% vol)
                              </span>
                            </div>
                            <div className="truncate text-sm font-medium text-white">{c.title}</div>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              title="Split segment"
                              aria-label="Split segment"
                              onClick={() => splitSegment(idx)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-[#181428] hover:text-violet-300"
                            >
                              <Scissors className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Duplicate segment"
                              aria-label="Duplicate segment"
                              onClick={() => duplicateSegment(idx)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-[#181428] hover:text-white"
                            >
                              <CopyPlus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move up"
                              disabled={idx === 0}
                              onClick={() => moveItem(idx, -1)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-[#181428] hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move down"
                              disabled={idx === reelClips.length - 1}
                              onClick={() => moveItem(idx, 1)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-[#181428] hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Remove segment"
                              onClick={() => removeItem(idx)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isSelected && (
                          <div
                            className="mt-3 grid gap-3 border-t border-violet-950/80 pt-3 sm:grid-cols-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="space-y-1">
                              <label className="block text-[11px] text-slate-400">Trim Start (s)</label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSegment(idx, {
                                      start: Math.max(0, Number((c.start - 0.5).toFixed(2))),
                                    })
                                  }
                                  className="rounded border border-violet-900/70 bg-[#110E1C] px-2 py-1 text-xs font-mono text-slate-300 hover:text-white"
                                >
                                  -0.5
                                </button>
                                <input
                                  type="number"
                                  step="0.1"
                                  min={0}
                                  max={c.end - 0.5}
                                  value={c.start}
                                  onChange={(e) =>
                                    updateSegment(idx, {
                                      start: Math.max(
                                        0,
                                        Math.min(c.end - 0.5, Number(e.target.value) || 0)
                                      ),
                                    })
                                  }
                                  className="w-full rounded border border-violet-900/70 bg-[#110E1C] py-1 text-center font-mono text-xs tabular-nums text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSegment(idx, {
                                      start: Math.min(c.end - 0.5, Number((c.start + 0.5).toFixed(2))),
                                    })
                                  }
                                  className="rounded border border-violet-900/70 bg-[#110E1C] px-2 py-1 text-xs font-mono text-slate-300 hover:text-white"
                                >
                                  +0.5
                                </button>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] text-slate-400">Trim End (s)</label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSegment(idx, {
                                      end: Math.max(c.start + 0.5, Number((c.end - 0.5).toFixed(2))),
                                    })
                                  }
                                  className="rounded border border-violet-900/70 bg-[#110E1C] px-2 py-1 text-xs font-mono text-slate-300 hover:text-white"
                                >
                                  -0.5
                                </button>
                                <input
                                  type="number"
                                  step="0.1"
                                  min={c.start + 0.5}
                                  max={project.duration}
                                  value={c.end}
                                  onChange={(e) =>
                                    updateSegment(idx, {
                                      end: Math.min(
                                        project.duration,
                                        Math.max(c.start + 0.5, Number(e.target.value) || c.end)
                                      ),
                                    })
                                  }
                                  className="w-full rounded border border-violet-900/70 bg-[#110E1C] py-1 text-center font-mono text-xs tabular-nums text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSegment(idx, {
                                      end: Math.min(
                                        project.duration,
                                        Number((c.end + 0.5).toFixed(2))
                                      ),
                                    })
                                  }
                                  className="rounded border border-violet-900/70 bg-[#110E1C] px-2 py-1 text-xs font-mono text-slate-300 hover:text-white"
                                >
                                  +0.5
                                </button>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
                                <span>Playback Speed</span>
                                <span className="font-mono text-violet-300">{c.speed.toFixed(2)}x</span>
                              </div>
                              <input
                                type="range"
                                min={0.5}
                                max={2.0}
                                step={0.05}
                                value={c.speed}
                                onChange={(e) =>
                                  updateSegment(idx, { speed: Number(e.target.value) })
                                }
                                className="w-full accent-violet-500"
                              />
                            </div>

                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Volume2 className="h-3 w-3" /> Clip Volume
                                </span>
                                <span className="font-mono text-violet-300">
                                  {Math.round(c.volume * 100)}%
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={2.0}
                                step={0.05}
                                value={c.volume}
                                onChange={(e) =>
                                  updateSegment(idx, { volume: Number(e.target.value) })
                                }
                                className="w-full accent-violet-500"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {idx < reelClips.length - 1 && (
                        <div className="flex items-center justify-center text-[11px] font-mono text-violet-400">
                          {transition === "cut"
                            ? "— Hard Cut —"
                            : `— ${transition} (${transitionDur.toFixed(2)}s${
                                audioCrossfade ? " · audio blend" : ""
                              }) —`}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {availableToAdd.length > 0 && (
            <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-3">
              <h3 className="text-xs font-medium text-slate-400">Insert Detected Highlights</h3>
              <div className="flex flex-wrap gap-2">
                {availableToAdd.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onAddClipToReel(c)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-violet-500 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5 text-violet-400" />
                    <span className="truncate max-w-[180px]">{c.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {outputUrl && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-emerald-300">
                  Edited video ready
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await handleDownloadClip(outputUrl, outputName);
                      onNotify(`Downloaded ${outputName}`, "ok");
                    } catch (err) {
                      onNotify(
                        err instanceof Error ? err.message : "Clip download failed.",
                        "error"
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
              </div>
              <video src={outputUrl} controls className="w-full rounded-lg bg-black max-h-80" />
            </div>
          )}
        </div>

        {/* Right: Transitions, Framing & Caption Controls */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-5">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-400">
                Built-In Clip Transitions (FFmpeg + Canvas)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {TRANSITIONS.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => setTransition(tr.id)}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      transition === tr.id
                        ? "border-violet-500 bg-violet-600/15 text-white"
                        : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                    }`}
                  >
                    <div className="text-xs font-semibold">{tr.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{tr.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {transition !== "cut" && (
              <div className="space-y-3 rounded-lg border border-violet-950/70 bg-[#09070F] p-3">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                    <span>Transition Length</span>
                    <span className="font-mono text-violet-300">{transitionDur.toFixed(2)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.2}
                    step={0.05}
                    value={transitionDur}
                    onChange={(e) => setTransitionDur(Number(e.target.value))}
                    className="w-full accent-violet-500"
                  />
                </div>

                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span className="text-slate-300">Smooth audio crossfade between cuts</span>
                  <input
                    type="checkbox"
                    checked={audioCrossfade}
                    onChange={(e) => setAudioCrossfade(e.target.checked)}
                    className="h-4 w-4 accent-violet-500"
                  />
                </label>
              </div>
            )}

            <div className="space-y-2 border-t border-violet-950/70 pt-4">
              <label className="block text-xs font-medium text-slate-400">
                Output Resolution & Quality
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "1440p", label: "1440p 2K QHD (16:9)" },
                    { id: "1080p", label: "1080p Full HD (16:9)" },
                    { id: "shorts_1440", label: "1440p Shorts (9:16)" },
                    { id: "shorts", label: "1080p Shorts (9:16)" },
                    { id: "square", label: "1080p Square (1:1)" },
                    { id: "720p", label: "720p Fast Draft" },
                  ] as Array<{ id: ExportFormat; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFormat(f.id)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium ${
                      format === f.id
                        ? "border-violet-500 bg-violet-600/15 text-white"
                        : "border-violet-950/80 bg-[#09070F] text-slate-300"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {(isVerticalFormat(format) || isSquareFormat(format)) && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {(
                    [
                      { id: "blur", label: "Fit with blur" },
                      { id: "crop", label: "Center crop" },
                    ] as Array<{ id: VerticalMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setVerticalMode(m.id)}
                      className={`rounded-lg border py-1.5 text-xs font-medium ${
                        verticalMode === m.id
                          ? "border-violet-500 bg-violet-600/15 text-white"
                          : "border-violet-950/80 bg-[#09070F] text-slate-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-violet-950/70 pt-4">
              <label className="flex items-center justify-between text-sm cursor-pointer">
                <span className="font-medium text-white">Burn in animated captions</span>
                <input
                  type="checkbox"
                  checked={burnSubs}
                  onChange={(e) => setBurnSubs(e.target.checked)}
                  className="h-4 w-4 accent-violet-500"
                />
              </label>

              {burnSubs && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {CAPTION_STYLES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setCaptionStyle(s.id)}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                          captionStyle === s.id
                            ? "border-violet-500 bg-violet-600/15 text-white"
                            : "border-violet-950/80 bg-[#09070F] text-slate-300"
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full ${s.swatchClass}`} />
                        <span>{s.title}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(["bottom", "center", "top"] as CaptionPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setCaptionPos(pos)}
                        className={`rounded-lg border py-1.5 text-xs font-medium capitalize ${
                          captionPos === pos
                            ? "border-violet-500 bg-violet-600/15 text-white"
                            : "border-violet-950/80 bg-[#09070F] text-slate-400"
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="space-y-2.5 border-t border-violet-950/70 pt-4">
              <input
                type="text"
                value={watermark}
                onChange={(e) => setWatermark(e.target.value)}
                placeholder="Optional watermark (e.g. @channel)"
                className="w-full rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2 text-xs text-slate-300 cursor-pointer">
                  <span>Normalize audio</span>
                  <input
                    type="checkbox"
                    checked={normalizeAudio}
                    onChange={(e) => setNormalizeAudio(e.target.checked)}
                    className="h-3.5 w-3.5 accent-violet-500"
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2 text-xs text-slate-300 cursor-pointer">
                  <span>Edge fades</span>
                  <input
                    type="checkbox"
                    checked={fadeEdges}
                    onChange={(e) => setFadeEdges(e.target.checked)}
                    className="h-3.5 w-3.5 accent-violet-500"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
