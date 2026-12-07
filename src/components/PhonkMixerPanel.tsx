import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Flame,
  Loader2,
  Music,
  Play,
  Sliders,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
} from "lucide-react";
import type { MusicTrackItem, PhonkMixConfig } from "../types";
import { api, apiUrl, formatFriendlyYoutubeError } from "../lib/api";
import { formatBytes, formatTime, MUSIC_VIBE_MODES } from "../lib/mediaEngine";
import {
  BUILT_IN_PHONK_PRESETS,
  findMatchingSavedTrack,
  type BuiltInPhonkPreset,
} from "../lib/phonkPresets";
import Gta6PhonkPack from "./Gta6PhonkPack";

interface PhonkMixerPanelProps {
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  mixConfig: PhonkMixConfig;
  onChangeMixConfig: (next: PhonkMixConfig) => void;
  onUseInTimeline?: (track: MusicTrackItem) => void;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
  onMixBatchClips?: () => void;
  batchMixBusy?: boolean;
  batchMixLabel?: string;
  clipCount: number;
  selectedCount: number;
}

export default function PhonkMixerPanel({
  musicTracks,
  onMusicTracksUpdated,
  mixConfig,
  onChangeMixConfig,
  onUseInTimeline,
  onNotify,
  onMixBatchClips,
  batchMixBusy = false,
  batchMixLabel = "",
  clipCount,
  selectedCount,
}: PhonkMixerPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [queryUrl, setQueryUrl] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [presetBusy, setPresetBusy] = useState<string | null>(null);
  const [auditioning, setAuditioning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
      }
    };
  }, []);

  const stopAudition = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setAuditioning(null);
  };

  const toggleAudition = async (track: MusicTrackItem) => {
    if (auditioning === track.filename) {
      stopAudition();
      return;
    }
    onChangeMixConfig({ ...mixConfig, musicFilename: track.filename });
    try {
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.src = apiUrl(track.url);
      audio.loop = mixConfig.loopSyncFade;
      audio.volume = Math.max(0.05, Math.min(1, mixConfig.phonkVolume));
      audio.playbackRate =
        mixConfig.musicVibe === "slowed_reverb"
          ? 0.85
          : mixConfig.musicVibe === "sped_up"
          ? 1.15
          : 1.0;
      await audio.play();
      setAuditioning(track.filename);
    } catch {
      onNotify("Click anywhere on the studio page to allow audio preview.", "error");
    }
  };

  const matchedQueryTrack = findMatchingSavedTrack(queryUrl, musicTracks);

  const handleDownloadQuery = async (target: string, presetName?: string) => {
    const clean = target.trim();
    if (!clean || downloading || uploading || presetBusy) return;
    setErrorMsg("");

    const existing = findMatchingSavedTrack(clean, musicTracks);
    if (existing) {
      onChangeMixConfig({
        ...mixConfig,
        musicFilename: existing.filename,
      });
      onUseInTimeline?.(existing);
      onNotify(`Saved in Library (Ready): ${existing.title}`, "ok");
      if (!presetName) setQueryUrl("");
      return;
    }

    if (presetName) setPresetBusy(presetName);
    else setDownloading(true);
    try {
      const res = await api.downloadMusic({ queryOrUrl: clean });
      onMusicTracksUpdated(res.tracks);
      if (res.downloaded[0]) {
        onChangeMixConfig({
          ...mixConfig,
          musicFilename: res.downloaded[0].filename,
        });
        onNotify(
          res.alreadySaved
            ? `Saved in Library (Ready): ${res.downloaded[0].title}`
            : `Saved Phonk track: ${res.downloaded[0].title}`,
          "ok"
        );
      }
      if (!presetName) setQueryUrl("");
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Failed to download Phonk MP3.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setErrorMsg(clean);
      onNotify(clean, "error");
    } finally {
      setDownloading(false);
      setPresetBusy(null);
    }
  };

  const handleUploadAudio = async (file: File) => {
    if (uploading || downloading) return;
    setErrorMsg("");
    setUploading(true);
    try {
      const res = await api.uploadMusic(file);
      onMusicTracksUpdated(res.tracks);
      if (res.track?.filename) {
        onChangeMixConfig({
          ...mixConfig,
          musicFilename: res.track.filename,
        });
        onNotify(`Uploaded Phonk track: ${res.track.title}`, "ok");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to upload audio file.";
      setErrorMsg(msg);
      onNotify(msg, "error");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteTrack = async (filename: string) => {
    try {
      if (auditioning === filename) stopAudition();
      const res = await api.deleteMusic(filename);
      onMusicTracksUpdated(res.tracks);
      if (mixConfig.musicFilename === filename) {
        onChangeMixConfig({
          ...mixConfig,
          musicFilename: res.tracks[0]?.filename || "",
        });
      }
      onNotify("Removed track from library", "ok");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not remove track.", "error");
    }
  };

  const selectedTrack = musicTracks.find((t) => t.filename === mixConfig.musicFilename) || null;
  const phonkPct = Math.round(mixConfig.phonkVolume * 100);
  const origPct = Math.round(mixConfig.originalVolume * 100);

  return (
    <section className="rounded-xl border border-violet-800/60 bg-[#110E1C] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-950/70 px-5 py-3.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2.5 text-left"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-700/60 bg-violet-600/20 text-violet-300">
            <Sliders className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-bold text-white">
                Phonk / Funk Audio Mixer
              </h2>
              <span className="rounded bg-[#1D1730] px-2 py-0.5 font-mono text-[11px] text-violet-200">
                {selectedTrack ? selectedTrack.title : "No Track Selected"}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Blend Brazilian Phonk / Funk MP3s with your clips · Phonk {phonkPct}% · Original{" "}
              {mixConfig.muteOriginal ? "Muted" : `${origPct}%`}
              {mixConfig.loopSyncFade ? " · Loop + 0.5s Fade" : ""}
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-slate-400 ml-1" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 ml-1" />
          )}
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleUploadAudio(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={uploading || downloading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 bg-[#181428] px-3 py-1.5 text-xs font-semibold text-violet-200 transition-colors hover:border-violet-500 hover:text-white disabled:opacity-50 whitespace-nowrap"
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {uploading ? "Uploading…" : "Upload MP3/WAV"}
          </button>

          {onMixBatchClips && clipCount > 0 && (
            <button
              type="button"
              disabled={!selectedTrack || batchMixBusy}
              onClick={onMixBatchClips}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-45 whitespace-nowrap"
            >
              {batchMixBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Flame className="h-3.5 w-3.5" />
              )}
              {batchMixBusy
                ? batchMixLabel || "Mixing…"
                : selectedCount > 0
                ? `Mix Selected (${selectedCount})`
                : `Mix All Clips (${clipCount})`}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="p-5 space-y-4">
          {/* Sliders & Toggles */}
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Phonk Music Volume */}
            <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  <Music className="h-3.5 w-3.5 text-violet-400" />
                  Phonk Music Volume
                </span>
                <span className="font-mono tabular-nums text-violet-300 font-semibold">
                  {phonkPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={mixConfig.phonkVolume}
                onChange={(e) => {
                  const nextVol = Number(e.target.value);
                  onChangeMixConfig({ ...mixConfig, phonkVolume: nextVol });
                  if (audioRef.current) audioRef.current.volume = nextVol;
                }}
                aria-label="Phonk Music Volume"
                className="w-full accent-violet-500"
              />
            </div>

            {/* Original Video Audio Volume + Mute Toggle */}
            <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  {mixConfig.muteOriginal ? (
                    <VolumeX className="h-3.5 w-3.5 text-red-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-violet-400" />
                  )}
                  Original Video Audio
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums text-slate-300">
                    {mixConfig.muteOriginal ? "0%" : `${origPct}%`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeMixConfig({
                        ...mixConfig,
                        muteOriginal: !mixConfig.muteOriginal,
                      })
                    }
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold border transition-colors ${
                      mixConfig.muteOriginal
                        ? "border-red-500/60 bg-red-950/60 text-red-200"
                        : "border-violet-800/70 bg-[#181428] text-slate-300 hover:text-white"
                    }`}
                  >
                    {mixConfig.muteOriginal ? "Muted" : "Mute Original"}
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={mixConfig.muteOriginal}
                value={mixConfig.muteOriginal ? 0 : mixConfig.originalVolume}
                onChange={(e) =>
                  onChangeMixConfig({
                    ...mixConfig,
                    originalVolume: Number(e.target.value),
                    muteOriginal: false,
                  })
                }
                aria-label="Original Video Audio Volume"
                className="w-full accent-violet-500 disabled:opacity-40"
              />
            </div>

            {/* Beat Drop / Loop Sync + Vibe */}
            <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
              <label className="flex cursor-pointer items-start justify-between gap-2 text-xs">
                <div>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                    <Waves className="h-3.5 w-3.5 text-violet-400" />
                    Beat Drop / Loop Sync
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Loop Phonk track &amp; add 0.5s end fade-out
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={mixConfig.loopSyncFade}
                  onChange={(e) =>
                    onChangeMixConfig({ ...mixConfig, loopSyncFade: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 accent-violet-500 cursor-pointer"
                />
              </label>

              <div className="flex flex-wrap gap-1.5">
                {MUSIC_VIBE_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onChangeMixConfig({ ...mixConfig, musicVibe: m.id });
                      if (audioRef.current) {
                        audioRef.current.playbackRate =
                          m.id === "slowed_reverb" ? 0.85 : m.id === "sped_up" ? 1.15 : 1.0;
                      }
                    }}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      mixConfig.musicVibe === m.id
                        ? "border-violet-500 bg-violet-600/25 text-white"
                        : "border-violet-950/80 bg-[#141022] text-slate-400 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* YouTube Phonk Downloader + 12 Named Phonk/Funk Presets */}
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Choose Built-In Phonk / Funk Preset"
                value=""
                disabled={Boolean(presetBusy) || downloading}
                onChange={(e) => {
                  const chosen = BUILT_IN_PHONK_PRESETS.find((p) => p.id === e.target.value);
                  if (chosen) {
                    void handleDownloadQuery(chosen.query, chosen.title);
                  }
                }}
                className="sm:w-64 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs font-medium text-violet-100 focus:border-violet-500 focus:outline-none disabled:opacity-50"
              >
                <option value="" disabled>
                  Select Built-In Phonk Preset (12)…
                </option>
                {BUILT_IN_PHONK_PRESETS.map((preset: BuiltInPhonkPreset) => {
                  const saved = Boolean(findMatchingSavedTrack(preset.title, musicTracks));
                  return (
                    <option key={preset.id} value={preset.id}>
                      {saved ? "Ready · " : "Download · "}
                      {preset.title}
                    </option>
                  );
                })}
              </select>

              <input
                type="text"
                value={queryUrl}
                onChange={(e) => setQueryUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleDownloadQuery(queryUrl);
                  }
                }}
                disabled={downloading || Boolean(presetBusy)}
                placeholder="Paste YouTube Phonk/Funk URL (e.g. Montagem / Brazilian Phonk) or type track name…"
                className="flex-1 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={!queryUrl.trim() || downloading || Boolean(presetBusy)}
                onClick={() => handleDownloadQuery(queryUrl)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#1D1730] px-3.5 py-2 text-xs font-semibold text-violet-100 hover:bg-violet-700/40 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {downloading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : matchedQueryTrack ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {downloading
                  ? "Downloading MP3…"
                  : matchedQueryTrack
                  ? "Saved in Library (Ready)"
                  : "Fetch YouTube Phonk"}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-400">
                Built-In Phonk / Funk Library Presets (12 · click once to fetch MP3 &amp; keep saved on disk):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BUILT_IN_PHONK_PRESETS.map((preset) => {
                  const busy = presetBusy === preset.title;
                  const presetSaved = Boolean(findMatchingSavedTrack(preset.title, musicTracks));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={Boolean(presetBusy) || downloading}
                      onClick={() => handleDownloadQuery(preset.query, preset.title)}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] disabled:opacity-50 ${
                        presetSaved
                          ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200 hover:border-emerald-400"
                          : "border-violet-900/70 bg-[#09070F] text-violet-200 hover:border-violet-500 hover:text-white"
                      }`}
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : presetSaved ? (
                        <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Download className="h-3 w-3 text-violet-400" />
                      )}
                      {preset.title}
                    </button>
                  );
                })}
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs font-mono text-red-200"
              >
                {errorMsg}
              </div>
            )}
          </div>

          <Gta6PhonkPack
            musicTracks={musicTracks}
            onMusicTracksUpdated={onMusicTracksUpdated}
            selectedFilename={mixConfig.musicFilename}
            auditioningFilename={auditioning}
            onToggleAudition={toggleAudition}
            onUseInTimeline={(track) => {
              onChangeMixConfig({ ...mixConfig, musicFilename: track.filename });
              onUseInTimeline?.(track);
            }}
            onNotify={onNotify}
            externalBusy={downloading || uploading || Boolean(presetBusy)}
          />

          {/* Persistent Saved Tracks Library Grid */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Saved Phonk MP3 Library ({musicTracks.length}) · Persisted on disk</span>
              <span>Instant play preview or send to 2-Track Timeline</span>
            </div>
            {musicTracks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-violet-900/60 bg-[#09070F] px-4 py-3 text-xs text-slate-400">
                No Phonk tracks saved yet. Upload an MP3/WAV or paste a YouTube Phonk link above.
              </div>
            ) : (
              <div className="grid max-h-48 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                {musicTracks.map((track) => {
                  const isSelected = mixConfig.musicFilename === track.filename;
                  const isPlaying = auditioning === track.filename;
                  return (
                    <div
                      key={track.filename}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        isSelected
                          ? "border-violet-500 bg-violet-600/20 text-white"
                          : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onChangeMixConfig({ ...mixConfig, musicFilename: track.filename })
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-semibold capitalize">
                          {track.title}
                        </div>
                        <div className="truncate font-mono text-[10px] text-emerald-300">
                          Saved in Library (Ready)
                        </div>
                        <div className="truncate font-mono text-[10px] tabular-nums text-slate-400">
                          {track.duration ? `${formatTime(track.duration)} · ` : ""}
                          {formatBytes(track.sizeBytes)}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {onUseInTimeline && (
                          <button
                            type="button"
                            onClick={() => onUseInTimeline(track)}
                            className="rounded border border-violet-700/70 bg-[#181428] px-2 py-1 text-[10px] font-semibold text-violet-100 hover:border-violet-400 hover:text-white whitespace-nowrap"
                          >
                            Use in Timeline
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={isPlaying ? `Stop ${track.title}` : `Preview ${track.title}`}
                          onClick={() => toggleAudition(track)}
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                            isPlaying
                              ? "border-violet-400 bg-violet-500 text-white"
                              : "border-violet-800/70 bg-[#141022] text-violet-300 hover:text-white"
                          }`}
                        >
                          {isPlaying ? (
                            <Square className="h-2.5 w-2.5 fill-current" />
                          ) : (
                            <Play className="h-2.5 w-2.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${track.title}`}
                          onClick={() => handleDeleteTrack(track.filename)}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-violet-950/80 bg-[#141022] text-slate-400 hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
