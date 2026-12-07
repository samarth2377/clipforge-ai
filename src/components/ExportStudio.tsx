import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Type as TypeIcon,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  Zap,
} from "lucide-react";
import type {
  AudioStudioConfig,
  CaptionCustomConfig,
  CaptionFontStyle,
  CaptionPosition,
  CaptionSizePreset,
  CaptionStyleId,
  ClipCaptionLine,
  ClipItem,
  ColorGradeConfig,
  ExportFormat,
  ExportRecord,
  HookBannerConfig,
  HookBannerStyle,
  MusicTrackItem,
  MusicVibeMode,
  ProgressBarConfig,
  RepurposeResult,
  ThumbnailSuggestion,
  TransitionType,
  VerticalMode,
  VideoProject,
  WatermarkPosition,
} from "../types";
import {
  buildCssFilterString,
  buildPhrasesFromCustomCaptions,
  CAPTION_STYLES,
  COLOR_GRADE_PRESETS,
  extractCandidateFrames,
  formatBytes,
  formatTime,
  formatTimePrecise,
  getFormatAspectLabel,
  groupCaptionPhrases,
  isSquareFormat,
  isVerticalFormat,
  MUSIC_VIBE_MODES,
  renderClipVideo,
  renderThumbnailPng,
} from "../lib/mediaEngine";
import { api, apiUrl, formatFriendlyYoutubeError, handleDownloadClip } from "../lib/api";

interface ExportStudioProps {
  project: VideoProject;
  clip: ClipItem;
  videoUrl: string;
  videoBlob: Blob | null;
  cachedMediaId: string | null;
  onMediaCached: (projectId: string, mediaId: string) => void;
  onUpdateClip?: (clip: ClipItem) => void;
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated: (tracks: MusicTrackItem[]) => void;
  initialMusicFilename?: string;
  initialMusicVolume?: number;
  initialMusicVibe?: MusicVibeMode;
  onExportSaved: (record: ExportRecord) => void;
  onRemoveVideo?: () => void;
  restoringStreamText?: string;
  onRestoreStream?: () => void;
  onRelinkVideoFile?: (file: File) => void;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
}

type StudioPanelTab = "format" | "captions" | "hooks" | "audio" | "color";

const FORMATS: Array<{ id: ExportFormat; title: string; note: string }> = [
  { id: "1080p", title: "16:9 Original HD", note: "1920×1080 · Widescreen" },
  { id: "1440p", title: "16:9 2K QHD", note: "2560×1440 · Ultra crisp" },
  { id: "shorts", title: "9:16 Vertical", note: "1080×1920 · Shorts / Reels" },
  { id: "shorts_1440", title: "9:16 2K Vertical", note: "1440×2560 · 2K Shorts" },
  { id: "square", title: "1:1 Square", note: "1080×1080 · Feeds / LinkedIn" },
  { id: "720p", title: "720p Draft", note: "1280×720 · Fast render" },
];

const FRAMING: Array<{ id: VerticalMode; title: string; note: string }> = [
  { id: "crop", title: "Fill frame", note: "Smart horizontal pan crop" },
  { id: "blur", title: "Fit with blur", note: "Full shot + blurred backdrop" },
];

const TRANSITIONS: Array<{ id: TransitionType; title: string; desc: string }> = [
  { id: "cut", title: "None", desc: "Clean hard cut" },
  { id: "fade", title: "Fade In & Out", desc: "Smooth opacity fade" },
  { id: "crossfade", title: "Cross Dissolve", desc: "Silky blend" },
  { id: "slide", title: "Slide", desc: "Dynamic side push" },
  { id: "zoom", title: "Zoom Punch", desc: "Energetic scale in" },
];

const POSITIONS: Array<{ id: CaptionPosition; title: string }> = [
  { id: "bottom", title: "Bottom" },
  { id: "center", title: "Center" },
  { id: "top", title: "Top" },
];

const FONT_FAMILIES: Array<{ id: CaptionFontStyle; label: string; css: string }> = [
  { id: "sans", label: "Inter Bold", css: '"Inter", sans-serif' },
  { id: "display", label: "Space Grotesk", css: '"Space Grotesk", sans-serif' },
  { id: "serif", label: "Editorial Serif", css: 'Georgia, "Times New Roman", serif' },
  { id: "mono", label: "Mono Tech", css: '"JetBrains Mono", monospace' },
];

const FONT_SIZES: Array<{ id: CaptionSizePreset; label: string; previewClass: string }> = [
  { id: "sm", label: "Small", previewClass: "text-xs" },
  { id: "md", label: "Medium", previewClass: "text-sm" },
  { id: "lg", label: "Large", previewClass: "text-base" },
  { id: "xl", label: "XL", previewClass: "text-lg" },
];

const TEXT_SWATCHES = ["#FFFFFF", "#FDE047", "#A78BFA", "#34D399", "#F87171"];
const BG_SWATCHES = [
  { value: "transparent", label: "None" },
  { value: "#110E1C", label: "Dark" },
  { value: "#000000", label: "Black" },
  { value: "#5B21B6", label: "Violet" },
  { value: "#D97706", label: "Amber" },
];

const WM_POSITIONS: Array<{ id: WatermarkPosition; title: string }> = [
  { id: "top-right", title: "Top Right" },
  { id: "top-left", title: "Top Left" },
  { id: "bottom-right", title: "Bottom Right" },
  { id: "bottom-left", title: "Bottom Left" },
];

const HOOK_STYLES: Array<{ id: HookBannerStyle; title: string; previewClass: string }> = [
  { id: "violet", title: "Violet", previewClass: "bg-violet-700" },
  { id: "amber", title: "Amber", previewClass: "bg-amber-600" },
  { id: "crimson", title: "Crimson", previewClass: "bg-red-600" },
  { id: "dark", title: "Obsidian", previewClass: "bg-[#110E1C]" },
];

const PROGRESS_COLORS = [
  { hex: "#8B5CF6", label: "Violet" },
  { hex: "#10B981", label: "Emerald" },
  { hex: "#F59E0B", label: "Amber" },
  { hex: "#FFFFFF", label: "White" },
];

const DEFAULT_GRADE: ColorGradeConfig = {
  preset: "none",
  brightness: 0,
  contrast: 1,
  saturation: 1,
  sharpen: false,
};

const BUILT_IN_PHONK_PRESETS = [
  "Montagem Mysterious Game",
  "Automotivo Bibi Fogosa",
  "Montagem Coral",
  "Tiki Tiki Phonk",
  "Brazilian Dança Phonk",
] as const;

const DEFAULT_CAPTION_CONFIG: CaptionCustomConfig = {
  fontFamily: "sans",
  fontSize: "md",
  textColor: "#FFFFFF",
  bgColor: "transparent",
  accentColor: "#A78BFA",
};

function buildAutoCaptionLines(
  project: VideoProject,
  start: number,
  end: number,
  vertical: boolean
): ClipCaptionLine[] {
  const phrases = groupCaptionPhrases(project.words, start, end, vertical);
  return phrases.map((p, idx) => ({
    id: `cap_${Date.now()}_${idx}`,
    start: Number(p.start.toFixed(2)),
    end: Number(p.end.toFixed(2)),
    text: p.words.map((w) => w.text).join(" "),
  }));
}

export default function ExportStudio({
  project,
  clip,
  videoUrl,
  videoBlob,
  cachedMediaId,
  onMediaCached,
  onUpdateClip,
  musicTracks,
  onMusicTracksUpdated,
  initialMusicFilename = "",
  initialMusicVolume = 0.25,
  initialMusicVibe = "normal",
  onExportSaved,
  onRemoveVideo,
  restoringStreamText = "",
  onRestoreStream,
  onRelinkVideoFile,
  onNotify,
}: ExportStudioProps) {
  const safeClipTitle = String(clip?.title || project?.name || "Viral Clip");
  const safeClipStart = Number.isFinite(clip?.start) ? clip.start : 0;
  const safeClipEnd = Number.isFinite(clip?.end)
    ? clip.end
    : Math.max(safeClipStart + 1, project?.duration || 15);

  const previewRef = useRef<HTMLVideoElement>(null);
  const bgPreviewRef = useRef<HTMLVideoElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);

  const [panelTab, setPanelTab] = useState<StudioPanelTab>("format");

  const [format, setFormat] = useState<ExportFormat>("shorts");
  const [verticalMode, setVerticalMode] = useState<VerticalMode>("blur");
  const [panOffset, setPanOffset] = useState<number>(0);
  const [transition, setTransition] = useState<TransitionType>(clip?.transition ?? "fade");
  const [transitionDur, setTransitionDur] = useState<number>(0.45);

  const [burnSubs, setBurnSubs] = useState(true);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleId>("violet");
  const [captionPos, setCaptionPos] = useState<CaptionPosition>("bottom");
  const [captionConfig, setCaptionConfig] = useState<CaptionCustomConfig>({
    ...DEFAULT_CAPTION_CONFIG,
    ...clip?.captionConfig,
  });
  const [customCaptions, setCustomCaptions] = useState<ClipCaptionLine[]>(() => {
    if (clip?.captions && clip.captions.length > 0) return clip.captions;
    return buildAutoCaptionLines(project, safeClipStart, safeClipEnd, false);
  });

  const [fade, setFade] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [clipVolume, setClipVolume] = useState<number>(1);

  // Pro Audio Studio
  const [audioStudio, setAudioStudio] = useState<AudioStudioConfig>({
    denoise: false,
    voiceBoost: true,
    normalizeAudio: true,
    musicDucking: true,
    musicVolume: initialMusicVolume,
  });
  const [musicFilename, setMusicFilename] = useState<string>(initialMusicFilename);
  const [musicVibe, setMusicVibe] = useState<MusicVibeMode>(initialMusicVibe);
  const [musicQuery, setMusicQuery] = useState("");
  const [musicBusy, setMusicBusy] = useState(false);
  const [presetDownloading, setPresetDownloading] = useState<string | null>(null);
  const [musicError, setMusicError] = useState("");
  const [trendingBusy, setTrendingBusy] = useState(false);
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [customMusicUrl, setCustomMusicUrl] = useState<string>("");
  const [auditionId, setAuditionId] = useState<string | null>(null);

  // Color Grading & Brand Kit
  const [colorGrade, setColorGrade] = useState<ColorGradeConfig>(DEFAULT_GRADE);
  const [watermark, setWatermark] = useState("");
  const [wmPosition, setWmPosition] = useState<WatermarkPosition>("top-right");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string>("");

  // Hook Intro Banner & Progress Bar
  const [hookBanner, setHookBanner] = useState<HookBannerConfig>({
    enabled: false,
    text: safeClipTitle.toUpperCase(),
    durationSec: 3.0,
    style: "violet",
  });
  const [progressBar, setProgressBar] = useState<ProgressBarConfig>({
    enabled: true,
    position: "bottom",
    colorHex: "#8B5CF6",
  });

  // AI Thumbnail Frame Picker & Cover Studio
  const [thumbHook, setThumbHook] = useState(safeClipTitle);
  const [thumbQuality, setThumbQuality] = useState<"1440p" | "1080p">("1440p");
  const [thumbFormat, setThumbFormat] = useState<"png" | "jpg">("png");
  const [thumbBusy, setThumbBusy] = useState(false);
  const [aiThumbBusy, setAiThumbBusy] = useState(false);
  const [thumbSuggestions, setThumbSuggestions] = useState<ThumbnailSuggestion[]>([]);

  // AI Auto-Director
  const [directorBusy, setDirectorBusy] = useState(false);
  const [directorNote, setDirectorNote] = useState("");

  const [start, setStart] = useState(safeClipStart);
  const [end, setEnd] = useState(safeClipEnd);
  const [playTime, setPlayTime] = useState(safeClipStart);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [fallbackIdx, setFallbackIdx] = useState(0);
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);

  const downloadedFallbackUrl = project.downloadedFileUrl ? apiUrl(project.downloadedFileUrl) : "";
  const renderedClipFallbackUrl = clip?.exportFileUrl ? apiUrl(clip.exportFileUrl) : "";
  const stageCandidateUrls = useMemo(() => {
    const list: string[] = [];
    if (videoUrl) list.push(videoUrl);
    if (downloadedFallbackUrl && !list.includes(downloadedFallbackUrl)) {
      list.push(downloadedFallbackUrl);
    }
    if (renderedClipFallbackUrl && !list.includes(renderedClipFallbackUrl)) {
      list.push(renderedClipFallbackUrl);
    }
    return list;
  }, [videoUrl, downloadedFallbackUrl, renderedClipFallbackUrl]);

  const effectiveStageUrl = stageCandidateUrls[fallbackIdx] || "";
  const usingPreTrimmedClip = Boolean(
    renderedClipFallbackUrl &&
      effectiveStageUrl === renderedClipFallbackUrl &&
      effectiveStageUrl !== videoUrl &&
      effectiveStageUrl !== downloadedFallbackUrl
  );
  const stageBoundStart = usingPreTrimmedClip ? 0 : start;
  const stageBoundEnd = usingPreTrimmedClip ? Math.max(0.5, end - start) : end;

  const [rendering, setRendering] = useState(false);
  const [renderStatus, setRenderStatus] = useState("");
  const [renderPct, setRenderPct] = useState(0);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [exportFilename, setExportFilename] = useState("clip.mp4");

  const [repurposeLoading, setRepurposeLoading] = useState(false);
  const [repurpose, setRepurpose] = useState<RepurposeResult | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<string | null>(null);

  useEffect(() => {
    setFallbackIdx(0);
    setVideoLoadFailed(false);
  }, [clip?.id, videoUrl, downloadedFallbackUrl, renderedClipFallbackUrl]);

  useEffect(() => {
    setStart(safeClipStart);
    setEnd(safeClipEnd);
    setPlayTime(safeClipStart);
    setPlaying(false);
    setThumbHook(safeClipTitle);
    setTransition(clip?.transition ?? "fade");
    setCaptionConfig({ ...DEFAULT_CAPTION_CONFIG, ...clip?.captionConfig });
    setCustomCaptions(
      clip?.captions && clip.captions.length > 0
        ? clip.captions
        : buildAutoCaptionLines(project, safeClipStart, safeClipEnd, false)
    );
    setHookBanner((prev) => ({ ...prev, text: safeClipTitle.toUpperCase() }));
    setSpeed(1);
    setClipVolume(1);
    setExportUrl(null);
    setRepurpose(null);
    setThumbSuggestions([]);
    setDirectorNote("");
    if (previewRef.current) {
      previewRef.current.currentTime = usingPreTrimmedClip ? 0 : safeClipStart;
      previewRef.current.playbackRate = 1;
    }
  }, [clip?.id]);

  useEffect(() => {
    if (previewRef.current) {
      previewRef.current.playbackRate = speed;
      previewRef.current.volume = Math.min(1, clipVolume);
    }
  }, [speed, clipVolume]);

  useEffect(() => {
    if (!logoFile) {
      setLogoPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  useEffect(() => {
    return () => {
      if (auditionAudioRef.current) {
        auditionAudioRef.current.pause();
      }
      if (customMusicUrl && customMusicUrl.startsWith("blob:")) {
        URL.revokeObjectURL(customMusicUrl);
      }
    };
  }, [customMusicUrl]);

  const stopAudition = () => {
    if (auditionAudioRef.current) {
      auditionAudioRef.current.pause();
      auditionAudioRef.current.currentTime = 0;
    }
    setAuditionId(null);
  };

  const selectedTrack = musicTracks.find((t) => t.filename === musicFilename) || null;

  const getTrackAuditionUrl = (): string | null => {
    if (musicFile && customMusicUrl) return customMusicUrl;
    if (selectedTrack) return apiUrl(selectedTrack.url);
    return null;
  };

  const toggleAuditionTrack = async (track: MusicTrackItem) => {
    if (auditionId === track.filename) {
      stopAudition();
      return;
    }
    setMusicFilename(track.filename);
    setMusicFile(null);
    try {
      if (!auditionAudioRef.current) auditionAudioRef.current = new Audio();
      const audio = auditionAudioRef.current;
      audio.src = apiUrl(track.url);
      audio.loop = true;
      audio.playbackRate =
        musicVibe === "slowed_reverb" ? 0.85 : musicVibe === "sped_up" ? 1.15 : 1.0;
      audio.volume = Math.max(0.05, Math.min(1, audioStudio.musicVolume));
      await audio.play();
      setAuditionId(track.filename);
    } catch {
      onNotify("Click once in the studio to enable audio playback.", "error");
    }
  };

  const handleSelectMusicVibe = (vibe: MusicVibeMode) => {
    setMusicVibe(vibe);
    if (auditionId && auditionAudioRef.current) {
      auditionAudioRef.current.playbackRate =
        vibe === "slowed_reverb" ? 0.85 : vibe === "sped_up" ? 1.15 : 1.0;
    }
  };

  const handleDownloadPhonkTrack = async () => {
    if (!musicQuery.trim() || musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    setMusicBusy(true);
    try {
      const res = await api.downloadMusic({ queryOrUrl: musicQuery.trim() });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        setMusicFilename(downloaded[0].filename);
        setMusicFile(null);
        onNotify(`Downloaded Phonk MP3: ${downloaded[0].title}`, "ok");
      }
      setMusicQuery("");
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not download track MP3.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify(clean, "error");
    } finally {
      setMusicBusy(false);
    }
  };

  const handleDownloadPresetPhonk = async (presetName: string) => {
    if (musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    setPresetDownloading(presetName);
    try {
      const res = await api.downloadMusic({
        queryOrUrl: `ytsearch1:${presetName} brazilian phonk`,
      });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        setMusicFilename(downloaded[0].filename);
        setMusicFile(null);
        onNotify(`Saved & selected "${downloaded[0].title}" (.mp3)`, "ok");
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not download Phonk preset.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify(clean, "error");
    } finally {
      setPresetDownloading(null);
    }
  };

  const handleFetchTrendingPhonk = async () => {
    if (musicBusy || trendingBusy || presetDownloading) return;
    setMusicError("");
    setTrendingBusy(true);
    try {
      const res = await api.downloadMusic({ fetchTrending: true });
      const nextTracks = Array.isArray(res?.tracks) ? res.tracks : [];
      const downloaded = Array.isArray(res?.downloaded) ? res.downloaded : [];
      onMusicTracksUpdated(nextTracks);
      if (downloaded[0]) {
        setMusicFilename(downloaded[0].filename);
        setMusicFile(null);
        onNotify(`Downloaded ${downloaded.length} trending Brazilian Phonk tracks`, "ok");
      } else if (nextTracks[0]) {
        setMusicFilename(nextTracks[0].filename);
        onNotify(res.message || "Phonk library ready.", "ok");
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not fetch trending tracks.";
      const clean = formatFriendlyYoutubeError(rawMsg);
      setMusicError(clean);
      onNotify(clean, "error");
    } finally {
      setTrendingBusy(false);
    }
  };

  const isVertical = isVerticalFormat(format);
  const isSquare = isSquareFormat(format);
  const outSpan = Math.max(0.5, (end - start) / speed);
  const elapsedInClip = Math.max(0, (playTime - start) / speed);
  const remainInClip = Math.max(0, outSpan - elapsedInClip);
  const previewProgressPct = Math.min(100, Math.max(0, (elapsedInClip / outSpan) * 100));

  const phrases = useMemo(() => {
    if (customCaptions.length > 0) {
      return buildPhrasesFromCustomCaptions(customCaptions, start, end);
    }
    return groupCaptionPhrases(project.words, start, end, isVertical);
  }, [customCaptions, project.words, start, end, isVertical]);

  const activePhrase = useMemo(
    () => phrases.find((p) => playTime >= p.start - 0.1 && playTime <= p.end + 0.2) || null,
    [phrases, playTime]
  );

  const activeStyle =
    CAPTION_STYLES.find((s) => s.id === captionStyle) || CAPTION_STYLES[0];

  const cssFilter = useMemo(() => buildCssFilterString(colorGrade), [colorGrade]);

  // Live smooth transition style calculation for video stage preview (only animate while actively playing)
  const transitionPreviewStyle = useMemo<React.CSSProperties>(() => {
    if (!playing || transition === "cut" || outSpan <= 0.4) return {};
    const tDur = Math.min(transitionDur, outSpan * 0.28);
    let opacity = 1;
    let transform = "none";

    if (elapsedInClip < tDur) {
      const p = Math.max(0, Math.min(1, elapsedInClip / tDur));
      const eased = 1 - Math.pow(1 - p, 3);
      if (transition === "slide") {
        opacity = Math.min(1, 0.25 + p * 0.75);
        transform = `translateX(${((1 - eased) * 100).toFixed(1)}%)`;
      } else if (transition === "zoom") {
        opacity = eased;
        transform = `scale(${(1.18 - 0.18 * eased).toFixed(3)})`;
      } else {
        opacity = eased;
      }
    } else if (remainInClip < tDur) {
      const p = Math.max(0, Math.min(1, remainInClip / tDur));
      opacity = p;
    }

    return { opacity, transform };
  }, [playing, transition, transitionDur, elapsedInClip, remainInClip, outSpan]);

  const syncTrimRange = (nextStart: number, nextEnd: number) => {
    const safeStart = Math.max(0, Math.min(nextStart, Math.max(0, project.duration - 0.5)));
    const safeEnd = Math.min(project.duration, Math.max(safeStart + 0.5, nextEnd));
    setStart(Number(safeStart.toFixed(2)));
    setEnd(Number(safeEnd.toFixed(2)));
    if (previewRef.current) {
      if (previewRef.current.currentTime < safeStart || previewRef.current.currentTime > safeEnd) {
        previewRef.current.currentTime = safeStart;
        setPlayTime(safeStart);
      }
    }
  };

  const nudge = (which: "start" | "end", delta: number) => {
    if (which === "start") {
      syncTrimRange(start + delta, end);
    } else {
      syncTrimRange(start, end + delta);
    }
  };

  const handleSaveClipEdits = () => {
    if (!onUpdateClip) return;
    onUpdateClip({
      ...clip,
      start,
      end,
      duration: Number((end - start).toFixed(2)),
      aspectRatio: getFormatAspectLabel(format),
      transition,
      captions: customCaptions,
      captionConfig,
    });
    onNotify("Saved trim, transitions, and captions to Clip Queue", "ok");
  };

  const handleAutoGenerateCaptions = () => {
    const generated = buildAutoCaptionLines(project, start, end, isVertical);
    if (generated.length === 0) {
      const mid = Number(((start + end) / 2).toFixed(2));
      setCustomCaptions([
        {
          id: `cap_${Date.now()}_0`,
          start: Number(start.toFixed(2)),
          end: mid,
          text: safeClipTitle,
        },
      ]);
      onNotify("Created starter caption line (no spoken transcript in range)", "ok");
      return;
    }
    setCustomCaptions(generated);
    onNotify(`Auto-generated ${generated.length} timed caption lines`, "ok");
  };

  const handleAddCaptionLine = () => {
    const last = customCaptions[customCaptions.length - 1];
    const nextStart = last ? Math.min(end - 0.5, last.end + 0.1) : start;
    const nextEnd = Math.min(end, nextStart + 2.5);
    setCustomCaptions((prev) => [
      ...prev,
      {
        id: `cap_${Date.now()}`,
        start: Number(nextStart.toFixed(2)),
        end: Number(Math.max(nextStart + 0.5, nextEnd).toFixed(2)),
        text: "New caption text",
      },
    ]);
  };

  const togglePlay = async () => {
    const v = previewRef.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < stageBoundStart || v.currentTime >= stageBoundEnd - 0.05) {
        v.currentTime = stageBoundStart;
      }
      try {
        await v.play();
        setPlaying(true);
      } catch {
        if (!v.muted) {
          v.muted = true;
          setMuted(true);
          try {
            await v.play();
            setPlaying(true);
          } catch (err2) {
            onNotify(
              err2 instanceof Error ? err2.message : "Could not start video playback.",
              "error"
            );
          }
        }
      }
      const musicSrc = getTrackAuditionUrl();
      if (musicSrc) {
        if (!auditionAudioRef.current) auditionAudioRef.current = new Audio();
        auditionAudioRef.current.src = musicSrc;
        auditionAudioRef.current.loop = true;
        auditionAudioRef.current.playbackRate =
          musicVibe === "slowed_reverb" ? 0.85 : musicVibe === "sped_up" ? 1.15 : 1.0;
        auditionAudioRef.current.volume = Math.max(0.05, Math.min(1, audioStudio.musicVolume));
        auditionAudioRef.current.play().catch(() => {});
        setAuditionId(musicFile ? "custom" : musicFilename);
      }
    } else {
      v.pause();
      setPlaying(false);
      stopAudition();
    }
  };

  const getClipTranscriptText = () =>
    customCaptions.length > 0
      ? customCaptions.map((c) => c.text).join(" ")
      : (project?.words || [])
          .filter((w) => !w.deleted && w.end > start && w.start < end)
          .map((w) => w.text)
          .join(" ");

  const handleAiDirector = async () => {
    setDirectorBusy(true);
    try {
      const plan = await api.aiDirector({
        title: safeClipTitle,
        transcriptText: getClipTranscriptText(),
        duration: outSpan,
        isVertical,
      });
      setHookBanner((prev) => ({
        ...prev,
        enabled: true,
        text: String(plan?.hookText || safeClipTitle || "WATCH THIS").toUpperCase(),
        style: (["violet", "amber", "crimson", "dark"].includes(plan.hookStyle)
          ? plan.hookStyle
          : "violet") as HookBannerStyle,
      }));
      if (["none", "studio", "neon_purple", "cinema", "noir"].includes(plan.colorPreset)) {
        setColorGrade((prev) => ({
          ...prev,
          preset: plan.colorPreset,
          sharpen: plan.colorPreset === "studio",
        }));
      }
      if (["violet", "amber", "mint", "boxed"].includes(plan.captionStyle)) {
        setCaptionStyle(plan.captionStyle);
        const presetSwatch = CAPTION_STYLES.find((s) => s.id === plan.captionStyle);
        if (presetSwatch) {
          setCaptionConfig((prev) => ({ ...prev, accentColor: presetSwatch.accentHex }));
        }
      }
      setAudioStudio((prev) => ({
        ...prev,
        voiceBoost: plan.voiceBoost,
        normalizeAudio: true,
      }));
      const normalizedColor =
        "#" + String(plan.progressBarColor || "8B5CF6").replace(/^#+/, "").slice(0, 6);
      setProgressBar((prev) => ({
        ...prev,
        enabled: true,
        colorHex: /^#[0-9a-fA-F]{6}$/.test(normalizedColor)
          ? normalizedColor
          : "#8B5CF6",
      }));
      setThumbHook(plan.coverText);
      setDirectorNote(plan.reasoning);
      onNotify("AI Auto-Director applied hooks, color grade, and audio polish", "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "AI Director failed", "error");
    } finally {
      setDirectorBusy(false);
    }
  };

  const handleRender = async () => {
    if (!videoBlob && !cachedMediaId) {
      onNotify("Source video blob unavailable for export.", "error");
      return;
    }
    setRendering(true);
    setRenderPct(0);
    setExportUrl(null);
    try {
      let result: {
        blob: Blob;
        mimeType: string;
        seconds: number;
        exportFileUrl?: string;
        exportFilename?: string;
      };

      try {
        let mediaId = cachedMediaId;
        if (!mediaId && videoBlob) {
          setRenderStatus("Uploading media…");
          const cached = await api.cacheMedia(videoBlob, project.name, (p) => setRenderPct(p));
          mediaId = cached.mediaId;
          onMediaCached(project.id, mediaId);
        }
        if (!mediaId) throw new Error("Source media unavailable.");

        let musicMediaId: string | undefined;
        if (musicFile) {
          setRenderStatus("Uploading custom audio track…");
          const cachedMusic = await api.cacheMedia(musicFile, musicFile.name || "music.mp3");
          musicMediaId = cachedMusic.mediaId;
        }

        let logoMediaId: string | undefined;
        if (logoFile) {
          setRenderStatus("Uploading brand logo…");
          const cachedLogo = await api.cacheMedia(logoFile, logoFile.name || "logo.png");
          logoMediaId = cachedLogo.mediaId;
        }

        setRenderPct(0);
        setRenderStatus("Rendering trimmed MP4 via FFmpeg…");
        const buildFfmpegPayload = (activeMediaId: string) => ({
          mediaId: activeMediaId,
          segments: [{ start, end, speed, volume: clipVolume }],
          words: project?.words || [],
          customCaptions,
          format,
          verticalMode,
          burnSubtitles: burnSubs,
          captionStyle,
          captionPosition: captionPos,
          captionConfig,
          fade,
          normalizeAudio: audioStudio.normalizeAudio,
          denoise: audioStudio.denoise,
          voiceBoost: audioStudio.voiceBoost,
          musicMediaId,
          musicFilename: !musicFile && selectedTrack ? selectedTrack.filename : undefined,
          musicVolume: audioStudio.musicVolume,
          musicDucking: audioStudio.musicDucking,
          musicVibe,
          colorGrade,
          hookBanner,
          progressBar,
          transition,
          transitionDuration: transitionDur,
          audioCrossfade: true,
          panOffset,
          watermark,
          watermarkPosition: wmPosition,
          logoMediaId,
          saveToLibrary: true,
          clipTitle: safeClipTitle,
          projectId: project.id,
          projectName: project.name,
          clipId: clip.id,
          viralScore: clip.viralScore,
        });
        try {
          result = await api.renderFfmpeg(buildFfmpegPayload(mediaId));
        } catch (firstErr) {
          if (videoBlob) {
            setRenderStatus("Re-syncing media…");
            const reCached = await api.cacheMedia(videoBlob, project.name, (p) => setRenderPct(p));
            mediaId = reCached.mediaId;
            onMediaCached(project.id, mediaId);
            setRenderPct(0);
            setRenderStatus("Rendering trimmed MP4 via FFmpeg…");
            result = await api.renderFfmpeg(buildFfmpegPayload(mediaId));
          } else {
            throw firstErr;
          }
        }
      } catch (ffmpegErr) {
        if (!videoBlob) throw ffmpegErr;
        setRenderStatus("Rendering locally…");
        let fallbackMusicBlob: Blob | null = musicFile;
        if (!fallbackMusicBlob && selectedTrack) {
          fallbackMusicBlob = await fetch(apiUrl(selectedTrack.url))
            .then((r) => (r.ok ? r.blob() : null))
            .catch(() => null);
        }
        result = await renderClipVideo({
          videoBlob,
          segments: [{ start, end, speed, volume: clipVolume }],
          words: project?.words || [],
          customCaptions,
          format,
          verticalMode,
          burnSubtitles: burnSubs,
          captionStyle,
          captionPosition: captionPos,
          captionConfig,
          fade,
          normalizeAudio: audioStudio.normalizeAudio,
          denoise: audioStudio.denoise,
          voiceBoost: audioStudio.voiceBoost,
          colorGrade,
          hookBanner,
          progressBar,
          transition,
          transitionDuration: transitionDur,
          panOffset,
          watermark,
          watermarkPosition: wmPosition,
          logoBlob: logoFile,
          musicBlob: fallbackMusicBlob,
          musicVolume: audioStudio.musicVolume,
          musicDucking: audioStudio.musicDucking,
          musicVibeMode: musicVibe,
          onProgress: setRenderPct,
        });
      }

      const ext = result.mimeType.includes("mp4") ? "mp4" : "webm";
      const safeTitle = safeClipTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const filename =
        result.exportFilename ||
        `clip_${safeTitle || "clip"}_${start.toFixed(1)}-${end.toFixed(1)}.${ext}`;
      const url = result.exportFileUrl
        ? apiUrl(result.exportFileUrl)
        : URL.createObjectURL(result.blob);
      setExportUrl(url);
      setExportFilename(filename);

      if (onUpdateClip) {
        onUpdateClip({
          ...clip,
          title: safeClipTitle,
          start,
          end,
          duration: Number((end - start).toFixed(2)),
          aspectRatio: getFormatAspectLabel(format),
          transition,
          captions: customCaptions,
          captionConfig,
          exportFileUrl: result.exportFileUrl ?? clip.exportFileUrl,
          exportFilename: result.exportFilename ?? clip.exportFilename,
          exportSizeBytes: result.blob.size,
        });
      }

      let savedRecord: ExportRecord;
      if (result.exportFileUrl) {
        savedRecord = {
          id: `exp_${Date.now()}`,
          projectId: project.id,
          projectName: project.name,
          clipId: clip.id,
          title: safeClipTitle,
          format,
          seconds: result.seconds || outSpan,
          sizeBytes: result.blob.size,
          mimeType: result.mimeType,
          createdAt: Date.now(),
          start,
          end,
          viralScore: clip.viralScore,
          filename: result.exportFilename,
          fileUrl: result.exportFileUrl,
        };
      } else {
        savedRecord = await api.saveExportToLibrary(result.blob, {
          id: `exp_${Date.now()}`,
          projectId: project.id,
          projectName: project.name,
          clipId: clip.id,
          title: safeClipTitle,
          format,
          seconds: result.seconds || outSpan,
          mimeType: result.mimeType,
          createdAt: Date.now(),
          start,
          end,
          viralScore: clip.viralScore,
          filename,
        });
      }

      onExportSaved(savedRecord);
      onNotify(`Trimmed clip saved to disk library (${(result.seconds || outSpan).toFixed(1)}s)`, "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Clip render failed", "error");
    } finally {
      setRendering(false);
      setRenderStatus("");
    }
  };

  const handleAiPickThumbnails = async () => {
    if (!videoBlob) return;
    setAiThumbBusy(true);
    try {
      const candidates = await extractCandidateFrames(videoBlob, start, end, 6);
      const res = await api.aiThumbnails({
        title: safeClipTitle,
        transcriptText: getClipTranscriptText(),
        frames: candidates.map(({ index, time, imageBase64 }) => ({
          index,
          time,
          imageBase64,
        })),
      });
      const enriched: ThumbnailSuggestion[] = res.picks.map((p) => ({
        ...p,
        dataUrl: candidates[p.index]?.dataUrl || candidates[0]?.dataUrl || "",
      }));
      setThumbSuggestions(enriched);
      if (enriched[0]) {
        setPlayTime(enriched[0].time);
        setThumbHook(enriched[0].coverText);
        if (previewRef.current) previewRef.current.currentTime = enriched[0].time;
      }
      onNotify("AI picked top 3 high-CTR cover frames", "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "AI frame scan failed", "error");
    } finally {
      setAiThumbBusy(false);
    }
  };

  const handleDownloadThumbnail = async () => {
    if (!videoBlob) return;
    setThumbBusy(true);
    try {
      const mime = thumbFormat === "jpg" ? "image/jpeg" : "image/png";
      const coverBlob = await renderThumbnailPng(
        videoBlob,
        playTime,
        thumbHook,
        captionConfig.accentColor || activeStyle.accentHex,
        isVertical,
        {
          quality: thumbQuality,
          mimeType: mime,
          colorGrade,
          watermark,
        }
      );
      const url = URL.createObjectURL(coverBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeClipTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${thumbQuality}.${thumbFormat}`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Saved ${thumbQuality} cover thumbnail (.${thumbFormat.toUpperCase()})`, "ok");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Thumbnail export failed", "error");
    } finally {
      setThumbBusy(false);
    }
  };

  const generateRepurpose = async () => {
    const clipText = getClipTranscriptText();
    if (!clipText.trim()) {
      onNotify("No spoken words inside this clip range to rewrite.", "error");
      return;
    }

    setRepurposeLoading(true);
    try {
      const res = await api.repurpose({
        title: safeClipTitle,
        transcriptText: clipText,
      });
      setRepurpose(res);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Could not generate hooks", "error");
    } finally {
      setRepurposeLoading(false);
    }
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedIdx(key);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  const posClass =
    captionPos === "top"
      ? "top-14"
      : captionPos === "center"
      ? "top-1/2 -translate-y-1/2"
      : "bottom-12";

  const objectPosX = `${50 + panOffset * 50}%`;

  const wmPosClass =
    wmPosition === "top-left"
      ? "left-3 top-3 items-start text-left"
      : wmPosition === "bottom-left"
      ? "left-3 bottom-4 items-start text-left"
      : wmPosition === "bottom-right"
      ? "right-3 bottom-4 items-end text-right"
      : "right-3 top-3 items-end text-right";

  const hookBgClass =
    hookBanner.style === "amber"
      ? "bg-amber-600/95"
      : hookBanner.style === "crimson"
      ? "bg-red-600/95"
      : hookBanner.style === "dark"
      ? "bg-[#110E1C]/95 border border-violet-700/60"
      : "bg-violet-700/95";

  const showHookNow =
    hookBanner.enabled &&
    hookBanner.text.trim().length > 0 &&
    elapsedInClip <= hookBanner.durationSec;

  const activeFontCss =
    FONT_FAMILIES.find((f) => f.id === captionConfig.fontFamily)?.css ||
    FONT_FAMILIES[0].css;
  const activeSizeClass =
    FONT_SIZES.find((s) => s.id === captionConfig.fontSize)?.previewClass || "text-sm";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-violet-950/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span>{safeClipTitle}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {formatTime(start)} – {formatTime(end)} ({formatTime(outSpan)})
            </span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
            Clip Studio Editor
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onUpdateClip && (
            <button
              type="button"
              onClick={handleSaveClipEdits}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#141024] px-3.5 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-violet-900/40 whitespace-nowrap shrink-0"
            >
              <Check className="h-4 w-4 text-emerald-400" />
              Save Edits
            </button>
          )}

          <button
            type="button"
            disabled={directorBusy}
            onClick={handleAiDirector}
            className="inline-flex items-center gap-2 rounded-lg border border-violet-700/70 bg-[#141024] px-4 py-2.5 text-sm font-semibold text-violet-200 transition-colors hover:bg-violet-900/50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {directorBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Wand2 className="h-4 w-4 text-violet-400" />
            )}
            {directorBusy ? "Directing…" : "AI Auto-Director"}
          </button>

          <button
            type="button"
            disabled={rendering || end - start < 0.5}
            onClick={handleRender}
            className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {rendering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {rendering
              ? renderPct > 0
                ? `${renderStatus} ${renderPct}%`
                : renderStatus || "Rendering…"
              : `Export ${getFormatAspectLabel(format)} MP4`}
          </button>
        </div>
      </div>

      {directorNote && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-violet-800/70 bg-[#141024] px-4 py-3 text-xs text-violet-100">
          <span>
            <strong className="text-violet-300">AI Auto-Director:</strong> {directorNote}
          </span>
          <button
            type="button"
            onClick={() => setDirectorNote("")}
            className="text-slate-400 hover:text-white whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Bounded Live Preview + AI Thumbnail Picker */}
        <div className="lg:col-span-5 space-y-5">
          <div className="flex flex-col items-center rounded-xl border border-violet-950/70 bg-[#110E1C] p-6">
            <div
              className={`relative w-full overflow-hidden rounded-xl border border-violet-900/70 bg-black ${
                isVertical
                  ? "aspect-[9/16] max-w-[270px]"
                  : isSquare
                  ? "aspect-square max-w-[340px]"
                  : "aspect-video"
              }`}
            >
              {restoringStreamText ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 text-center">
                  <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
                  <p className="text-xs font-medium text-violet-200">{restoringStreamText}</p>
                </div>
              ) : effectiveStageUrl && !videoLoadFailed ? (
                <>
                  {(isVertical || isSquare) && verticalMode === "blur" && (
                    <video
                      ref={bgPreviewRef}
                      src={effectiveStageUrl}
                      muted
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        e.currentTarget.currentTime = stageBoundStart;
                      }}
                      className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-xl"
                    />
                  )}
                  <video
                    ref={previewRef}
                    src={effectiveStageUrl}
                    muted={muted}
                    playsInline
                    preload="auto"
                    onClick={togglePlay}
                    onLoadedMetadata={(e) => {
                      e.currentTarget.currentTime = stageBoundStart;
                      if (bgPreviewRef.current) bgPreviewRef.current.currentTime = stageBoundStart;
                    }}
                    onLoadedData={(e) => {
                      if (e.currentTarget.paused && Math.abs(e.currentTarget.currentTime - stageBoundStart) > 0.25) {
                        e.currentTarget.currentTime = stageBoundStart;
                      }
                    }}
                    onError={() => {
                      if (fallbackIdx + 1 < stageCandidateUrls.length) {
                        setFallbackIdx((i) => i + 1);
                      } else {
                        setVideoLoadFailed(true);
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      if (t < stageBoundStart) {
                        e.currentTarget.currentTime = stageBoundStart;
                      } else if (t >= stageBoundEnd) {
                        e.currentTarget.currentTime = stageBoundStart;
                      }
                      const rawCur = e.currentTarget.currentTime;
                      setPlayTime(usingPreTrimmedClip ? start + rawCur : rawCur);
                      if (
                        bgPreviewRef.current &&
                        Math.abs(bgPreviewRef.current.currentTime - rawCur) > 0.35
                      ) {
                        bgPreviewRef.current.currentTime = rawCur;
                      }
                    }}
                    onPause={() => {
                      setPlaying(false);
                      bgPreviewRef.current?.pause();
                    }}
                    onPlay={() => {
                      setPlaying(true);
                      if (bgPreviewRef.current && previewRef.current) {
                        bgPreviewRef.current.currentTime = previewRef.current.currentTime;
                        bgPreviewRef.current.playbackRate = speed;
                        bgPreviewRef.current.play().catch(() => {});
                      }
                    }}
                    style={{
                      ...transitionPreviewStyle,
                      filter: cssFilter,
                      objectPosition:
                        (isVertical || isSquare) && verticalMode === "crop"
                          ? `${objectPosX} 50%`
                          : "50% 50%",
                    }}
                    className={`relative z-10 h-full w-full cursor-pointer ${
                      (isVertical || isSquare) && verticalMode === "blur"
                        ? "object-contain"
                        : "object-cover"
                    }`}
                  />
                  {!playing && (
                    <button
                      type="button"
                      aria-label="Play clip preview"
                      onClick={togglePlay}
                      className="absolute inset-0 z-15 flex items-center justify-center bg-black/20 transition-colors hover:bg-black/30"
                    >
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/75 text-white shadow-lg">
                        <Play className="h-5 w-5 translate-x-0.5" />
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 text-center text-xs text-slate-300">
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
                  <span className="text-slate-300 font-medium">
                    {videoLoadFailed
                      ? "Video preview stream expired or unavailable."
                      : "No source video loaded"}
                  </span>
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

              {videoUrl && onRemoveVideo && (
                <button
                  type="button"
                  onClick={onRemoveVideo}
                  aria-label="Remove video"
                  className="absolute right-3 top-3 z-30 inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-black/75 px-2.5 py-1 text-xs font-medium text-red-200 hover:border-red-400 hover:bg-red-950/90"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove Video
                </button>
              )}

              {showHookNow && (
                <div
                  className={`pointer-events-none absolute inset-x-4 top-4 z-20 rounded-lg px-3 py-2 text-center font-display font-extrabold text-white shadow-lg ${
                    isVertical ? "text-xs" : "text-sm"
                  } ${hookBgClass}`}
                >
                  {hookBanner.text}
                </div>
              )}

              {(watermark.trim() || logoPreviewUrl) && (
                <div
                  className={`pointer-events-none absolute z-20 flex flex-col gap-1 ${wmPosClass}`}
                >
                  {watermark.trim() && (
                    <span className="text-xs font-semibold text-white/85 drop-shadow">
                      {watermark.trim()}
                    </span>
                  )}
                  {logoPreviewUrl && (
                    <img
                      src={logoPreviewUrl}
                      alt="Brand logo"
                      className="h-7 w-auto rounded object-contain drop-shadow"
                    />
                  )}
                </div>
              )}

              {burnSubs && activePhrase && (
                <div
                  className={`pointer-events-none absolute inset-x-3 z-20 text-center ${posClass}`}
                >
                  <span
                    style={{
                      fontFamily: activeFontCss,
                      backgroundColor:
                        captionConfig.bgColor && captionConfig.bgColor !== "transparent"
                          ? captionConfig.bgColor
                          : captionStyle === "boxed"
                          ? "rgba(17, 14, 28, 0.9)"
                          : "transparent",
                    }}
                    className={`inline-flex flex-wrap justify-center gap-x-1.5 rounded-md px-2.5 py-1 font-extrabold leading-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${activeSizeClass} ${
                      isVertical ? "uppercase" : ""
                    }`}
                  >
                    {activePhrase.words.map((w) => {
                      const active = playTime >= w.start - 0.03 && playTime <= w.end + 0.06;
                      return (
                        <span
                          key={w.id}
                          style={{
                            color: active
                              ? captionConfig.accentColor || activeStyle.accentHex
                              : captionConfig.textColor || "#FFFFFF",
                          }}
                          className={active ? "scale-105 transition-transform" : ""}
                        >
                          {w.text}
                        </span>
                      );
                    })}
                  </span>
                </div>
              )}

              {progressBar.enabled && (
                <div
                  className={`pointer-events-none absolute inset-x-0 z-20 h-1.5 bg-white/15 ${
                    progressBar.position === "top" ? "top-0" : "bottom-0"
                  }`}
                >
                  <div
                    className="h-full transition-[width] duration-75"
                    style={{
                      width: `${previewProgressPct}%`,
                      backgroundColor: progressBar.colorHex,
                    }}
                  />
                </div>
              )}

              <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={muted ? "Unmute preview" : "Mute preview"}
                  onClick={() => setMuted((m) => !m)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/75 text-white hover:bg-black"
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  aria-label={playing ? "Pause preview" : "Play preview"}
                  onClick={togglePlay}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-500"
                >
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="mt-3 flex w-full items-center gap-3 text-xs text-slate-400 tabular-nums">
              <span className="font-mono">{formatTimePrecise(playTime)}</span>
              <input
                type="range"
                min={start}
                max={end}
                step={0.1}
                value={Math.max(start, Math.min(end, playTime))}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  setPlayTime(t);
                  if (previewRef.current) {
                    previewRef.current.currentTime = usingPreTrimmedClip
                      ? Math.max(0, t - start)
                      : t;
                  }
                }}
                aria-label="Scrub trimmed clip frame"
                className="flex-1 accent-violet-500"
              />
              <span className="font-mono">{formatTimePrecise(end)}</span>
            </div>

            {exportUrl && (
              <div className="mt-5 w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-emerald-300">
                    Trimmed export ready ({outSpan.toFixed(1)}s)
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const target = exportUrl.startsWith("blob:")
                          ? exportUrl
                          : exportFilename || exportUrl;
                        await handleDownloadClip(target, exportFilename);
                        onNotify(`Downloaded ${exportFilename}`, "ok");
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : "Clip download failed.",
                          "error"
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </button>
                </div>
                <video
                  src={exportUrl}
                  controls
                  playsInline
                  preload="auto"
                  className="w-full rounded-lg bg-black max-h-60"
                />
              </div>
            )}
          </div>

          {/* AI Thumbnail Frame Picker & Cover Studio */}
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ImageIcon className="h-4 w-4 text-violet-400" />
                <span>AI Thumbnail Studio</span>
              </div>
              <button
                type="button"
                disabled={aiThumbBusy || !videoBlob}
                onClick={handleAiPickThumbnails}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-800/60 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {aiThumbBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                )}
                {aiThumbBusy ? "Scanning frames…" : "AI Pick Best Frames"}
              </button>
            </div>

            {thumbSuggestions.length > 0 && (
              <div className="grid grid-cols-3 gap-2.5">
                {thumbSuggestions.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => {
                      setPlayTime(s.time);
                      setThumbHook(s.coverText);
                      if (previewRef.current) previewRef.current.currentTime = s.time;
                    }}
                    className={`group overflow-hidden rounded-lg border text-left transition-colors ${
                      Math.abs(playTime - s.time) < 0.35
                        ? "border-violet-400 bg-violet-950/40"
                        : "border-violet-950/80 bg-[#09070F] hover:border-violet-700"
                    }`}
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-black">
                      {s.dataUrl ? (
                        <img
                          src={s.dataUrl}
                          alt={`Candidate frame ${s.index + 1}`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[11px] text-slate-500">
                          No frame
                        </div>
                      )}
                    </div>
                    <div className="p-2 space-y-0.5">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-violet-300">
                        <span>{formatTime(s.time)}</span>
                        <span>CTR {s.ctrScore}</span>
                      </div>
                      <div className="truncate text-[11px] font-semibold text-white">
                        {s.coverText}
                      </div>
                      <div className="line-clamp-2 text-[10px] text-slate-400">{s.reason}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
                <span>Selected frame at {formatTime(playTime)}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setThumbQuality("1440p")}
                    className={`rounded px-2 py-0.5 font-mono ${
                      thumbQuality === "1440p"
                        ? "bg-violet-600 text-white"
                        : "bg-[#09070F] text-slate-400"
                    }`}
                  >
                    1440p
                  </button>
                  <button
                    type="button"
                    onClick={() => setThumbQuality("1080p")}
                    className={`rounded px-2 py-0.5 font-mono ${
                      thumbQuality === "1080p"
                        ? "bg-violet-600 text-white"
                        : "bg-[#09070F] text-slate-400"
                    }`}
                  >
                    1080p
                  </button>
                  <button
                    type="button"
                    onClick={() => setThumbFormat((f) => (f === "png" ? "jpg" : "png"))}
                    className="rounded bg-[#09070F] px-2 py-0.5 font-mono uppercase text-slate-300 hover:text-white"
                  >
                    {thumbFormat}
                  </button>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={thumbHook}
                  onChange={(e) => setThumbHook(e.target.value)}
                  placeholder="Cover headline text…"
                  className="flex-1 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={thumbBusy}
                  onClick={handleDownloadThumbnail}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D1730] px-3.5 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {thumbBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Save Cover
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: 5-Tab Studio Editor (Trim & Format, Captions, Transitions & Hook, Pro Audio, Color & Brand) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-5">
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-1 sm:grid-cols-5">
              {(
                [
                  { id: "format", label: "Trim & Aspect", icon: Sliders },
                  { id: "captions", label: "Captions", icon: TypeIcon },
                  { id: "hooks", label: "Transitions", icon: Zap },
                  { id: "audio", label: "Pro Audio", icon: Music },
                  { id: "color", label: "Color & Brand", icon: Palette },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = panelTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPanelTab(item.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-violet-600 text-white"
                        : "text-slate-400 hover:bg-[#161224] hover:text-slate-200"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>

            {panelTab === "format" && (
              <div className="space-y-5">
                {/* Precision Timeline Trimmer */}
                <div className="space-y-3 rounded-lg border border-violet-950/80 bg-[#09070F] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">Precision Timeline Trimmer</span>
                    <span className="font-mono tabular-nums text-violet-300">
                      {formatTimePrecise(start)} – {formatTimePrecise(end)} ({outSpan.toFixed(1)}s)
                    </span>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                        <span>Start Time</span>
                        <span className="font-mono text-slate-200">{start.toFixed(1)}s</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.5, end - 0.5)}
                        step={0.1}
                        value={start}
                        onChange={(e) => syncTrimRange(Number(e.target.value), end)}
                        className="w-full accent-violet-500"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => nudge("start", -0.5)}
                          className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:bg-[#181428]"
                        >
                          -0.5
                        </button>
                        <input
                          type="number"
                          step="0.1"
                          min={0}
                          max={end - 0.5}
                          value={start}
                          onChange={(e) => syncTrimRange(Number(e.target.value) || 0, end)}
                          className="w-full rounded-lg border border-violet-900/70 bg-[#110E1C] py-1.5 text-center font-mono text-xs tabular-nums text-white"
                        />
                        <button
                          type="button"
                          onClick={() => nudge("start", 0.5)}
                          className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:bg-[#181428]"
                        >
                          +0.5
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                        <span>End Time</span>
                        <span className="font-mono text-slate-200">{end.toFixed(1)}s</span>
                      </div>
                      <input
                        type="range"
                        min={Math.min(project.duration, start + 0.5)}
                        max={Math.max(start + 0.5, project.duration)}
                        step={0.1}
                        value={end}
                        onChange={(e) => syncTrimRange(start, Number(e.target.value))}
                        className="w-full accent-violet-500"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => nudge("end", -0.5)}
                          className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:bg-[#181428]"
                        >
                          -0.5
                        </button>
                        <input
                          type="number"
                          step="0.1"
                          min={start + 0.5}
                          max={project.duration}
                          value={end}
                          onChange={(e) =>
                            syncTrimRange(start, Number(e.target.value) || project.duration)
                          }
                          className="w-full rounded-lg border border-violet-900/70 bg-[#110E1C] py-1.5 text-center font-mono text-xs tabular-nums text-white"
                        />
                        <button
                          type="button"
                          onClick={() => nudge("end", 0.5)}
                          className="rounded-lg border border-violet-900/70 bg-[#110E1C] px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:bg-[#181428]"
                        >
                          +0.5
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Aspect Ratio & Resolution */}
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-400">
                    Aspect Ratio & Resolution
                  </label>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    {FORMATS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFormat(f.id)}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          format === f.id
                            ? "border-violet-500 bg-violet-600/15 text-white"
                            : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                        }`}
                      >
                        <div className="text-sm font-semibold">{f.title}</div>
                        <div className="mt-0.5 text-xs text-slate-400">{f.note}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {(isVertical || isSquare) && (
                  <div className="space-y-3">
                    <label className="block text-xs font-medium text-slate-400">
                      Framing ({isVertical ? "9:16 Vertical" : "1:1 Square"})
                    </label>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {FRAMING.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setVerticalMode(m.id)}
                          className={`rounded-lg border p-3 text-left transition-colors ${
                            verticalMode === m.id
                              ? "border-violet-500 bg-violet-600/15 text-white"
                              : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                          }`}
                        >
                          <div className="text-sm font-semibold">{m.title}</div>
                          <div className="mt-0.5 text-xs text-slate-400">{m.note}</div>
                        </button>
                      ))}
                    </div>

                    {verticalMode === "crop" && (
                      <div className="space-y-1.5 rounded-lg border border-violet-950/70 bg-[#09070F] p-3">
                        <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                          <span>Horizontal Subject Pan</span>
                          <span className="font-mono text-violet-300">
                            {panOffset === 0
                              ? "Center"
                              : panOffset < 0
                              ? `Left ${Math.abs(Math.round(panOffset * 100))}%`
                              : `Right ${Math.round(panOffset * 100)}%`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-1}
                          max={1}
                          step={0.05}
                          value={panOffset}
                          onChange={(e) => setPanOffset(Number(e.target.value))}
                          className="w-full accent-violet-500"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                  <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                    <span>Playback Speed</span>
                    <span className="font-mono text-violet-300">{speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="w-full accent-violet-500"
                  />
                </div>
              </div>
            )}

            {panelTab === "captions" && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">Styled Captions & Subtitles</div>
                    <div className="text-xs text-slate-400">
                      Auto-generate, edit timed lines, and customize typography burned into your video
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={burnSubs}
                    onClick={() => setBurnSubs((v) => !v)}
                    className={`relative h-6 w-11 rounded-full transition-colors ${
                      burnSubs ? "bg-violet-600" : "bg-slate-700"
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                        burnSubs ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                {burnSubs && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1.5 text-xs text-slate-400">Font Style</div>
                        <div className="grid grid-cols-2 gap-2">
                          {FONT_FAMILIES.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() =>
                                setCaptionConfig((p) => ({ ...p, fontFamily: f.id }))
                              }
                              className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                                captionConfig.fontFamily === f.id
                                  ? "border-violet-500 bg-violet-600/15 text-white"
                                  : "border-violet-950/80 bg-[#09070F] text-slate-300"
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1.5 text-xs text-slate-400">Font Size & Position</div>
                        <div className="space-y-2">
                          <div className="grid grid-cols-4 gap-1.5">
                            {FONT_SIZES.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() =>
                                  setCaptionConfig((p) => ({ ...p, fontSize: s.id }))
                                }
                                className={`rounded-lg border py-1.5 text-xs font-medium ${
                                  captionConfig.fontSize === s.id
                                    ? "border-violet-500 bg-violet-600/15 text-white"
                                    : "border-violet-950/80 bg-[#09070F] text-slate-300"
                                }`}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {POSITIONS.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => setCaptionPos(p.id)}
                                className={`rounded-lg border py-1.5 text-xs font-medium ${
                                  captionPos === p.id
                                    ? "border-violet-500 bg-violet-600/15 text-white"
                                    : "border-violet-950/80 bg-[#09070F] text-slate-300"
                                }`}
                              >
                                {p.title}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-3 rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5">
                      <div className="space-y-2">
                        <div className="text-xs text-slate-400">Text Color</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {TEXT_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`Text color ${hex}`}
                              onClick={() =>
                                setCaptionConfig((p) => ({ ...p, textColor: hex }))
                              }
                              style={{ backgroundColor: hex }}
                              className={`h-6 w-6 rounded-md border ${
                                captionConfig.textColor === hex
                                  ? "border-white ring-2 ring-violet-400"
                                  : "border-white/20"
                              }`}
                            />
                          ))}
                          <input
                            type="color"
                            aria-label="Custom text color"
                            value={captionConfig.textColor}
                            onChange={(e) =>
                              setCaptionConfig((p) => ({ ...p, textColor: e.target.value }))
                            }
                            className="h-6 w-7 cursor-pointer rounded bg-transparent"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs text-slate-400">Active Word Accent</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {CAPTION_STYLES.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              aria-label={st.title}
                              onClick={() => {
                                setCaptionStyle(st.id);
                                setCaptionConfig((p) => ({ ...p, accentColor: st.accentHex }));
                              }}
                              style={{ backgroundColor: st.accentHex }}
                              className={`h-6 w-6 rounded-md border ${
                                captionConfig.accentColor === st.accentHex
                                  ? "border-white ring-2 ring-violet-400"
                                  : "border-white/20"
                              }`}
                            />
                          ))}
                          <input
                            type="color"
                            aria-label="Custom word highlight color"
                            value={captionConfig.accentColor}
                            onChange={(e) =>
                              setCaptionConfig((p) => ({ ...p, accentColor: e.target.value }))
                            }
                            className="h-6 w-7 cursor-pointer rounded bg-transparent"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs text-slate-400">Background Box</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {BG_SWATCHES.map((bg) => (
                            <button
                              key={bg.value}
                              type="button"
                              onClick={() =>
                                setCaptionConfig((p) => ({ ...p, bgColor: bg.value }))
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                                captionConfig.bgColor === bg.value
                                  ? "border-violet-400 bg-violet-600/20 text-white"
                                  : "border-violet-900/70 bg-[#110E1C] text-slate-300"
                              }`}
                            >
                              {bg.label}
                            </button>
                          ))}
                          <input
                            type="color"
                            aria-label="Custom caption background color"
                            value={
                              captionConfig.bgColor === "transparent"
                                ? "#110E1C"
                                : captionConfig.bgColor
                            }
                            onChange={(e) =>
                              setCaptionConfig((p) => ({ ...p, bgColor: e.target.value }))
                            }
                            className="h-6 w-7 cursor-pointer rounded bg-transparent"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Timed Caption Lines Editor */}
                    <div className="space-y-2.5 border-t border-violet-950/70 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          Timed Caption Lines ({customCaptions.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleAutoGenerateCaptions}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-800/70 bg-[#09070F] px-2.5 py-1.5 text-xs font-medium text-violet-200 hover:bg-[#181428]"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                            Auto-Generate
                          </button>
                          <button
                            type="button"
                            onClick={handleAddCaptionLine}
                            className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Caption
                          </button>
                        </div>
                      </div>

                      {customCaptions.length === 0 ? (
                        <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-4 text-center text-xs text-slate-400">
                          Click &ldquo;Auto-Generate&rdquo; or &ldquo;Add Caption&rdquo; to build timed subtitles for this clip.
                        </div>
                      ) : (
                        <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                          {customCaptions.map((line) => (
                            <div
                              key={line.id}
                              className="flex flex-col gap-2 rounded-lg border border-violet-950/80 bg-[#09070F] p-2.5 sm:flex-row sm:items-center"
                            >
                              <div className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
                                <input
                                  type="number"
                                  step={0.1}
                                  min={start}
                                  max={end}
                                  value={line.start}
                                  onChange={(e) => {
                                    const v = Number(e.target.value) || start;
                                    setCustomCaptions((prev) =>
                                      prev.map((c) => (c.id === line.id ? { ...c, start: v } : c))
                                    );
                                  }}
                                  className="w-14 rounded border border-violet-900/70 bg-[#110E1C] px-1.5 py-1 text-center tabular-nums text-slate-200"
                                />
                                <span className="text-slate-500">–</span>
                                <input
                                  type="number"
                                  step={0.1}
                                  min={start}
                                  max={end}
                                  value={line.end}
                                  onChange={(e) => {
                                    const v = Number(e.target.value) || end;
                                    setCustomCaptions((prev) =>
                                      prev.map((c) => (c.id === line.id ? { ...c, end: v } : c))
                                    );
                                  }}
                                  className="w-14 rounded border border-violet-900/70 bg-[#110E1C] px-1.5 py-1 text-center tabular-nums text-slate-200"
                                />
                              </div>
                              <input
                                type="text"
                                value={line.text}
                                onChange={(e) => {
                                  const text = e.target.value;
                                  setCustomCaptions((prev) =>
                                    prev.map((c) => (c.id === line.id ? { ...c, text } : c))
                                  );
                                }}
                                className="flex-1 rounded border border-violet-900/70 bg-[#110E1C] px-2.5 py-1 text-xs text-white focus:border-violet-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label="Delete caption line"
                                onClick={() =>
                                  setCustomCaptions((prev) => prev.filter((c) => c.id !== line.id))
                                }
                                className="rounded p-1.5 text-slate-400 hover:bg-red-500/10 hover:text-red-400 shrink-0"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {panelTab === "hooks" && (
              <div className="space-y-5">
                {/* Smooth Transitions */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Smooth Intro & Outro Transitions
                      </div>
                      <div className="text-xs text-slate-400">
                        Previewed live in the player and rendered into the exported video
                      </div>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-violet-300">
                      {transitionDur.toFixed(2)}s
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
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
                        <div className="text-xs font-semibold">{tr.title}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">{tr.desc}</div>
                      </button>
                    ))}
                  </div>

                  {transition !== "cut" && (
                    <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                      <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                        <span>Transition Duration</span>
                        <span className="font-mono text-violet-300">{transitionDur.toFixed(2)}s</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1.0}
                        step={0.05}
                        value={transitionDur}
                        onChange={(e) => setTransitionDur(Number(e.target.value))}
                        className="w-full accent-violet-500"
                      />
                    </div>
                  )}
                </div>

                {/* Hook Intro Banner */}
                <div className="space-y-3 border-t border-violet-950/70 pt-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Animated Hook Intro Banner
                      </div>
                      <div className="text-xs text-slate-400">
                        Burns a high-retention headline across the opening seconds
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={hookBanner.enabled}
                      onClick={() =>
                        setHookBanner((p) => ({ ...p, enabled: !p.enabled }))
                      }
                      className={`relative h-6 w-11 rounded-full transition-colors ${
                        hookBanner.enabled ? "bg-violet-600" : "bg-slate-700"
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                          hookBanner.enabled ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={hookBanner.text}
                    onChange={(e) =>
                      setHookBanner((p) => ({ ...p, text: e.target.value }))
                    }
                    placeholder="WAIT FOR THE END…"
                    className="w-full rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-sm font-semibold text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                  />

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                      <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                        <span>Banner Duration</span>
                        <span className="font-mono text-violet-300">
                          {hookBanner.durationSec.toFixed(1)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.5}
                        max={5.0}
                        step={0.5}
                        value={hookBanner.durationSec}
                        onChange={(e) =>
                          setHookBanner((p) => ({
                            ...p,
                            durationSec: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-violet-500"
                      />
                    </div>

                    <div>
                      <div className="mb-1.5 text-xs text-slate-400">Banner Theme</div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {HOOK_STYLES.map((hs) => (
                          <button
                            key={hs.id}
                            type="button"
                            onClick={() => setHookBanner((p) => ({ ...p, style: hs.id }))}
                            className={`rounded-lg border py-2 text-xs font-semibold text-white transition-colors ${
                              hookBanner.style === hs.id
                                ? "border-white ring-1 ring-violet-400"
                                : "border-violet-950/80 opacity-75 hover:opacity-100"
                            } ${hs.previewClass}`}
                          >
                            {hs.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Retention Progress Bar */}
                <div className="space-y-3 border-t border-violet-950/70 pt-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Retention Progress Bar
                      </div>
                      <div className="text-xs text-slate-400">
                        Sleek playback progress bar keeps viewers watching to the end
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={progressBar.enabled}
                      onClick={() =>
                        setProgressBar((p) => ({ ...p, enabled: !p.enabled }))
                      }
                      className={`relative h-6 w-11 rounded-full transition-colors ${
                        progressBar.enabled ? "bg-violet-600" : "bg-slate-700"
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                          progressBar.enabled ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>

                  {progressBar.enabled && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1.5 text-xs text-slate-400">Edge Position</div>
                        <div className="grid grid-cols-2 gap-2">
                          {(["bottom", "top"] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() =>
                                setProgressBar((p) => ({ ...p, position: pos }))
                              }
                              className={`rounded-lg border py-2 text-xs font-medium capitalize ${
                                progressBar.position === pos
                                  ? "border-violet-500 bg-violet-600/15 text-white"
                                  : "border-violet-950/80 bg-[#09070F] text-slate-300"
                              }`}
                            >
                              {pos} Edge
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1.5 text-xs text-slate-400">Bar Color</div>
                        <div className="grid grid-cols-4 gap-2">
                          {PROGRESS_COLORS.map((pc) => (
                            <button
                              key={pc.hex}
                              type="button"
                              onClick={() =>
                                setProgressBar((p) => ({ ...p, colorHex: pc.hex }))
                              }
                              className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium ${
                                progressBar.colorHex === pc.hex
                                  ? "border-violet-400 bg-violet-600/15 text-white"
                                  : "border-violet-950/80 bg-[#09070F] text-slate-300"
                              }`}
                            >
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: pc.hex }}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {panelTab === "audio" && (
              <div className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3.5 py-3 text-sm cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Noise Reduction</div>
                      <div className="text-xs text-slate-400">FFT de-noise & rumble cut</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={audioStudio.denoise}
                      onChange={(e) =>
                        setAudioStudio((p) => ({ ...p, denoise: e.target.checked }))
                      }
                      className="h-4 w-4 accent-violet-500"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3.5 py-3 text-sm cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Voice Presence Boost</div>
                      <div className="text-xs text-slate-400">Broadcast speech compression</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={audioStudio.voiceBoost}
                      onChange={(e) =>
                        setAudioStudio((p) => ({ ...p, voiceBoost: e.target.checked }))
                      }
                      className="h-4 w-4 accent-violet-500"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3.5 py-3 text-sm cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Loudness Normalize</div>
                      <div className="text-xs text-slate-400">Mastered to -14 LUFS</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={audioStudio.normalizeAudio}
                      onChange={(e) =>
                        setAudioStudio((p) => ({ ...p, normalizeAudio: e.target.checked }))
                      }
                      className="h-4 w-4 accent-violet-500"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3.5 py-3 text-sm cursor-pointer">
                    <div>
                      <div className="font-medium text-white">Smooth Audio Fades</div>
                      <div className="text-xs text-slate-400">Soft edge volume ramps</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={fade}
                      onChange={(e) => setFade(e.target.checked)}
                      className="h-4 w-4 accent-violet-500"
                    />
                  </label>
                </div>

                <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                  <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                    <span>Dialogue Master Volume</span>
                    <span className="font-mono text-violet-300">{Math.round(clipVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.0}
                    step={0.05}
                    value={clipVolume}
                    onChange={(e) => setClipVolume(Number(e.target.value))}
                    className="w-full accent-violet-500"
                  />
                </div>

                <div className="space-y-3 border-t border-violet-950/70 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Real Brazilian Funk & Phonk (.mp3)
                      </div>
                      <div className="text-xs text-slate-400">
                        Download real MP3 tracks into <span className="font-mono text-violet-300">public/music/</span> and mix via FFmpeg
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={trendingBusy || musicBusy || Boolean(presetDownloading)}
                      onClick={handleFetchTrendingPhonk}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-600/70 bg-violet-600/20 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-600/35 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {trendingBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Zap className="h-3.5 w-3.5 text-violet-300" />
                      )}
                      {trendingBusy ? "Fetching 3 Tracks…" : "Fetch Top 3"}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-400">
                      1-Click Real Phonk Tracks (downloads MP3 via yt-dlp & auto-selects):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {BUILT_IN_PHONK_PRESETS.map((presetName) => {
                        const isDownloadingThis = presetDownloading === presetName;
                        return (
                          <button
                            key={presetName}
                            type="button"
                            disabled={Boolean(presetDownloading) || musicBusy || trendingBusy}
                            onClick={() => handleDownloadPresetPhonk(presetName)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-violet-700/70 bg-[#181428] px-2.5 py-1.5 text-[11px] font-medium text-violet-100 transition-colors hover:border-violet-500 hover:bg-violet-700/35 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {isDownloadingThis ? (
                              <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
                            ) : (
                              <Download className="h-3 w-3 text-violet-400" />
                            )}
                            {presetName}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={musicQuery}
                      onChange={(e) => setMusicQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleDownloadPhonkTrack();
                        }
                      }}
                      disabled={musicBusy || trendingBusy || Boolean(presetDownloading)}
                      placeholder="Type any song name (auto-searches YouTube) or YouTube URL…"
                      className="flex-1 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!musicQuery.trim() || musicBusy || trendingBusy || Boolean(presetDownloading)}
                      onClick={handleDownloadPhonkTrack}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1D1730] border border-violet-700/70 px-3.5 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-700/40 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {musicBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {musicBusy ? "Downloading…" : "Download MP3"}
                    </button>
                  </div>

                  {musicError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-2 text-[11px] font-mono text-red-200 whitespace-pre-wrap break-words"
                    >
                      {musicError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {MUSIC_VIBE_MODES.map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => handleSelectMusicVibe(mode.id)}
                          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            musicVibe === mode.id
                              ? "border-violet-500 bg-violet-600/20 text-white"
                              : "border-violet-950/80 bg-[#09070F] text-slate-400 hover:text-white"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={audioStudio.musicDucking}
                        onChange={(e) =>
                          setAudioStudio((p) => ({ ...p, musicDucking: e.target.checked }))
                        }
                        className="h-3.5 w-3.5 accent-violet-500"
                      />
                      Auto-duck on voice
                    </label>
                  </div>

                  <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMusicFilename("");
                        setMusicFile(null);
                        if (auditionId) stopAudition();
                      }}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                        !musicFile && !musicFilename
                          ? "border-violet-500 bg-violet-600/15 text-white"
                          : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                      }`}
                    >
                      <div>
                        <div className="font-semibold">No Music</div>
                        <div className="text-[11px] font-mono text-slate-400">Original Audio</div>
                      </div>
                    </button>

                    {musicTracks.map((track) => {
                      const selected = !musicFile && musicFilename === track.filename;
                      const isAuditioning = auditionId === track.filename;
                      return (
                        <div
                          key={track.filename}
                          className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                            selected
                              ? "border-violet-500 bg-violet-600/15 text-white"
                              : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMusicFilename(track.filename);
                              setMusicFile(null);
                              if (auditionId) stopAudition();
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate font-semibold capitalize">{track.title}</div>
                            <div className="truncate text-[11px] font-mono tabular-nums text-slate-400">
                              MP3 · {formatBytes(track.sizeBytes)}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={isAuditioning ? `Stop ${track.title}` : `Preview ${track.title}`}
                            onClick={() => toggleAuditionTrack(track)}
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs ${
                              isAuditioning
                                ? "border-violet-400 bg-violet-500 text-white"
                                : "border-violet-800/70 bg-[#141022] text-violet-300 hover:text-white"
                            }`}
                          >
                            {isAuditioning ? (
                              <Square className="h-2.5 w-2.5 fill-current" />
                            ) : (
                              <Play className="h-2.5 w-2.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-slate-300 hover:border-violet-600">
                      <Music className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                      <span className="truncate">
                        {musicFile ? musicFile.name : "+ Upload Custom MP3 / WAV…"}
                      </span>
                      <input
                        type="file"
                        accept="audio/*"
                        className="sr-only"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          if (customMusicUrl && customMusicUrl.startsWith("blob:")) {
                            URL.revokeObjectURL(customMusicUrl);
                          }
                          setMusicFile(f);
                          setCustomMusicUrl(f ? URL.createObjectURL(f) : "");
                          if (f) {
                            setMusicFilename("");
                            stopAudition();
                          }
                        }}
                      />
                    </label>
                    {musicFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setMusicFile(null);
                          if (customMusicUrl && customMusicUrl.startsWith("blob:")) {
                            URL.revokeObjectURL(customMusicUrl);
                          }
                          setCustomMusicUrl("");
                          stopAudition();
                        }}
                        className="text-xs text-slate-400 hover:text-white"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {(musicFile || musicFilename) && (
                    <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                      <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                        <span>Music Mix Level</span>
                        <span className="font-mono text-violet-300">
                          {Math.round(audioStudio.musicVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.65}
                        step={0.05}
                        value={audioStudio.musicVolume}
                        onChange={(e) => {
                          const nextVol = Number(e.target.value);
                          setAudioStudio((p) => ({
                            ...p,
                            musicVolume: nextVol,
                          }));
                          if (auditionAudioRef.current) {
                            auditionAudioRef.current.volume = nextVol;
                          }
                        }}
                        className="w-full accent-violet-500"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {panelTab === "color" && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-400">
                      Color Grade Presets
                    </label>
                    <button
                      type="button"
                      onClick={() => setColorGrade(DEFAULT_GRADE)}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {COLOR_GRADE_PRESETS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setColorGrade((prev) => ({ ...prev, preset: g.id }))}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                          colorGrade.preset === g.id
                            ? "border-violet-500 bg-violet-600/15 text-white"
                            : "border-violet-950/80 bg-[#09070F] text-slate-300 hover:border-violet-800"
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${g.swatch}`} />
                        <span className="truncate">{g.title}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                    <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                      <span>Brightness</span>
                      <span className="font-mono text-violet-300">
                        {colorGrade.brightness >= 0 ? "+" : ""}
                        {Math.round(colorGrade.brightness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-0.25}
                      max={0.25}
                      step={0.02}
                      value={colorGrade.brightness}
                      onChange={(e) =>
                        setColorGrade((p) => ({ ...p, brightness: Number(e.target.value) }))
                      }
                      className="w-full accent-violet-500"
                    />
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                    <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                      <span>Contrast</span>
                      <span className="font-mono text-violet-300">
                        {Math.round(colorGrade.contrast * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.45}
                      step={0.05}
                      value={colorGrade.contrast}
                      onChange={(e) =>
                        setColorGrade((p) => ({ ...p, contrast: Number(e.target.value) }))
                      }
                      className="w-full accent-violet-500"
                    />
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-3">
                    <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                      <span>Saturation</span>
                      <span className="font-mono text-violet-300">
                        {Math.round(colorGrade.saturation * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.6}
                      step={0.05}
                      value={colorGrade.saturation}
                      onChange={(e) =>
                        setColorGrade((p) => ({ ...p, saturation: Number(e.target.value) }))
                      }
                      className="w-full accent-violet-500"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between rounded-lg border border-violet-950/80 bg-[#09070F] px-3.5 py-2.5 text-sm cursor-pointer">
                  <span className="text-slate-200">Studio Detail Sharpen</span>
                  <input
                    type="checkbox"
                    checked={colorGrade.sharpen}
                    onChange={(e) =>
                      setColorGrade((p) => ({ ...p, sharpen: e.target.checked }))
                    }
                    className="h-4 w-4 accent-violet-500"
                  />
                </label>

                <div className="space-y-3 border-t border-violet-950/70 pt-4">
                  <div className="text-sm font-semibold text-white">
                    Brand Kit & Channel Watermark
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-xs text-slate-400">Channel Handle Text</label>
                      <input
                        type="text"
                        value={watermark}
                        onChange={(e) => setWatermark(e.target.value)}
                        placeholder="@yourchannel"
                        className="w-full rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs text-slate-400">Brand Logo PNG/JPG</label>
                      <div className="flex items-center gap-2">
                        <label className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-violet-900/70 bg-[#09070F] px-3 py-2 text-xs text-slate-300 hover:border-violet-600">
                          <ImageIcon className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                          <span className="truncate">
                            {logoFile ? logoFile.name : "Upload logo badge…"}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="sr-only"
                            onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                          />
                        </label>
                        {logoFile && (
                          <button
                            type="button"
                            onClick={() => setLogoFile(null)}
                            className="text-xs text-slate-400 hover:text-white"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 text-xs text-slate-400">Overlay Corner</div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {WM_POSITIONS.map((wp) => (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() => setWmPosition(wp.id)}
                          className={`rounded-lg border py-2 text-xs font-medium ${
                            wmPosition === wp.id
                              ? "border-violet-500 bg-violet-600/15 text-white"
                              : "border-violet-950/80 bg-[#09070F] text-slate-300"
                          }`}
                        >
                          {wp.title}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-violet-950/70 pt-4">
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Trimmed duration {formatTime(outSpan)} ({getFormatAspectLabel(format)})
              </span>
              <button
                type="button"
                disabled={rendering || end - start < 0.5}
                onClick={handleRender}
                className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-50"
              >
                {rendering && <Loader2 className="h-4 w-4 animate-spin" />}
                {rendering
                  ? renderPct > 0
                    ? `Rendering ${renderPct}%`
                    : renderStatus || "Rendering…"
                  : `Render ${getFormatAspectLabel(format)} MP4`}
              </button>
            </div>
          </div>

          {/* AI Hook & Social Copy Generator */}
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Social Copy & Opening Hooks
                </h2>
                <p className="text-xs text-slate-400">
                  Generate alternate scroll-stopping hooks and apply any hook straight to your video banner
                </p>
              </div>
              <button
                type="button"
                disabled={repurposeLoading}
                onClick={generateRepurpose}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 bg-[#09070F] px-3.5 py-2 text-xs font-semibold text-violet-300 hover:bg-[#181428] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {repurposeLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {repurposeLoading ? "Writing…" : "Generate Hooks"}
              </button>
            </div>

            {clip.socialCaption && !repurpose && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-violet-950/80 bg-[#09070F] p-3 text-sm text-slate-300">
                <span>{clip.socialCaption}</span>
                <button
                  type="button"
                  aria-label="Copy social caption"
                  onClick={() => copyText("base", clip.socialCaption)}
                  className="text-slate-400 hover:text-white shrink-0"
                >
                  {copiedIdx === "base" ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            )}

            {repurpose && (
              <div className="space-y-3 pt-1">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-400">
                    Alternative Opening Hooks
                  </div>
                  {repurpose.hooks.map((h, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2 text-sm text-slate-200"
                    >
                      <span className="flex-1">{h}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setHookBanner((p) => ({
                            ...p,
                            enabled: true,
                            text: String(h || "").toUpperCase(),
                          }));
                          setPanelTab("hooks");
                        }}
                        className="rounded px-2 py-1 text-[11px] font-semibold text-violet-300 hover:bg-violet-900/40 whitespace-nowrap shrink-0"
                      >
                        Use Banner
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(`hook_${i}`, h)}
                        className="text-slate-400 hover:text-white shrink-0"
                      >
                        {copiedIdx === `hook_${i}` ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-400">
                    YouTube Shorts Title & Post
                  </div>
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-violet-950/80 bg-[#09070F] p-3 text-sm text-slate-200">
                    <div className="space-y-1">
                      <div className="font-semibold text-white">{repurpose.shortsTitle}</div>
                      <div className="text-xs leading-relaxed text-slate-400">
                        {repurpose.socialPost}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText("post", `${repurpose.shortsTitle}\n\n${repurpose.socialPost}`)
                      }
                      className="text-slate-400 hover:text-white shrink-0"
                    >
                      {copiedIdx === "post" ? (
                        <Check className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
