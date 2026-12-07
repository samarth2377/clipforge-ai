import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Flame,
  Layers,
  Link2,
  Loader2,
  Music,
  Pause,
  Play,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  ExportFormat,
  ExportRecord,
  MusicTrackItem,
  MusicVibeMode,
  PhonkMixConfig,
} from "../types";
import {
  formatBytes,
  formatTimePrecise,
  MUSIC_VIBE_MODES,
  probeVideoMeta,
  renderClipVideo,
} from "../lib/mediaEngine";
import {
  api,
  apiUrl,
  formatFriendlyYoutubeError,
  handleDownloadClip,
  isYoutubeCloudBlockError,
} from "../lib/api";
import {
  BUILT_IN_PHONK_PRESETS,
  findMatchingSavedTrack,
  type BuiltInPhonkPreset,
} from "../lib/phonkPresets";
import Gta6PhonkPack from "./Gta6PhonkPack";

interface ImportStageProps {
  onFileSelected: (
    file: File,
    aspectRatio?: "9:16" | "16:9" | "1:1",
    suggestion?: string
  ) => void;
  onUrlSubmitted: (
    url: string,
    aspectRatio: "9:16" | "16:9" | "1:1",
    suggestion?: string
  ) => void;
  busyStage: string | null;
  progressText: string;
  progressPercent?: number;
  error: string;
  onDismissError?: () => void;
  activeProjectId?: string;
  activeProjectName?: string;
  activeVideoUrl?: string;
  activeVideoBlob?: Blob | null;
  activeVideoDuration?: number;
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  selectedMusicFilename?: string;
  selectedMusicVolume?: number;
  selectedMusicVibe?: MusicVibeMode;
  mixConfig?: PhonkMixConfig;
  onChangeMixConfig?: (next: PhonkMixConfig) => void;
  onMusicChange?: (
    filename: string,
    volume: number,
    vibe: MusicVibeMode
  ) => void;
  onExportSaved?: (record: ExportRecord) => void;
  onNotify?: (msg: string, kind?: "ok" | "error") => void;
}

const QUICK_CLIP_SUGGESTIONS = [
  "From 01:10 to 01:45",
  "Best car drift & action moments",
  "Funny reactions only",
  "Beat drop climax scene",
];

export default function ImportStage({
  onFileSelected,
  onUrlSubmitted,
  busyStage,
  progressText,
  progressPercent = 0,
  error,
  onDismissError,
  activeProjectId,
  activeProjectName,
  activeVideoDuration = 0,
  musicTracks,
  onMusicTracksUpdated,
  selectedMusicFilename = "",
  selectedMusicVolume = 0.75,
  selectedMusicVibe = "normal",
  mixConfig,
  onChangeMixConfig,
  onMusicChange,
  onExportSaved,
  onNotify,
}: ImportStageProps) {
  const [videoDragOver, setVideoDragOver] = useState(false);
  const [musicDragOver, setMusicDragOver] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [urlAspectRatio, setUrlAspectRatio] = useState<"9:16" | "16:9" | "1:1">("9:16");

  // Local Video + Quick Timeline state
  const [quickFile, setQuickFile] = useState<File | null>(null);
  const [quickUrl, setQuickUrl] = useState<string>("");
  const [quickName, setQuickName] = useState<string>("");
  const [quickDuration, setQuickDuration] = useState<number>(0);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(20);
  const [playhead, setPlayhead] = useState<number>(0);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  // Phonk Audio & Library state
  const [musicFilename, setMusicFilename] = useState<string>(selectedMusicFilename);
  const [musicVolume, setMusicVolume] = useState<number>(selectedMusicVolume);
  const [musicVibe, setMusicVibe] = useState<MusicVibeMode>(selectedMusicVibe);
  const [musicQuery, setMusicQuery] = useState("");
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicUploading, setMusicUploading] = useState(false);
  const [presetDownloading, setPresetDownloading] = useState<string | null>(null);
  const [musicError, setMusicError] = useState("");
  const [trendingBusy, setTrendingBusy] = useState(false);
  const [customMusicFile, setCustomMusicFile] = useState<File | null>(null);
  const [customMusicUrl, setCustomMusicUrl] = useState<string>("");
  const [auditioningId, setAuditioningId] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("shorts");
  const [exportingQuick, setExportingQuick] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [cookiesLoaded, setCookiesLoaded] = useState(false);
  const [cookiesBusy, setCookiesBusy] = useState(false);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const musicInputRef = useRef<HTMLInputElement>(null);
  const cookiesInputRef = useRef<HTMLInputElement>(null);
  const timelineVideoRef = useRef<HTMLVideoElement>(null);
  const previewMusicRef = useRef<HTMLAudioElement | null>(null);

  const effectiveVideoUrl = quickUrl;
  const effectiveBlob = quickFile;
  const effectiveName = quickName || activeProjectName || "Quick Clip";
  const effectiveDuration = quickDuration;

  useEffect(() => {
    let active = true;
    api
      .getCookiesStatus()
      .then((st) => {
        if (active) setCookiesLoaded(Boolean(st.exists));
      })
      .catch(() => {
        // Ignore initial cookie status error
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setMusicFilename(selectedMusicFilename);
  }, [selectedMusicFilename]);

  useEffect(() => {
    setMusicVibe(selectedMusicVibe);
  }, [selectedMusicVibe]);

  useEffect(() => {
    setMusicVolume(selectedMusicVolume);
    if (previewMusicRef.current) {
      previewMusicRef.current.volume = Math.max(0, Math.min(1, selectedMusicVolume));
    }
  }, [selectedMusicVolume]);

  useEffect(() => {
    if (!quickUrl && activeVideoDuration > 0) {
      setTrimStart(0);
      setTrimEnd(Number(Math.min(activeVideoDuration, 20).toFixed(2)));
      setPlayhead(0);
    }
  }, [activeVideoDuration, quickUrl]);

  useEffect(() => {
    return () => {
      if (quickUrl && quickUrl.startsWith("blob:")) URL.revokeObjectURL(quickUrl);
      if (customMusicUrl && customMusicUrl.startsWith("blob:")) {
        URL.revokeObjectURL(customMusicUrl);
      }
      if (previewMusicRef.current) {
        previewMusicRef.current.pause();
      }
    };
  }, [quickUrl, customMusicUrl]);

  const stopSongAudio = () => {
    if (previewMusicRef.current) {
      previewMusicRef.current.pause();
      previewMusicRef.current.currentTime = 0;
    }
    setAuditioningId(null);
  };

  const selectedTrack = musicTracks.find((t) => t.filename === musicFilename) || null;

  const getSelectedAudioUrl = (): string | null => {
    if (customMusicFile && customMusicUrl) return customMusicUrl;
    if (selectedTrack) return apiUrl(selectedTrack.url);
    return null;
  };

  const handleSelectTrack = (filename: string) => {
    setCustomMusicFile(null);
    setMusicFilename(filename);
    onMusicChange?.(filename, musicVolume, musicVibe);
    if (auditioningId) stopSongAudio();
  };

  const handleSelectVibe = (vibe: MusicVibeMode) => {
    setMusicVibe(vibe);
    onMusicChange?.(musicFilename, musicVolume, vibe);
    if (auditioningId && previewMusicRef.current) {
      previewMusicRef.current.playbackRate =
        vibe === "slowed_reverb" ? 0.85 : vibe === "sped_up" ? 1.15 : 1.0;
    }
  };

  const handleToggleAudition = async (track: MusicTrackItem) => {
    if (auditioningId === track.filename) {
      stopSongAudio();
      return;
    }
    handleSelectTrack(track.filename);
    try {
      if (!previewMusicRef.current) {
        previewMusicRef.current = new Audio();
      }
      const audio = previewMusicRef.current;
      audio.src = apiUrl(track.url);
      audio.loop = true;
      audio.playbackRate =
        musicVibe === "slowed_reverb" ? 0.85 : musicVibe === "sped_up" ? 1.15 : 1.0;
      audio.volume = Math.max(0.05, Math.min(1, musicVolume));
      await audio.play();
      setAuditioningId(track.filename);
    } catch {
      onNotify?.("Click once on the page to enable audio playback.", "error");
    }
  };

  const handlePreviewSelectedAudio = async () => {
    const audioUrl = getSelectedAudioUrl();
    if (!audioUrl) return;
    const activeId = customMusicFile ? "custom" : musicFilename;
    if (auditioningId && auditioningId === activeId) {
      stopSongAudio();
      return;
    }
    try {
      if (!previewMusicRef.current) {
        previewMusicRef.current = new Audio();
      }
      const audio = previewMusicRef.current;
      audio.src = audioUrl;
      audio.loop = true;
      audio.playbackRate =
        musicVibe === "slowed_reverb" ? 0.85 : musicVibe === "sped_up" ? 1.15 : 1.0;
      audio.volume = Math.max(0.05, Math.min(1, musicVolume));
      await audio.play();
      setAuditioningId(activeId || "selected");
    } catch {
      onNotify?.("Click once on the page to enable audio playback.", "error");
    }
  };

  const handleDownloadTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!musicQuery.trim() || musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    setMusicBusy(true);
    try {
      const res = await api.downloadMusic({ queryOrUrl: musicQuery.trim() });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        handleSelectTrack(downloaded[0].filename);
        onNotify?.(
          res.alreadySaved
            ? `Saved in Library (Ready): ${downloaded[0].title}`
            : `Downloaded Phonk MP3: ${downloaded[0].title}`,
          "ok"
        );
      }
      setMusicQuery("");
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not download track MP3.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify?.(clean, "error");
    } finally {
      setMusicBusy(false);
    }
  };

  const handleDownloadPresetPhonk = async (preset: BuiltInPhonkPreset) => {
    if (musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    const existing = findMatchingSavedTrack(preset.title, musicTracks);
    if (existing) {
      handleSelectTrack(existing.filename);
      onNotify?.(`Saved in Library (Ready): ${existing.title}`, "ok");
      return;
    }
    setPresetDownloading(preset.title);
    try {
      const res = await api.downloadMusic({
        queryOrUrl: preset.query,
      });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        handleSelectTrack(downloaded[0].filename);
        onNotify?.(
          res.alreadySaved
            ? `Saved in Library (Ready): ${downloaded[0].title}`
            : `Saved & selected "${downloaded[0].title}" (.mp3)`,
          "ok"
        );
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not download Phonk preset.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify?.(clean, "error");
    } finally {
      setPresetDownloading(null);
    }
  };

  const handleFetchTrending = async () => {
    if (musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    setTrendingBusy(true);
    try {
      const res = await api.downloadMusic({ fetchTrending: true });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        handleSelectTrack(downloaded[0].filename);
        onNotify?.(
          `Downloaded ${downloaded.length} trending Brazilian Phonk MP3 tracks`,
          "ok"
        );
      } else if (nextTracks[0]) {
        handleSelectTrack(nextTracks[0].filename);
        onNotify?.(res.message || "Phonk library ready.", "ok");
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not fetch trending tracks.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify?.(clean, "error");
    } finally {
      setTrendingBusy(false);
    }
  };

  const handleDeleteTrack = async (filename: string) => {
    try {
      if (auditioningId === filename) stopSongAudio();
      const res = await api.deleteMusic(filename);
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      onMusicTracksUpdated(nextTracks);
      if (musicFilename === filename) {
        const next = nextTracks[0]?.filename || "";
        setMusicFilename(next);
        onMusicChange?.(next, musicVolume, musicVibe);
      }
      onNotify?.("Removed track from public/music/", "ok");
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "Could not delete track.",
        "error"
      );
    }
  };

  const handleCustomMusicUpload = async (file: File) => {
    if (customMusicUrl && customMusicUrl.startsWith("blob:")) {
      URL.revokeObjectURL(customMusicUrl);
    }
    const url = URL.createObjectURL(file);
    setCustomMusicFile(file);
    setCustomMusicUrl(url);
    setMusicError("");
    stopSongAudio();
    setMusicUploading(true);
    try {
      const saved = await api.uploadMedia(file, "music");
      if (Array.isArray(saved.tracks)) {
        onMusicTracksUpdated(saved.tracks);
      }
      if (saved.track?.filename) {
        setCustomMusicFile(null);
        setMusicFilename(saved.track.filename);
        onMusicChange?.(saved.track.filename, musicVolume, musicVibe);
        onNotify?.(`Saved "${saved.track.title}" to public/music/`, "ok");
        return;
      }
    } catch {
      try {
        const saved = await api.uploadMusic(file);
        onMusicTracksUpdated(saved.tracks);
        if (saved.track?.filename) {
          setCustomMusicFile(null);
          setMusicFilename(saved.track.filename);
          onMusicChange?.(saved.track.filename, musicVolume, musicVibe);
          onNotify?.(`Saved "${saved.track.title}" to public/music/`, "ok");
          return;
        }
      } catch {
        // Keep local blob fallback if server upload fails
      }
    } finally {
      setMusicUploading(false);
    }
    setMusicFilename("");
    onNotify?.(`Loaded audio "${file.name}"`, "ok");
  };

  const handleQuickTimelineFile = async (file: File) => {
    if (quickUrl && quickUrl.startsWith("blob:")) URL.revokeObjectURL(quickUrl);
    const url = URL.createObjectURL(file);
    setQuickFile(file);
    setQuickUrl(url);
    setQuickName(file.name);
    setIsPlayingPreview(false);
    try {
      const meta = await probeVideoMeta(file);
      const dur = Math.max(1, meta.duration || 15);
      setQuickDuration(dur);
      setTrimStart(0);
      setTrimEnd(Number(Math.min(dur, 20).toFixed(2)));
      setPlayhead(0);
    } catch {
      setQuickDuration(30);
      setTrimStart(0);
      setTrimEnd(15);
      setPlayhead(0);
    }
  };

  const toggleTimelinePreview = async () => {
    const v = timelineVideoRef.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < trimStart || v.currentTime >= trimEnd - 0.08) {
        v.currentTime = trimStart;
        setPlayhead(trimStart);
      }
      try {
        await v.play();
      } catch {
        if (!v.muted) {
          v.muted = true;
          await v.play().catch(() => {});
        }
      }
      setIsPlayingPreview(true);
      const songUrl = getSelectedAudioUrl();
      if (songUrl) {
        if (!previewMusicRef.current) previewMusicRef.current = new Audio();
        previewMusicRef.current.src = songUrl;
        previewMusicRef.current.loop = true;
        previewMusicRef.current.playbackRate =
          musicVibe === "slowed_reverb" ? 0.85 : musicVibe === "sped_up" ? 1.15 : 1.0;
        previewMusicRef.current.volume = Math.max(0.05, Math.min(1, musicVolume));
        previewMusicRef.current.play().catch(() => {});
        setAuditioningId(customMusicFile ? "custom" : musicFilename);
      }
    } else {
      v.pause();
      setIsPlayingPreview(false);
      stopSongAudio();
    }
  };

  const handleTimelineTimeUpdate = () => {
    const v = timelineVideoRef.current;
    if (!v) return;
    if (v.currentTime >= trimEnd) {
      v.pause();
      v.currentTime = trimStart;
      setPlayhead(trimStart);
      setIsPlayingPreview(false);
      stopSongAudio();
      return;
    }
    setPlayhead(v.currentTime);
  };

  const handleQuickExportHere = async () => {
    if (!effectiveBlob) {
      onNotify?.("Load a video onto the timeline first.", "error");
      return;
    }
    const safeStart = Math.max(0, trimStart);
    const safeEnd = Math.max(safeStart + 0.5, Math.min(effectiveDuration || trimEnd, trimEnd));
    setExportingQuick(true);
    setExportProgress("Preparing timeline & MP3 mix…");
    try {
      const baseTitle = effectiveName
        .replace(/\.[^.]+$/, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

      let rendered: {
        blob: Blob;
        mimeType: string;
        seconds: number;
        exportFileUrl?: string;
        exportFilename?: string;
      };

      const canTryServerFfmpeg = effectiveBlob.size <= 500 * 1024 * 1024;
      if (canTryServerFfmpeg) {
        try {
          setExportProgress("Uploading clip to studio FFmpeg engine…");
          const cached = await api.cacheMedia(effectiveBlob, effectiveName);
          let musicMediaId: string | undefined;
          if (customMusicFile) {
            const cachedMusic = await api.cacheMedia(customMusicFile, customMusicFile.name);
            musicMediaId = cachedMusic.mediaId;
          }
          setExportProgress("Rendering trimmed clip + Phonk MP3…");
          rendered = await api.renderFfmpeg({
            mediaId: cached.mediaId,
            segments: [{ start: safeStart, end: safeEnd, speed: 1, volume: 1 }],
            words: [],
            format: exportFormat,
            verticalMode: "blur",
            burnSubtitles: false,
            captionStyle: "violet",
            captionPosition: "bottom",
            fade: true,
            normalizeAudio: true,
            musicMediaId,
            musicFilename: !customMusicFile && selectedTrack ? selectedTrack.filename : undefined,
            musicVolume,
            musicDucking: true,
            musicVibe,
            transition: "fade",
            transitionDuration: 0.4,
            audioCrossfade: false,
            panOffset: 0,
            watermark: "",
            saveToLibrary: true,
            clipTitle: `${baseTitle || "clip"} (${formatTimePrecise(safeStart)}-${formatTimePrecise(safeEnd)})`,
            projectId: activeProjectId || `quick_${Date.now()}`,
            projectName: effectiveName,
          });
        } catch {
          setExportProgress("Rendering trimmed clip locally…");
          let trackBlob: Blob | null = customMusicFile;
          if (!trackBlob && selectedTrack) {
            trackBlob = await fetch(apiUrl(selectedTrack.url))
              .then((r) => (r.ok ? r.blob() : null))
              .catch(() => null);
          }
          rendered = await renderClipVideo({
            videoBlob: effectiveBlob,
            segments: [{ start: safeStart, end: safeEnd, speed: 1, volume: 1 }],
            words: [],
            format: exportFormat,
            verticalMode: "blur",
            burnSubtitles: false,
            captionStyle: "violet",
            captionPosition: "bottom",
            fade: true,
            normalizeAudio: true,
            transition: "fade",
            transitionDuration: 0.4,
            musicBlob: trackBlob,
            musicVolume,
            musicDucking: true,
            musicVibeMode: musicVibe,
            onProgress: (p) => setExportProgress(`Rendering clip… ${p}%`),
          });
        }
      } else {
        let trackBlob: Blob | null = customMusicFile;
        if (!trackBlob && selectedTrack) {
          trackBlob = await fetch(apiUrl(selectedTrack.url))
            .then((r) => (r.ok ? r.blob() : null))
            .catch(() => null);
        }
        rendered = await renderClipVideo({
          videoBlob: effectiveBlob,
          segments: [{ start: safeStart, end: safeEnd, speed: 1, volume: 1 }],
          words: [],
          format: exportFormat,
          verticalMode: "blur",
          burnSubtitles: false,
          captionStyle: "violet",
          captionPosition: "bottom",
          fade: true,
          normalizeAudio: true,
          transition: "fade",
          transitionDuration: 0.4,
          musicBlob: trackBlob,
          musicVolume,
          musicDucking: true,
          musicVibeMode: musicVibe,
          onProgress: (p) => setExportProgress(`Rendering clip… ${p}%`),
        });
      }

      const ext = rendered.mimeType.includes("mp4") ? "mp4" : "webm";
      const filename =
        rendered.exportFilename ||
        `clip_${baseTitle || "segment"}_${safeStart.toFixed(1)}-${safeEnd.toFixed(1)}.${ext}`;
      if (rendered.exportFileUrl || rendered.exportFilename) {
        await handleDownloadClip(rendered.exportFilename || rendered.exportFileUrl || filename, filename);
      } else {
        const dlUrl = URL.createObjectURL(rendered.blob);
        const a = document.createElement("a");
        a.href = dlUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      }

      if (onExportSaved) {
        if (rendered.exportFileUrl) {
          onExportSaved({
            id: `exp_${Date.now()}`,
            projectId: activeProjectId || `quick_${Date.now()}`,
            projectName: effectiveName,
            title: `${baseTitle} (${formatTimePrecise(safeStart)}–${formatTimePrecise(safeEnd)})`,
            format: exportFormat,
            seconds: rendered.seconds || Number((safeEnd - safeStart).toFixed(2)),
            sizeBytes: rendered.blob.size,
            mimeType: rendered.mimeType,
            createdAt: Date.now(),
            start: safeStart,
            end: safeEnd,
            filename: rendered.exportFilename,
            fileUrl: rendered.exportFileUrl,
          });
        } else {
          const savedRecord = await api.saveExportToLibrary(rendered.blob, {
            id: `exp_${Date.now()}`,
            projectId: activeProjectId || `quick_${Date.now()}`,
            projectName: effectiveName,
            title: `${baseTitle} (${formatTimePrecise(safeStart)}–${formatTimePrecise(safeEnd)})`,
            format: exportFormat,
            seconds: rendered.seconds || Number((safeEnd - safeStart).toFixed(2)),
            mimeType: rendered.mimeType,
            createdAt: Date.now(),
            start: safeStart,
            end: safeEnd,
            filename,
          });
          onExportSaved(savedRecord);
        }
      }
      onNotify?.(`Exported trimmed clip (${exportFormat})`, "ok");
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "Could not export trimmed clip.",
        "error"
      );
    } finally {
      setExportingQuick(false);
      setExportProgress("");
    }
  };

  const handleVideoDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setVideoDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleQuickTimelineFile(file);
    }
  };

  const handleMusicDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setMusicDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleCustomMusicUpload(file);
    }
  };

  const handleGenerateFromSelectedVideo = () => {
    if (busyStage) return;
    if (quickFile) {
      onFileSelected(quickFile, urlAspectRatio, suggestion.trim() || undefined);
      return;
    }
    videoInputRef.current?.click();
  };

  const handleLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim() || busyStage) return;
    onUrlSubmitted(linkUrl.trim(), urlAspectRatio, suggestion.trim() || undefined);
  };

  const maxSpan = Math.max(1, effectiveDuration || 30);
  const startPct = Math.max(0, Math.min(100, (trimStart / maxSpan) * 100));
  const endPct = Math.max(startPct + 2, Math.min(100, (trimEnd / maxSpan) * 100));
  const playPct = Math.max(0, Math.min(100, (playhead / maxSpan) * 100));
  const isAuditioningSelected = Boolean(
    auditioningId &&
      ((customMusicFile && auditioningId === "custom") ||
        (!customMusicFile && musicFilename && auditioningId === musicFilename))
  );
  const clampedPct = Math.max(0, Math.min(100, Math.round(progressPercent || 0)));

  return (
    <div className="mx-auto max-w-6xl px-6 py-8 sm:py-10 space-y-6">
      {/* Studio Heading */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-violet-400">
          AI Clipping, Phonk Mixing & Reel Studio
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl [text-wrap:balance]">
          Upload your video & Brazilian Phonk to cut viral shorts
        </h1>
        <p className="text-sm leading-relaxed text-slate-300/90 max-w-2xl">
          Paste any YouTube link or drop a local .MP4 / .MOV video alongside a Brazilian Phonk .MP3 track. ClipForge AI detects 3–5 highlights, crops cleanly to 9:16 with blurred fill, and mixes your audio with FFmpeg.
        </p>
      </div>

      {/* Prominent Always-Visible YouTube Video Link Paste Bar */}
      <section className="rounded-xl border-2 border-violet-600/80 bg-[#110E1C] p-5 space-y-3 shadow-lg shadow-violet-950/30">
        <input
          ref={cookiesInputRef}
          type="file"
          accept=".txt,text/plain"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setCookiesBusy(true);
            try {
              const res = await api.uploadCookiesFile(file);
              setCookiesLoaded(Boolean(res.exists));
              onNotify?.("Session cookies loaded for your browser session", "ok");
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Could not load cookies.txt.";
              onNotify?.(msg, "error");
            } finally {
              setCookiesBusy(false);
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="clip-link-input"
              className="inline-flex items-center gap-2 text-sm font-bold text-white"
            >
              <Link2 className="h-4 w-4 text-violet-400 shrink-0" />
              <span>Paste YouTube Video Link</span>
            </label>
            {cookiesLoaded && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span>Cookies Active (Session)</span>
                <button
                  type="button"
                  title="Clear session cookies"
                  aria-label="Clear session cookies"
                  disabled={cookiesBusy}
                  onClick={async () => {
                    setCookiesBusy(true);
                    try {
                      await api.deleteCookies();
                      setCookiesLoaded(false);
                      onNotify?.("Cleared session cookies", "ok");
                    } catch {
                      // Ignore error
                    } finally {
                      setCookiesBusy(false);
                    }
                  }}
                  className="ml-0.5 rounded hover:text-white disabled:opacity-50"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 hidden sm:inline">
              Auto-cuts 9:16 highlights with Gemini & FFmpeg
            </span>
            <button
              type="button"
              disabled={cookiesBusy || Boolean(busyStage)}
              onClick={() => cookiesInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-violet-700/70 bg-[#191429] px-2.5 py-1 text-xs font-medium text-violet-200 transition-colors hover:border-violet-500 hover:text-white disabled:opacity-50 whitespace-nowrap"
            >
              {cookiesBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
              ) : (
                <Upload className="h-3.5 w-3.5 text-violet-400" />
              )}
              <span>
                {cookiesLoaded
                  ? "Replace Cookies (cookies.txt)"
                  : "Add YouTube Cookies (cookies.txt)"}
              </span>
            </button>
          </div>
        </div>

        <form onSubmit={handleLinkSubmit} className="flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-violet-400" />
            <input
              id="clip-link-input"
              type="text"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              disabled={Boolean(busyStage)}
              placeholder="Paste YouTube video link here..."
              className="w-full rounded-lg border border-violet-700/80 bg-[#09070F] py-3 pl-10 pr-4 text-sm sm:text-base text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={!linkUrl.trim() || Boolean(busyStage)}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-6 py-3 text-sm sm:text-base font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busyStage === "url" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {busyStage === "url" ? "Fetching…" : "Generate Clips"}
          </button>
        </form>

        {busyStage === "url" && (
          <div className="space-y-2 rounded-lg border border-violet-700/60 bg-violet-950/35 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-3 text-xs font-medium text-violet-100">
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400 shrink-0" />
                <span>{progressText || "Downloading video with yt-dlp..."}</span>
              </span>
              <span className="font-mono tabular-nums text-violet-300">
                {clampedPct}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-[#09070F] border border-violet-900/70">
              <div
                className="h-full bg-violet-500 transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(4, clampedPct)}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-lg border border-amber-500/45 bg-amber-950/40 px-3.5 py-3 text-amber-100"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>YouTube Download Notice</span>
              </div>
              <p className="text-xs leading-relaxed text-amber-100/95">
                {formatFriendlyYoutubeError(error)}
              </p>
            </div>
            {onDismissError && (
              <button
                type="button"
                aria-label="Dismiss error banner"
                onClick={onDismissError}
                className="rounded-md p-1 text-amber-300 hover:bg-amber-900/50 hover:text-white shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </section>

      {/* Side-by-Side Primary Upload Cards */}
      <div className="grid gap-5 md:grid-cols-2 items-stretch">
        {/* Card 1: Local Video Upload */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setVideoDragOver(true);
          }}
          onDragLeave={() => setVideoDragOver(false)}
          onDrop={handleVideoDrop}
          className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
            videoDragOver
              ? "border-violet-400 bg-violet-600/15"
              : quickFile
              ? "border-violet-500/70 bg-[#110E1C]"
              : "border-violet-800/70 bg-[#110E1C]"
          }`}
        >
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/*"
            className="sr-only"
            disabled={Boolean(busyStage)}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleQuickTimelineFile(file);
              e.target.value = "";
            }}
          />

          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-violet-700/70 bg-violet-600/20 text-violet-300">
                  <Film className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-bold text-white">
                    Upload Video (.MP4 / .MOV)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Drag & drop or browse local gameplay, streams & vlogs
                  </p>
                </div>
              </div>
              {quickFile && (
                <button
                  type="button"
                  disabled={Boolean(busyStage)}
                  onClick={() => videoInputRef.current?.click()}
                  className="rounded-md border border-violet-700/70 bg-[#181428] px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:border-violet-500 hover:text-white whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Change Video
                </button>
              )}
            </div>

            {quickFile && quickUrl ? (
              <div className="space-y-3">
                <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-violet-900/70 bg-black">
                  <video
                    src={quickUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2 text-xs">
                  <span className="truncate font-medium text-white max-w-[230px]" title={quickFile.name}>
                    {quickFile.name}
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-violet-300">
                    <span>{formatTimePrecise(quickDuration)}</span>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-400">{formatBytes(quickFile.size)}</span>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyStage)}
                onClick={() => videoInputRef.current?.click()}
                className="flex min-h-[190px] w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-violet-800/80 bg-[#09070F] p-6 text-center transition-colors hover:border-violet-500 hover:bg-[#141022] disabled:opacity-50"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-violet-800/70 bg-[#181428] text-violet-400">
                  <Upload className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <p className="font-display text-sm font-semibold text-white">
                    Drop MP4, MOV, or WebM here
                  </p>
                  <p className="text-xs text-slate-400">
                    Click to select from your device — auto-cuts 3–5 highlights in 9:16
                  </p>
                </div>
              </button>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 border-t border-violet-950/70 pt-3 text-[11px] text-slate-400">
            <span>Probed via FFprobe · 9:16 blurred fill</span>
            <span className="font-mono text-emerald-300">
              {quickFile ? "Video Ready" : "Step 1 Required"}
            </span>
          </div>
        </section>

        {/* Card 2: Brazilian Phonk Audio Upload & Selector */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setMusicDragOver(true);
          }}
          onDragLeave={() => setMusicDragOver(false)}
          onDrop={handleMusicDrop}
          className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
            musicDragOver
              ? "border-violet-400 bg-violet-600/15"
              : "border-violet-800/70 bg-[#110E1C]"
          }`}
        >
          <input
            ref={musicInputRef}
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/*"
            className="sr-only"
            disabled={Boolean(busyStage) || musicUploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleCustomMusicUpload(f);
              e.target.value = "";
            }}
          />

          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-violet-700/70 bg-violet-600/20 text-violet-300">
                  <Music className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-bold text-white">
                    Upload Brazilian Phonk (.MP3 / .WAV)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Optional — saved to library & mixed into every generated clip
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={musicUploading || Boolean(busyStage)}
                onClick={() => musicInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-violet-700/70 bg-[#181428] px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:border-violet-500 hover:text-white whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {musicUploading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Upload className="h-3 w-3 text-violet-400" />
                )}
                {musicUploading ? "Saving…" : "Browse MP3/WAV"}
              </button>
            </div>

            {/* Phonk Track Selector + Audio Preview Player */}
            <div className="space-y-2 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <label htmlFor="phonk-track-select" className="font-medium text-slate-200">
                  Active Phonk Track ({musicTracks.length} in public/music/)
                </label>
                {customMusicFile && (
                  <span className="font-mono text-emerald-300 truncate max-w-[160px]">
                    Loaded: {customMusicFile.name}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <select
                  id="phonk-track-select"
                  value={customMusicFile ? "__custom__" : musicFilename}
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") {
                      handleSelectTrack(e.target.value);
                    }
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-violet-800/80 bg-[#110E1C] px-3 py-2 text-xs font-medium text-white focus:border-violet-500 focus:outline-none"
                >
                  <option value="">No Background Music (Original Video Audio Only)</option>
                  {customMusicFile && (
                    <option value="__custom__">Uploaded · {customMusicFile.name}</option>
                  )}
                  {musicTracks.map((track) => (
                    <option key={track.filename} value={track.filename}>
                      {track.title} ({formatBytes(track.sizeBytes)})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!getSelectedAudioUrl()}
                  onClick={handlePreviewSelectedAudio}
                  aria-label={isAuditioningSelected ? "Stop Phonk preview" : "Play Phonk preview"}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    isAuditioningSelected
                      ? "border-violet-400 bg-violet-600 text-white"
                      : "border-violet-700/70 bg-[#181428] text-violet-200 hover:border-violet-500 hover:text-white"
                  }`}
                >
                  {isAuditioningSelected ? (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {isAuditioningSelected ? "Stop" : "Preview"}
                </button>
              </div>
            </div>

            {/* Volume Balance & Vibe Controls */}
            <div className="space-y-2.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-300 font-medium">
                      <Volume2 className="h-3.5 w-3.5 text-violet-400" />
                      Phonk Volume
                    </span>
                    <span className="font-mono text-violet-300">
                      {Math.round(musicVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={musicVolume}
                    onChange={(e) => {
                      const nextVol = Number(e.target.value);
                      setMusicVolume(nextVol);
                      onMusicChange?.(musicFilename, nextVol, musicVibe);
                      if (previewMusicRef.current) previewMusicRef.current.volume = nextVol;
                    }}
                    aria-label="Phonk Volume"
                    className="w-full accent-violet-500"
                  />
                </div>

                {mixConfig && onChangeMixConfig && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="inline-flex items-center gap-1 text-slate-300 font-medium">
                        {mixConfig.muteOriginal ? (
                          <VolumeX className="h-3.5 w-3.5 text-red-400" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        Original Audio
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-300">
                          {mixConfig.muteOriginal
                            ? "0%"
                            : `${Math.round(mixConfig.originalVolume * 100)}%`}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeMixConfig({
                              ...mixConfig,
                              muteOriginal: !mixConfig.muteOriginal,
                            })
                          }
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            mixConfig.muteOriginal
                              ? "border-red-500/60 bg-red-950/60 text-red-200"
                              : "border-violet-800/70 bg-[#141022] text-slate-300 hover:text-white"
                          }`}
                        >
                          {mixConfig.muteOriginal ? "Muted" : "Mute"}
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
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-violet-950/70">
                <div className="flex flex-wrap items-center gap-1">
                  {MUSIC_VIBE_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => handleSelectVibe(mode.id)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        musicVibe === mode.id
                          ? "border-violet-500 bg-violet-600/25 text-white"
                          : "border-violet-950/80 bg-[#110E1C] text-slate-400 hover:text-white"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {mixConfig && onChangeMixConfig && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={mixConfig.loopSyncFade}
                      onChange={(e) =>
                        onChangeMixConfig({
                          ...mixConfig,
                          loopSyncFade: e.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5 accent-violet-500"
                    />
                    <span>Loop + 0.5s fade</span>
                  </label>
                )}
              </div>
            </div>

            {/* Phonk YouTube Link / Song Search Input inside Brazilian Phonk Card */}
            <form onSubmit={handleDownloadTrack} className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Link2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-violet-400" />
                <input
                  id="phonk-link-input"
                  type="text"
                  value={musicQuery}
                  onChange={(e) => setMusicQuery(e.target.value)}
                  disabled={musicBusy || trendingBusy || Boolean(presetDownloading)}
                  placeholder="Paste Phonk YouTube link or search song..."
                  className="w-full rounded-lg border border-violet-800/80 bg-[#09070F] py-2 pl-8 pr-3 text-xs text-white placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={!musicQuery.trim() || musicBusy || trendingBusy || Boolean(presetDownloading)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-2 text-xs font-semibold text-violet-100 hover:border-violet-500 hover:bg-violet-700/35 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {musicBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-violet-400" />
                )}
                {musicBusy ? "Fetching MP3…" : "Fetch Phonk"}
              </button>
            </form>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 border-t border-violet-950/70 pt-3 text-[11px] text-slate-400">
            <span>Drop any .MP3 / .WAV here or pick saved Phonk below</span>
            <span className="font-mono text-violet-300">
              {selectedTrack ? "Track Selected" : customMusicFile ? "Custom Audio" : "Optional"}
            </span>
          </div>
        </section>
      </div>

      {/* Primary Controls, Clip Suggestion Box & Generate Clips CTA */}
      <section className="rounded-xl border border-violet-800/70 bg-[#110E1C] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-bold text-white">
              Clip Settings & AI Suggestion Box
            </h2>
            <p className="text-xs text-slate-400">
              Defaults to 9:16 vertical shorts with blurred fill · Picks 3–5 highlights automatically
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {(["9:16", "16:9", "1:1"] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                disabled={Boolean(busyStage)}
                onClick={() => setUrlAspectRatio(ratio)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  urlAspectRatio === ratio
                    ? "border-violet-500 bg-violet-600/25 text-white"
                    : "border-violet-900/70 bg-[#09070F] text-slate-400 hover:text-white"
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>

        {/* Clip Suggestion Box */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="clip-suggestion-input"
              className="text-xs font-medium text-slate-200"
            >
              Clip Suggestion Box
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">
                Exact timestamps or scene instructions
              </span>
              {suggestion.trim() && (
                <button
                  type="button"
                  disabled={Boolean(busyStage)}
                  onClick={() => setSuggestion("")}
                  className="text-[11px] font-medium text-violet-400 hover:text-violet-300"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <textarea
            id="clip-suggestion-input"
            rows={2}
            value={suggestion}
            onChange={(e) => setSuggestion(e.target.value)}
            disabled={Boolean(busyStage)}
            placeholder="Tell ClipForgeAI which part to clip (e.g., 'Make a clip from 02:15 to 02:50' or 'Take the car chase scene and climax')"
            className="w-full resize-y rounded-lg border border-violet-800/80 bg-[#09070F] px-3 py-2 text-xs leading-relaxed text-white placeholder:text-slate-400 focus:border-violet-500 focus:outline-none disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_CLIP_SUGGESTIONS.map((example) => {
                const isActive = suggestion.trim() === example;
                return (
                  <button
                    key={example}
                    type="button"
                    disabled={Boolean(busyStage)}
                    onClick={() => setSuggestion(example)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      isActive
                        ? "border-violet-500 bg-violet-600/25 text-white"
                        : "border-violet-900/70 bg-[#09070F] text-slate-300 hover:border-violet-600 hover:text-white"
                    }`}
                  >
                    {example}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={Boolean(busyStage)}
              onClick={handleGenerateFromSelectedVideo}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {busyStage ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {busyStage
                ? "Generating Clips…"
                : quickFile
                ? "Generate Clips"
                : "Upload Video & Generate Clips"}
            </button>
          </div>
        </div>

        {/* Monotonic Progress Bar */}
        {busyStage && busyStage !== "url" && (
          <div className="space-y-2 rounded-lg border border-violet-700/60 bg-violet-950/35 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3 text-xs font-medium text-violet-100">
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-violet-400 shrink-0" />
                <span>{progressText || "Detecting highlights & rendering 9:16 clips…"}</span>
              </span>
              <span className="font-mono tabular-nums text-violet-300">
                {clampedPct}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-[#09070F] border border-violet-900/70">
              <div
                className="h-full bg-violet-500 transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(4, clampedPct)}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Quick Timeline & Saved Brazilian Phonk Library */}
      <section className="rounded-xl border border-violet-800/60 bg-[#110E1C] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scissors className="h-4 w-4 text-violet-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Quick Timeline & Brazilian Phonk Library
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-1.5 text-xs font-medium text-violet-200 hover:border-violet-500 hover:text-white whitespace-nowrap shrink-0">
              <Upload className="h-3.5 w-3.5 text-violet-400" />
              {effectiveVideoUrl ? "Swap Timeline Video" : "Load Video to Timeline"}
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleQuickTimelineFile(f);
                  e.target.value = "";
                }}
              />
            </label>
            {quickFile && (
              <button
                type="button"
                disabled={Boolean(busyStage)}
                onClick={() =>
                  onFileSelected(quickFile, urlAspectRatio, suggestion.trim() || undefined)
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-600/70 bg-violet-600/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-600/30 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                Auto-Clip Highlights
              </button>
            )}
          </div>
        </div>

        {effectiveVideoUrl ? (
          <div className="space-y-3 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
            <div className="grid gap-3 sm:grid-cols-12 items-center">
              <div className="sm:col-span-5 relative aspect-video overflow-hidden rounded-lg border border-violet-900/70 bg-black">
                <video
                  ref={timelineVideoRef}
                  src={effectiveVideoUrl}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0 && quickDuration === 0) {
                      setQuickDuration(d);
                      setTrimEnd(Number(Math.min(d, 20).toFixed(2)));
                    }
                  }}
                  onTimeUpdate={handleTimelineTimeUpdate}
                  onPlay={() => setIsPlayingPreview(true)}
                  onPause={() => {
                    setIsPlayingPreview(false);
                    stopSongAudio();
                  }}
                  onClick={toggleTimelinePreview}
                  className="h-full w-full cursor-pointer object-contain"
                />
                <button
                  type="button"
                  aria-label={isPlayingPreview ? "Pause timeline preview" : "Play timeline preview"}
                  onClick={toggleTimelinePreview}
                  className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white shadow hover:bg-violet-500"
                >
                  {isPlayingPreview ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
              </div>

              <div className="sm:col-span-7 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
                  <span className="truncate max-w-[180px] font-sans text-xs font-medium text-white">
                    {effectiveName}
                  </span>
                  <span className="text-violet-300">
                    {formatTimePrecise(trimStart)} – {formatTimePrecise(trimEnd)} (
                    {Math.max(0.5, trimEnd - trimStart).toFixed(1)}s)
                  </span>
                </div>

                <div className="relative h-7 w-full overflow-hidden rounded-md border border-violet-900/70 bg-[#141022]">
                  <div
                    className="absolute inset-y-0 bg-violet-600/35 border-x-2 border-violet-400"
                    style={{
                      left: `${startPct}%`,
                      width: `${Math.max(2, endPct - startPct)}%`,
                    }}
                  />
                  <div
                    className="absolute inset-y-0 w-0.5 bg-white shadow"
                    style={{ left: `${playPct}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={maxSpan}
                    step={0.1}
                    value={Math.min(maxSpan, playhead)}
                    onChange={(e) => {
                      const t = Math.max(trimStart, Math.min(trimEnd, Number(e.target.value)));
                      setPlayhead(t);
                      if (timelineVideoRef.current) timelineVideoRef.current.currentTime = t;
                    }}
                    aria-label="Timeline playhead"
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1 text-[11px] text-slate-400">
                    <span className="flex justify-between tabular-nums">
                      <span>Start</span>
                      <span className="font-mono text-white">{formatTimePrecise(trimStart)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, trimEnd - 0.5)}
                      step={0.1}
                      value={trimStart}
                      onChange={(e) => {
                        const s = Number(e.target.value);
                        setTrimStart(s);
                        setPlayhead(s);
                        if (timelineVideoRef.current) timelineVideoRef.current.currentTime = s;
                      }}
                      className="w-full accent-violet-500"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-slate-400">
                    <span className="flex justify-between tabular-nums">
                      <span>End</span>
                      <span className="font-mono text-white">{formatTimePrecise(trimEnd)}</span>
                    </span>
                    <input
                      type="range"
                      min={Math.min(maxSpan, trimStart + 0.5)}
                      max={maxSpan}
                      step={0.1}
                      value={trimEnd}
                      onChange={(e) => setTrimEnd(Number(e.target.value))}
                      className="w-full accent-violet-500"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>0:00.0</span>
              <span>Upload a video above to scrub Start / End or export a single trimmed 9:16 clip</span>
              <span>0:30.0</span>
            </div>
            <div className="relative h-6 w-full overflow-hidden rounded-md border border-violet-900/60 bg-[#141022]">
              <div className="absolute inset-y-0 left-[12%] w-[46%] border-x-2 border-violet-500/70 bg-violet-600/20" />
            </div>
          </div>
        )}

        {/* Saved Phonk Tracks Grid + Fetch Top 3 + Presets */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <Music className="h-3.5 w-3.5 text-violet-400" />
              <span>Saved Brazilian Funk & Phonk Tracks ({musicTracks.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={trendingBusy || musicBusy || Boolean(presetDownloading)}
                onClick={handleFetchTrending}
                className="inline-flex items-center gap-1.5 rounded-md border border-violet-600/70 bg-violet-600/20 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-600/35 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {trendingBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Flame className="h-3 w-3 text-violet-300" />
                )}
                {trendingBusy ? "Downloading 3 Tracks…" : "Fetch Top 3"}
              </button>
              {mixConfig && onChangeMixConfig && (
                <label className="flex cursor-pointer items-center gap-1.5 rounded border border-violet-950/70 bg-[#09070F] px-2.5 py-1 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={mixConfig.autoApplyOnGenerate}
                    onChange={(e) =>
                      onChangeMixConfig({
                        ...mixConfig,
                        autoApplyOnGenerate: e.target.checked,
                      })
                    }
                    className="h-3 w-3 accent-violet-500"
                  />
                  <span>Auto-mix on Generate Clips</span>
                </label>
              )}
            </div>
          </div>

          <div className="grid max-h-48 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            <button
              type="button"
              onClick={() => handleSelectTrack("")}
              className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-left transition-colors ${
                !customMusicFile && !musicFilename
                  ? "border-violet-500 bg-violet-600/20 text-white"
                  : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
              }`}
            >
              <div>
                <div className="text-[11px] font-semibold">No Background Music</div>
                <div className="text-[10px] font-mono text-slate-400">Original Video Audio Only</div>
              </div>
            </button>

            {musicTracks.map((track) => {
              const selected = !customMusicFile && musicFilename === track.filename;
              const playingSong = auditioningId === track.filename;
              return (
                <div
                  key={track.filename}
                  className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-colors ${
                    selected
                      ? "border-violet-500 bg-violet-600/20 text-white"
                      : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectTrack(track.filename)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[11px] font-semibold capitalize">
                      {track.title}
                    </div>
                    <div className="truncate text-[10px] font-mono text-emerald-300">
                      Saved in Library (Ready)
                    </div>
                    <div className="truncate text-[10px] font-mono tabular-nums text-slate-400">
                      MP3 · {formatBytes(track.sizeBytes)}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={playingSong ? `Stop ${track.title}` : `Preview ${track.title}`}
                    onClick={() => handleToggleAudition(track)}
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs ${
                      playingSong
                        ? "border-violet-400 bg-violet-500 text-white"
                        : "border-violet-800/70 bg-[#141022] text-violet-300 hover:text-white"
                    }`}
                  >
                    {playingSong ? (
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
              );
            })}
          </div>

          {musicTracks.length === 0 && (
            <p className="text-[11px] text-slate-400">
              No MP3 tracks in <span className="font-mono text-violet-300">public/music/</span> yet. Upload an MP3/WAV in Card 2 above or choose a preset below.
            </p>
          )}

          {/* 12 Built-In Phonk Presets */}
          <div className="space-y-2 border-t border-violet-950/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400">
                12 Built-In Phonk / Funk Presets (persisted on disk in public/music/):
              </p>
              <select
                aria-label="Choose Phonk / Funk Preset"
                value=""
                disabled={Boolean(presetDownloading) || musicBusy || trendingBusy}
                onChange={(e) => {
                  const chosen = BUILT_IN_PHONK_PRESETS.find((p) => p.id === e.target.value);
                  if (chosen) void handleDownloadPresetPhonk(chosen);
                }}
                className="rounded-md border border-violet-800/70 bg-[#09070F] px-2.5 py-1 text-[11px] text-violet-100 focus:border-violet-500 focus:outline-none disabled:opacity-50"
              >
                <option value="" disabled>
                  Preset Dropdown (12 Phonk Tracks)…
                </option>
                {BUILT_IN_PHONK_PRESETS.map((preset) => {
                  const saved = Boolean(findMatchingSavedTrack(preset.title, musicTracks));
                  return (
                    <option key={preset.id} value={preset.id}>
                      {saved ? "Ready · " : "Download · "}
                      {preset.title}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {BUILT_IN_PHONK_PRESETS.map((preset) => {
                const isDownloadingThis = presetDownloading === preset.title;
                const presetSaved = Boolean(findMatchingSavedTrack(preset.title, musicTracks));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={Boolean(presetDownloading) || musicBusy || trendingBusy}
                    onClick={() => handleDownloadPresetPhonk(preset)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                      presetSaved
                        ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200 hover:border-emerald-400"
                        : "border-violet-700/70 bg-[#181428] text-violet-100 hover:border-violet-500 hover:bg-violet-700/35"
                    }`}
                  >
                    {isDownloadingThis ? (
                      <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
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

          <Gta6PhonkPack
            musicTracks={musicTracks}
            onMusicTracksUpdated={onMusicTracksUpdated}
            selectedFilename={!customMusicFile ? musicFilename : ""}
            auditioningFilename={auditioningId}
            onToggleAudition={handleToggleAudition}
            onUseInTimeline={(track) => {
              handleSelectTrack(track.filename);
              if (mixConfig && onChangeMixConfig) {
                onChangeMixConfig({ ...mixConfig, musicFilename: track.filename });
              }
              onNotify?.(`Selected "${track.title}" for Timeline & Phonk Mixer`, "ok");
            }}
            onNotify={onNotify}
            externalBusy={musicBusy || trendingBusy || Boolean(presetDownloading)}
            defaultExpanded={false}
          />

          <form onSubmit={handleDownloadTrack} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={musicQuery}
              onChange={(e) => setMusicQuery(e.target.value)}
              disabled={musicBusy || trendingBusy || Boolean(presetDownloading)}
              placeholder="Search Phonk song name or paste local-compatible YouTube audio URL…"
              className="flex-1 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!musicQuery.trim() || musicBusy || trendingBusy || Boolean(presetDownloading)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1D1730] border border-violet-700/70 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-700/40 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {musicBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {musicBusy ? "Fetching MP3…" : "Download MP3"}
            </button>
          </form>

          {musicError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-lg border border-amber-500/45 bg-amber-950/40 px-3 py-2.5 text-xs text-amber-100"
            >
              <p className="min-w-0 flex-1 leading-relaxed text-amber-100/95">
                {formatFriendlyYoutubeError(musicError)}
              </p>
              <button
                type="button"
                aria-label="Dismiss Phonk error banner"
                onClick={() => setMusicError("")}
                className="rounded p-1 text-amber-300 hover:bg-amber-900/50 hover:text-white shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Single Quick Timeline Export Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-violet-950/70 pt-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "shorts", label: "9:16 Vertical" },
                { id: "1080p", label: "16:9 Original" },
                { id: "square", label: "1:1 Square" },
              ] as Array<{ id: ExportFormat; label: string }>
            ).map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setExportFormat(fmt.id)}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                  exportFormat === fmt.id
                    ? "border-violet-500 bg-violet-600/20 text-white"
                    : "border-violet-900/70 bg-[#09070F] text-slate-400 hover:text-white"
                }`}
              >
                {fmt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!effectiveBlob || exportingQuick || Boolean(busyStage)}
            onClick={handleQuickExportHere}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            {exportingQuick ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {exportingQuick
              ? exportProgress || "Exporting…"
              : `Export Single Trim${musicFilename || customMusicFile ? " + Phonk" : ""}`}
          </button>
        </div>
      </section>

      <div className="mt-10 grid gap-6 border-t border-violet-950/70 pt-8 sm:grid-cols-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Layers className="h-4 w-4 text-violet-400" />
            <span>Auto-Trimmed 9:16 Highlights</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-400">
            Upload a video to automatically detect 3–5 high-energy 15–25s clips cropped cleanly to 9:16 with blurred background fill.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Music className="h-4 w-4 text-violet-400" />
            <span>Real Brazilian Funk & Phonk MP3s</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-400">
            Upload your own Phonk tracks into public/music/ and blend them cleanly via FFmpeg with Normal, Slowed + Reverb, or Sped Up pacing.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Type className="h-4 w-4 text-violet-400" />
            <span>GTA 6 Presets & Disk Library</span>
          </div>
          <p className="text-sm leading-relaxed text-slate-400">
            Customize transitions, captions, and Phonk beat drops, with every exported clip saved permanently to disk (<span className="font-mono text-violet-300">public/exports/</span>).
          </p>
        </div>
      </div>
    </div>
  );
}
