import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  Flame,
  Layers,
  Loader2,
  Music,
  Pause,
  Play,
  Sliders,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
} from "lucide-react";
import type { ClipItem, MusicTrackItem, PhonkMixConfig } from "../types";
import { formatDateTime, formatTime } from "../lib/mediaEngine";
import { api, apiUrl, formatFriendlyYoutubeError } from "../lib/api";

interface ClipCardProps {
  clip: ClipItem;
  projectCreatedAt?: number;
  videoUrl: string;
  selected: boolean;
  inReel: boolean;
  exporting?: boolean;
  mixingPhonk?: boolean;
  musicTracks: MusicTrackItem[];
  studioMixConfig: PhonkMixConfig;
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  onMixPhonkClip: (clip: ClipItem, config: PhonkMixConfig) => Promise<void>;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
  onToggleSelect: (id: string) => void;
  onAddToReel: (clip: ClipItem) => void;
  onQuickExport: (clip: ClipItem) => void;
  onOpenExport: (clip: ClipItem) => void;
  onDeleteClip: (id: string) => void;
}

export default function ClipCard({
  clip,
  projectCreatedAt,
  videoUrl,
  selected,
  inReel,
  exporting = false,
  mixingPhonk = false,
  musicTracks,
  studioMixConfig,
  onMusicTracksUpdated,
  onMixPhonkClip,
  onNotify,
  onToggleSelect,
  onAddToReel,
  onQuickExport,
  onOpenExport,
  onDeleteClip,
}: ClipCardProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioUploadRef = useRef<HTMLInputElement>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [exportLoadFailed, setExportLoadFailed] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  const [mixerOpen, setMixerOpen] = useState(false);
  const [localMix, setLocalMix] = useState<PhonkMixConfig>(() => ({
    musicFilename: clip.mixedMusicFilename || studioMixConfig.musicFilename || musicTracks[0]?.filename || "",
    phonkVolume: clip.phonkVolume ?? studioMixConfig.phonkVolume ?? 0.75,
    originalVolume: clip.originalVolume ?? studioMixConfig.originalVolume ?? 0.35,
    muteOriginal: clip.muteOriginal ?? studioMixConfig.muteOriginal ?? false,
    loopSyncFade: clip.loopSyncFade ?? studioMixConfig.loopSyncFade ?? true,
    musicVibe: studioMixConfig.musicVibe ?? "normal",
    autoApplyOnGenerate: true,
  }));
  const [ytPhonkUrl, setYtPhonkUrl] = useState("");
  const [fetchingTrack, setFetchingTrack] = useState(false);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  // Keep default track synced if user hasn't picked one yet
  useEffect(() => {
    setLocalMix((prev) => {
      if (prev.musicFilename && musicTracks.some((t) => t.filename === prev.musicFilename)) {
        return prev;
      }
      const nextTrack =
        clip.mixedMusicFilename ||
        studioMixConfig.musicFilename ||
        musicTracks[0]?.filename ||
        "";
      return nextTrack !== prev.musicFilename ? { ...prev, musicFilename: nextTrack } : prev;
    });
  }, [clip.mixedMusicFilename, studioMixConfig.musicFilename, musicTracks]);

  const hasRenderedExport = Boolean(clip.exportFileUrl) && !exportLoadFailed;
  const boundStart = hasRenderedExport ? 0 : clip.start;
  const boundEnd = hasRenderedExport
    ? Math.max(0.5, clip.end - clip.start || clip.duration)
    : clip.end;
  const previewSrc = hasRenderedExport
    ? apiUrl(clip.exportFileUrl!)
    : videoUrl
    ? `${videoUrl.split("#")[0]}#t=${boundStart.toFixed(2)},${boundEnd.toFixed(2)}`
    : "";

  useEffect(() => {
    setExportLoadFailed(false);
    setPreviewError(false);
    if (clip.mixedMusicFilename) {
      setMuted(false);
    }
  }, [clip.id, clip.exportFileUrl, clip.mixedMusicFilename, videoUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.readyState >= 1) {
      v.currentTime = boundStart;
    }
    setProgress(0);
    setPlaying(false);
  }, [clip.id, boundStart, boundEnd, previewSrc]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || previewError) return;
    if (v.paused) {
      if (v.currentTime < boundStart || v.currentTime >= boundEnd - 0.05) {
        v.currentTime = boundStart;
      }
      v.play()
        .then(() => setPlaying(true))
        .catch(() => {
          if (!v.muted) {
            v.muted = true;
            setMuted(true);
            v.play()
              .then(() => setPlaying(true))
              .catch(() => {});
          }
        });
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const effectiveEnd =
      hasRenderedExport && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : boundEnd;
    if (!hasRenderedExport && v.currentTime < boundStart) {
      v.currentTime = boundStart;
    } else if (v.currentTime >= effectiveEnd - 0.04) {
      v.pause();
      v.currentTime = boundStart;
      setPlaying(false);
      setProgress(0);
      return;
    }
    const span = Math.max(0.1, effectiveEnd - boundStart);
    const pct = Math.max(0, Math.min(100, ((v.currentTime - boundStart) / span) * 100));
    setProgress(pct);
  };

  const handleCardTrackUpload = async (file: File) => {
    setUploadingTrack(true);
    try {
      const res = await api.uploadMusic(file);
      onMusicTracksUpdated(res.tracks);
      if (res.track?.filename) {
        setLocalMix((prev) => ({ ...prev, musicFilename: res.track!.filename }));
        onNotify(`Loaded Phonk MP3: ${res.track.title}`, "ok");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Audio upload failed.", "error");
    } finally {
      setUploadingTrack(false);
    }
  };

  const handleCardFetchYoutubePhonk = async () => {
    const clean = ytPhonkUrl.trim();
    if (!clean || fetchingTrack) return;
    setFetchingTrack(true);
    try {
      const res = await api.downloadMusic({ queryOrUrl: clean });
      onMusicTracksUpdated(res.tracks);
      if (res.downloaded[0]) {
        setLocalMix((prev) => ({ ...prev, musicFilename: res.downloaded[0].filename }));
        onNotify(`Saved Phonk track: ${res.downloaded[0].title}`, "ok");
      }
      setYtPhonkUrl("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not download YouTube Phonk audio.";
      onNotify(formatFriendlyYoutubeError(msg), "error");
    } finally {
      setFetchingTrack(false);
    }
  };

  const handleMixClick = async () => {
    const chosenTrack =
      localMix.musicFilename ||
      studioMixConfig.musicFilename ||
      musicTracks[0]?.filename ||
      "";
    if (!chosenTrack) {
      setMixerOpen(true);
      onNotify("Select, upload, or paste a YouTube Phonk track first.", "error");
      return;
    }
    await onMixPhonkClip(clip, { ...localMix, musicFilename: chosenTrack });
    setMuted(false);
  };

  const viralScore = clip.viralScore ?? 78;
  const tierColor =
    viralScore >= 85
      ? "text-emerald-400"
      : viralScore >= 70
      ? "text-violet-300"
      : "text-slate-300";

  const sourceLabel = clip.source === "manual" ? "Manual" : "AI Viral";
  const aspectLabel = clip.aspectRatio || (hasRenderedExport ? "9:16" : "16:9");
  const activeTrackTitle =
    musicTracks.find((t) => t.filename === localMix.musicFilename)?.title ||
    clip.mixedMusicTitle ||
    "";

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-xl border bg-[#110E1C] transition-colors ${
        selected
          ? "border-violet-500"
          : "border-violet-950/80 hover:border-violet-800/80"
      }`}
    >
      <div
        className={`group relative w-full cursor-pointer bg-black overflow-hidden ${
          aspectLabel === "9:16"
            ? "aspect-[9/16] max-h-[360px]"
            : aspectLabel === "1:1"
            ? "aspect-square max-h-[320px]"
            : "aspect-video"
        }`}
        onClick={togglePlay}
      >
        {previewSrc && !previewError ? (
          <video
            key={previewSrc}
            ref={videoRef}
            src={previewSrc}
            muted={muted}
            playsInline
            preload={hasRenderedExport ? "auto" : "metadata"}
            onLoadedMetadata={(e) => {
              if (!hasRenderedExport) {
                e.currentTarget.currentTime = boundStart;
              }
            }}
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.paused) {
                if (!hasRenderedExport && Math.abs(v.currentTime - boundStart) > 0.2) {
                  v.currentTime = boundStart;
                } else if (hasRenderedExport && v.currentTime === 0 && v.duration > 0.2) {
                  v.currentTime = 0.05;
                }
              }
            }}
            onError={() => {
              if (hasRenderedExport && videoUrl) {
                setExportLoadFailed(true);
              } else {
                setPreviewError(true);
              }
            }}
            onTimeUpdate={handleTimeUpdate}
            onPause={() => setPlaying(false)}
            onPlay={() => setPlaying(true)}
            onEnded={() => {
              setPlaying(false);
              setProgress(0);
            }}
            className={`h-full w-full ${
              hasRenderedExport || aspectLabel === "9:16" ? "object-contain bg-black" : "object-cover"
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#09070F] px-4 text-center text-xs text-slate-400">
            {previewError ? "Clip preview unavailable — click Edit to re-render" : "Preview unavailable"}
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/35" />

        <label
          onClick={(e) => e.stopPropagation()}
          className="absolute left-2.5 top-2.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-black/70 hover:bg-black"
          title="Select for batch export"
        >
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(clip.id)}
            className="h-4 w-4 accent-violet-500 cursor-pointer"
          />
        </label>

        <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
          <button
            type="button"
            aria-label={muted ? "Unmute clip preview" : "Mute clip preview"}
            onClick={(e) => {
              e.stopPropagation();
              setMuted((m) => !m);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/70 text-slate-100 transition-colors hover:bg-black"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            aria-label={`Delete ${clip.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteClip(clip.id);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/70 text-slate-300 transition-colors hover:bg-red-950/90 hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/75 text-white transition-opacity ${
              playing ? "opacity-0 group-hover:opacity-100" : "opacity-100"
            }`}
          >
            {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 translate-x-0.5" />}
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs font-mono tabular-nums text-slate-200">
          <span>
            {formatTime(clip.start)} – {formatTime(clip.end)}
          </span>
          <span>{formatTime(clip.duration)}</span>
        </div>

        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div
            className="h-full bg-violet-400 transition-[width] duration-75"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-4 space-y-3.5">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex items-center gap-1.5 text-slate-400">
              <span className="font-mono text-violet-400">#{clip.rank}</span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-300">{sourceLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{clip.duration.toFixed(1)}s</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-400">{aspectLabel}</span>
            </div>
            {clip.source !== "manual" && (
              <div className={`inline-flex items-center gap-1 font-mono font-semibold ${tierColor}`}>
                <Flame className="h-3.5 w-3.5" />
                <span>{viralScore}/100</span>
              </div>
            )}
          </div>

          <h3 className="font-display text-base font-semibold leading-snug text-white">
            {clip.title}
          </h3>
          <div
            className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-400"
            title={`Made on ${formatDateTime(clip.createdAt ?? projectCreatedAt).full}`}
          >
            <Clock className="h-3 w-3 text-violet-400/80 shrink-0" />
            <span>Made {formatDateTime(clip.createdAt ?? projectCreatedAt).shortDate}</span>
            <span aria-hidden="true">·</span>
            <span>{formatDateTime(clip.createdAt ?? projectCreatedAt).shortTime}</span>
            {hasRenderedExport && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400 font-semibold">MP4 Ready</span>
              </>
            )}
            {clip.mixedMusicTitle && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-violet-300 font-semibold truncate max-w-[160px]">
                  ♪ {clip.mixedMusicTitle}
                </span>
              </>
            )}
          </div>
          <p className="text-sm leading-relaxed text-slate-400 line-clamp-2">{clip.summary}</p>

          {clip.hookScore !== undefined && clip.source !== "manual" && (
            <div className="grid grid-cols-3 gap-2 border-t border-violet-950/60 pt-2.5 text-[11px] font-mono tabular-nums text-slate-400">
              <div>
                <div className="text-slate-500">Hook</div>
                <div className="text-slate-200 font-semibold">{clip.hookScore}%</div>
              </div>
              <div>
                <div className="text-slate-500">Pacing</div>
                <div className="text-slate-200 font-semibold">{clip.pacingScore ?? 75}%</div>
              </div>
              <div>
                <div className="text-slate-500">Share</div>
                <div className="text-slate-200 font-semibold">{clip.shareabilityScore ?? 74}%</div>
              </div>
            </div>
          )}

          {clip.viralTip && clip.source !== "manual" && (
            <p className="text-xs text-violet-300/90 leading-relaxed">
              Tip: {clip.viralTip}
            </p>
          )}
        </div>

        {/* Per-Clip Phonk / Funk Audio Mixer */}
        <div className="rounded-lg border border-violet-900/60 bg-[#09070F] p-2.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setMixerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-violet-200 hover:text-white min-w-0"
            >
              <Sliders className="h-3.5 w-3.5 text-violet-400 shrink-0" />
              <span className="truncate">
                Phonk Mixer{activeTrackTitle ? `: ${activeTrackTitle}` : ""}
              </span>
              {mixerOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              )}
            </button>

            <button
              type="button"
              disabled={mixingPhonk || exporting}
              onClick={handleMixClick}
              className="inline-flex items-center gap-1 rounded-md bg-violet-600/90 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {mixingPhonk ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Music className="h-3 w-3" />
              )}
              {mixingPhonk ? "Mixing…" : "Mix & Re-Render Clip"}
            </button>
          </div>

          {mixerOpen && (
            <div className="space-y-2.5 border-t border-violet-950/70 pt-2.5">
              <input
                ref={audioUploadRef}
                type="file"
                accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCardTrackUpload(f);
                  e.target.value = "";
                }}
              />

              <div className="flex items-center gap-1.5">
                <select
                  aria-label={`Select Phonk track for ${clip.title}`}
                  value={localMix.musicFilename}
                  onChange={(e) =>
                    setLocalMix((prev) => ({ ...prev, musicFilename: e.target.value }))
                  }
                  className="min-w-0 flex-1 rounded border border-violet-900/70 bg-[#141022] px-2 py-1 text-[11px] text-slate-100 focus:border-violet-500 focus:outline-none"
                >
                  <option value="">-- Choose /api/music track --</option>
                  {musicTracks.map((t) => (
                    <option key={t.filename} value={t.filename}>
                      {t.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={uploadingTrack}
                  onClick={() => audioUploadRef.current?.click()}
                  title="Upload local MP3/WAV track"
                  className="inline-flex items-center gap-1 rounded border border-violet-800/70 bg-[#141022] px-2 py-1 text-[11px] font-medium text-violet-200 hover:border-violet-500 whitespace-nowrap shrink-0"
                >
                  {uploadingTrack ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Upload className="h-3 w-3" />
                  )}
                  MP3/WAV
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={ytPhonkUrl}
                  onChange={(e) => setYtPhonkUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCardFetchYoutubePhonk();
                    }
                  }}
                  placeholder="Paste YouTube Phonk URL or track name…"
                  className="min-w-0 flex-1 rounded border border-violet-900/70 bg-[#141022] px-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!ytPhonkUrl.trim() || fetchingTrack}
                  onClick={handleCardFetchYoutubePhonk}
                  className="inline-flex items-center gap-1 rounded border border-violet-700/70 bg-[#1D1730] px-2 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-700/40 disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  {fetchingTrack ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  Fetch
                </button>
              </div>

              <div className="space-y-1.5 text-[11px]">
                <label className="block space-y-1">
                  <div className="flex justify-between text-slate-300 tabular-nums">
                    <span>Phonk Music Volume</span>
                    <span className="font-mono text-violet-300">
                      {Math.round(localMix.phonkVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={localMix.phonkVolume}
                    onChange={(e) =>
                      setLocalMix((prev) => ({
                        ...prev,
                        phonkVolume: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-violet-500"
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-slate-300 tabular-nums">
                    <span>Original Video Audio</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-slate-400">
                        {localMix.muteOriginal
                          ? "Muted"
                          : `${Math.round(localMix.originalVolume * 100)}%`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setLocalMix((prev) => ({
                            ...prev,
                            muteOriginal: !prev.muteOriginal,
                          }))
                        }
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border ${
                          localMix.muteOriginal
                            ? "border-red-500/60 bg-red-950/60 text-red-200"
                            : "border-violet-800/70 bg-[#141022] text-slate-300"
                        }`}
                      >
                        {localMix.muteOriginal ? "Muted" : "Mute Original"}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    disabled={localMix.muteOriginal}
                    value={localMix.muteOriginal ? 0 : localMix.originalVolume}
                    onChange={(e) =>
                      setLocalMix((prev) => ({
                        ...prev,
                        originalVolume: Number(e.target.value),
                        muteOriginal: false,
                      }))
                    }
                    className="w-full accent-violet-500 disabled:opacity-40"
                  />
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-2 pt-0.5 text-slate-300">
                  <span className="inline-flex items-center gap-1">
                    <Waves className="h-3 w-3 text-violet-400" />
                    Beat Drop / Loop Sync (0.5s fade-out)
                  </span>
                  <input
                    type="checkbox"
                    checked={localMix.loopSyncFade}
                    onChange={(e) =>
                      setLocalMix((prev) => ({
                        ...prev,
                        loopSyncFade: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 accent-violet-500"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-violet-950/70 pt-3">
          <button
            type="button"
            onClick={() => onAddToReel(clip)}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              inReel
                ? "text-violet-300 bg-violet-600/20"
                : "text-slate-300 hover:bg-[#1D1730] hover:text-white"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {inReel ? "In Reel" : "+ Reel"}
          </button>

          <div className="flex items-center gap-1.5">
            {hasRenderedExport && clip.exportFileUrl ? (
              <a
                href={apiUrl(clip.exportFileUrl)}
                download={
                  clip.exportFilename ||
                  `${clip.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "clip"}.mp4`
                }
                title="Download MP4 clip directly"
                className="inline-flex items-center gap-1 rounded-lg border border-violet-700/70 bg-[#181428] px-2.5 py-1.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-700/40 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            ) : (
              <button
                type="button"
                disabled={exporting || mixingPhonk}
                onClick={() => onQuickExport(clip)}
                title="Download trimmed clip"
                className="inline-flex items-center gap-1 rounded-lg border border-violet-700/70 bg-[#181428] px-2.5 py-1.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-700/40 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exporting ? "Exporting…" : "Download"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenExport(clip)}
              className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
