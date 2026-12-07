import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Crosshair,
  Download,
  Film,
  Flame,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  Wand2,
  Waves,
  Zap,
} from "lucide-react";
import type {
  ClipCaptionLine,
  ClipItem,
  ExportFormat,
  ExportRecord,
  Gta6EditStyleId,
  MusicTrackItem,
  PhonkMixConfig,
  SocialFramingPreset,
  TimelineCaptionConfig,
  TimelineCaptionStyleId,
  TimelineTransitionMarker,
  TimelineTransitionType,
  VideoProject,
} from "../types";
import { api, apiUrl, formatFriendlyYoutubeError, handleDownloadClip } from "../lib/api";
import {
  BUILT_IN_PHONK_PRESETS,
  findMatchingSavedTrack,
} from "../lib/phonkPresets";

interface DualTrackTimelineEditorProps {
  project: VideoProject;
  videoUrl: string;
  videoBlob: Blob | null;
  cachedMediaId: string | null;
  onMediaCached: (projectId: string, mediaId: string) => void;
  activeClipId: string | null;
  onSelectClipId: (clipId: string) => void;
  musicTracks: MusicTrackItem[];
  onMusicTracksUpdated?: (tracks: MusicTrackItem[]) => void;
  mixConfig: PhonkMixConfig;
  onChangeMixConfig: (next: PhonkMixConfig) => void;
  onClipUpdated: (clip: ClipItem) => void;
  onExportSaved: (record: ExportRecord) => void;
  onNotify: (msg: string, kind?: "ok" | "error") => void;
  batchFormat: ExportFormat;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const CAPTION_STYLE_OPTIONS: Array<{
  id: TimelineCaptionStyleId;
  label: string;
}> = [
  { id: "bold_white", label: "Bold White + Black Outline" },
  { id: "yellow_viral", label: "Yellow Viral Style" },
  { id: "neon_purple", label: "Neon Purple Glow" },
];

const TRANSITION_OPTIONS: Array<{
  id: TimelineTransitionType;
  label: string;
  shortLabel: string;
}> = [
  { id: "fade", label: "Fade In/Out", shortLabel: "Fade" },
  { id: "flash", label: "Beat Drop White Flash", shortLabel: "White Flash" },
  { id: "zoom", label: "Zoom Punch (Scale In)", shortLabel: "Zoom Punch" },
  { id: "glitch", label: "Glitch / RGB Shake", shortLabel: "Glitch" },
  { id: "slide", label: "Slide Left", shortLabel: "Slide Left" },
  { id: "crossfade", label: "Cross Dissolve (xfade)", shortLabel: "Dissolve" },
];

const GTA6_EDIT_STYLES: Array<{
  id: Gta6EditStyleId;
  label: string;
  tag: string;
  desc: string;
}> = [
  { id: "none", label: "Standard", tag: "Raw", desc: "Original video color & speed" },
  {
    id: "vice_city_neon",
    label: "Vice City Neon Night",
    tag: "Neon + Flash",
    desc: "Magenta/cyan boost, Neon Purple captions, Flash + Zoom",
  },
  {
    id: "aggressive_montagem",
    label: "Aggressive Montagem Action",
    tag: "Action FX",
    desc: "Beat Flash + RGB Glitch shake, Yellow Viral captions",
  },
  {
    id: "slowmo_drift",
    label: "Slow-Mo Supercar Drift",
    tag: "0.85x + Bass",
    desc: "0.85x slow-mo ramp, Fade In/Out, Phonk bass boost",
  },
  {
    id: "dark_aura",
    label: "Lucia & Jason Dark Aura",
    tag: "Vignette",
    desc: "Moody dark vignette, crisp contrast & centered white captions",
  },
];

const SOCIAL_FRAMING_PRESETS: Array<{
  id: SocialFramingPreset;
  label: string;
  platform: string;
}> = [
  { id: "1080x1920", label: "1080×1920", platform: "9:16 Reels/Shorts" },
  { id: "1920x1080", label: "1920×1080", platform: "16:9 YouTube" },
  { id: "1080x1080", label: "1080×1080", platform: "1:1 Instagram" },
];

function defaultFramingFromFormat(fmt: ExportFormat): SocialFramingPreset {
  if (fmt === "1080p" || fmt === "1440p" || fmt === "720p") return "1920x1080";
  if (fmt === "square") return "1080x1080";
  return "1080x1920";
}

function formatFromFramingPreset(preset: SocialFramingPreset): ExportFormat {
  if (preset === "1920x1080") return "1080p";
  if (preset === "1080x1080") return "square";
  return "shorts";
}

function formatMmSsDec(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.min(9, Math.floor((rem - whole) * 10));
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
}

function parseTimeInput(raw: string): number | null {
  const clean = String(raw || "").trim();
  if (!clean) return null;
  if (/^\d+(\.\d+)?$/.test(clean)) {
    const val = Number(clean);
    return Number.isFinite(val) ? val : null;
  }
  const parts = clean.split(":");
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s) && m >= 0 && s >= 0) {
      return m * 60 + s;
    }
  }
  return null;
}

function computePhonkPositionAtClipTime(
  clipElapsed: number,
  phonkOffset: number,
  phonkStart: number,
  phonkEnd: number,
  loopTrack: boolean
): { time: number; active: boolean } {
  const winStart = Math.max(0, phonkStart);
  const winEnd = Math.max(winStart + 0.4, phonkEnd);
  const winLen = winEnd - winStart;
  const rawPos = Math.max(winStart, phonkOffset) + Math.max(0, clipElapsed);
  if (rawPos <= winEnd) {
    return { time: rawPos, active: true };
  }
  if (!loopTrack) {
    return { time: winEnd, active: false };
  }
  const overflow = rawPos - winEnd;
  return { time: winStart + (overflow % winLen), active: true };
}

function TimeCodeField({
  label,
  value,
  min,
  max,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(() => formatMmSsDec(value));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) {
      setDraft(formatMmSsDec(value));
    }
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const parsed = parseTimeInput(draft);
    if (parsed === null) {
      setDraft(formatMmSsDec(value));
      return;
    }
    const clamped = Number(Math.max(min, Math.min(max, parsed)).toFixed(1));
    onCommit(clamped);
    setDraft(formatMmSsDec(clamped));
  };

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-medium text-slate-400">{label}</span>
      <input
        type="text"
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.currentTarget as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            setEditing(false);
            setDraft(formatMmSsDec(value));
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        className="w-24 rounded-md border border-violet-900/70 bg-[#09070F] px-2 py-1 font-mono text-xs tabular-nums text-white focus:border-violet-500 focus:outline-none"
      />
    </label>
  );
}

export default function DualTrackTimelineEditor({
  project,
  videoUrl,
  videoBlob,
  cachedMediaId,
  onMediaCached,
  activeClipId,
  onSelectClipId,
  musicTracks,
  onMusicTracksUpdated,
  mixConfig,
  onChangeMixConfig,
  onClipUpdated,
  onExportSaved,
  onNotify,
  batchFormat,
  containerRef,
}: DualTrackTimelineEditorProps) {
  const editingClip = useMemo(() => {
    if (project.clips.length === 0) return null;
    return project.clips.find((c) => c.id === activeClipId) ?? project.clips[0];
  }, [project.clips, activeClipId]);

  const selectedTrack = useMemo(
    () =>
      mixConfig.musicFilename
        ? musicTracks.find((t) => t.filename === mixConfig.musicFilename) || null
        : null,
    [musicTracks, mixConfig.musicFilename]
  );

  const totalVideoDuration = Math.max(1, Number(project.duration || 30));

  const [videoStart, setVideoStart] = useState<number>(() =>
    editingClip ? Math.max(0, editingClip.start) : 0
  );
  const [videoEnd, setVideoEnd] = useState<number>(() =>
    editingClip
      ? Math.min(totalVideoDuration, Math.max(editingClip.start + 0.6, editingClip.end))
      : Math.min(totalVideoDuration, 15)
  );
  const [splitPoints, setSplitPoints] = useState<number[]>(() => editingClip?.splitPoints || []);

  const [phonkPeaks, setPhonkPeaks] = useState<number[]>([]);
  const [decodedPhonkDuration, setDecodedPhonkDuration] = useState<number>(0);
  const totalPhonkDuration = Math.max(
    1,
    Number(selectedTrack?.duration || decodedPhonkDuration || 45)
  );

  const [phonkStart, setPhonkStart] = useState<number>(0);
  const [phonkEnd, setPhonkEnd] = useState<number>(totalPhonkDuration);
  const [phonkOffset, setPhonkOffset] = useState<number>(0);
  const [loopTrack, setLoopTrack] = useState<boolean>(mixConfig.loopSyncFade);
  const [fadeOut, setFadeOut] = useState<boolean>(mixConfig.loopSyncFade);
  const [presetLoading, setPresetLoading] = useState<boolean>(false);
  const [detectedBeatDropSec, setDetectedBeatDropSec] = useState<number | null>(null);
  const [detectingBeat, setDetectingBeat] = useState<boolean>(false);

  // GTA 6 Edit Style & Social Framing + Safe-Zone Guide
  const [editStyle, setEditStyle] = useState<Gta6EditStyleId>(
    () => editingClip?.editStyle ?? mixConfig.editStyle ?? "none"
  );
  const [framingPreset, setFramingPreset] = useState<SocialFramingPreset>(
    () => editingClip?.framingPreset ?? mixConfig.framingPreset ?? defaultFramingFromFormat(batchFormat)
  );
  const [showSafeZone, setShowSafeZone] = useState<boolean>(
    () => Boolean(mixConfig.showSafeZone)
  );

  // Track 3: Captions
  const [captions, setCaptions] = useState<ClipCaptionLine[]>(() => editingClip?.captions || []);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(
    () => editingClip?.captions?.[0]?.id ?? null
  );
  const [captionConfig, setCaptionConfig] = useState<TimelineCaptionConfig>(
    () =>
      editingClip?.timelineCaptionConfig ?? {
        style: "bold_white",
        position: "bottom",
        fontSize: "lg",
      }
  );

  // Track 4: Transitions
  const [transitions, setTransitions] = useState<TimelineTransitionMarker[]>(
    () => editingClip?.transitions || []
  );
  const [selectedTransitionId, setSelectedTransitionId] = useState<string | null>(
    () => editingClip?.transitions?.[0]?.id ?? null
  );
  const [newTransitionType, setNewTransitionType] = useState<TimelineTransitionType>("flash");
  const [newTransitionDur, setNewTransitionDur] = useState<number>(0.5);

  const [videoThumbs, setVideoThumbs] = useState<string[]>([]);
  const [playheadPos, setPlayheadPos] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<"timeline" | "rendered">("timeline");
  const [rendering, setRendering] = useState<boolean>(false);
  const [lastRenderedUrl, setLastRenderedUrl] = useState<string>("");
  const [lastRenderedFilename, setLastRenderedFilename] = useState<string>("");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const track1BarRef = useRef<HTMLDivElement | null>(null);
  const track2BarRef = useRef<HTMLDivElement | null>(null);
  const track3BarRef = useRef<HTMLDivElement | null>(null);
  const track4BarRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const dragRef = useRef<{
    type:
      | "v-start"
      | "v-end"
      | "v-move"
      | "p-start"
      | "p-end"
      | "p-offset"
      | "c-start"
      | "c-end"
      | "c-move"
      | "t-move"
      | null;
    targetId?: string;
    startX: number;
    initStart: number;
    initEnd: number;
    initOffset: number;
  }>({
    type: null,
    startX: 0,
    initStart: 0,
    initEnd: 0,
    initOffset: 0,
  });

  const clipDuration = Math.max(0.6, Number((videoEnd - videoStart).toFixed(2)));

  // Sync all 4 tracks when switching selected clip
  useEffect(() => {
    setIsPlaying(false);
    setPlayheadPos(0);
    if (videoRef.current) videoRef.current.pause();
    if (audioRef.current) audioRef.current.pause();

    if (editingClip) {
      const s = Math.max(0, Math.min(totalVideoDuration - 0.6, editingClip.start));
      const e = Math.min(totalVideoDuration, Math.max(s + 0.6, editingClip.end));
      setVideoStart(Number(s.toFixed(1)));
      setVideoEnd(Number(e.toFixed(1)));
      setSplitPoints(Array.isArray(editingClip.splitPoints) ? editingClip.splitPoints : []);
      setLoopTrack(editingClip.loopTrack ?? mixConfig.loopSyncFade);
      setFadeOut(editingClip.fadeOut ?? mixConfig.loopSyncFade);

      const loadedCaptions = Array.isArray(editingClip.captions) ? editingClip.captions : [];
      setCaptions(loadedCaptions);
      setSelectedCaptionId(loadedCaptions[0]?.id ?? null);
      setCaptionConfig(
        editingClip.timelineCaptionConfig ?? {
          style: "bold_white",
          position: "bottom",
          fontSize: "lg",
        }
      );

      const loadedTransitions = Array.isArray(editingClip.transitions)
        ? editingClip.transitions
        : [];
      setTransitions(loadedTransitions);
      setSelectedTransitionId(loadedTransitions[0]?.id ?? null);
      if (editingClip.editStyle) {
        setEditStyle(editingClip.editStyle);
      }
      if (editingClip.framingPreset) {
        setFramingPreset(editingClip.framingPreset);
      }

      if (editingClip.exportFileUrl) {
        setLastRenderedUrl(editingClip.exportFileUrl);
        setLastRenderedFilename(editingClip.exportFilename || "");
      } else {
        setLastRenderedUrl("");
        setLastRenderedFilename("");
      }
      setPreviewMode("timeline");
    }
  }, [editingClip?.id, totalVideoDuration]);

  // Sync Track 2 trim & offset when switching Phonk track or clip
  useEffect(() => {
    const dur = Math.max(1, Number(selectedTrack?.duration || decodedPhonkDuration || 45));
    const clipMatchesTrack =
      editingClip &&
      selectedTrack &&
      editingClip.mixedMusicFilename === selectedTrack.filename;
    const nextStart =
      clipMatchesTrack && editingClip?.phonkStart !== undefined
        ? Math.max(0, Math.min(dur - 0.5, editingClip.phonkStart))
        : 0;
    const nextEnd =
      clipMatchesTrack && editingClip?.phonkEnd && editingClip.phonkEnd > nextStart + 0.4
        ? Math.min(dur, editingClip.phonkEnd)
        : dur;
    const nextOffset =
      clipMatchesTrack && editingClip?.phonkOffset !== undefined
        ? Math.max(nextStart, Math.min(nextEnd - 0.2, editingClip.phonkOffset))
        : nextStart;
    setPhonkStart(Number(nextStart.toFixed(1)));
    setPhonkEnd(Number(nextEnd.toFixed(1)));
    setPhonkOffset(Number(nextOffset.toFixed(1)));
    setPlayheadPos(0);
  }, [selectedTrack?.filename, selectedTrack?.duration, decodedPhonkDuration, editingClip?.id]);

  // Decode real waveform peaks + sub-bass (<140Hz) beat-drop anchor for the selected Phonk MP3 track
  useEffect(() => {
    let cancelled = false;
    setDetectedBeatDropSec(null);
    if (!selectedTrack?.url) {
      setPhonkPeaks([]);
      setDecodedPhonkDuration(0);
      return;
    }

    const fallbackBars = Array.from({ length: 110 }, (_, idx) => {
      const seed = (idx * 17 + selectedTrack.filename.length * 13) % 100;
      return 0.22 + (seed / 100) * 0.72;
    });
    setPhonkPeaks(fallbackBars);

    (async () => {
      try {
        const res = await fetch(apiUrl(selectedTrack.url));
        if (!res.ok || cancelled) return;
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        void ctx.close().catch(() => {});
        if (cancelled) return;
        if (decoded.duration > 0) {
          setDecodedPhonkDuration(Number(decoded.duration.toFixed(2)));
        }
        const ch = decoded.getChannelData(0);
        const bars = 110;
        const step = Math.max(1, Math.floor(ch.length / bars));
        const peaks: number[] = [];
        for (let i = 0; i < bars; i++) {
          let peak = 0;
          const startIdx = i * step;
          const stride = Math.max(1, Math.floor(step / 40));
          for (let j = startIdx; j < Math.min(ch.length, startIdx + step); j += stride) {
            const amp = Math.abs(ch[j]);
            if (amp > peak) peak = amp;
          }
          peaks.push(Math.max(0.08, Math.min(1, peak)));
        }
        if (!cancelled) setPhonkPeaks(peaks);

        // Run <140Hz low-pass OfflineAudioContext envelope scan to pinpoint the heavy 808 beat drop
        try {
          const OfflineCtx =
            window.OfflineAudioContext ||
            (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
              .webkitOfflineAudioContext;
          if (OfflineCtx && decoded.duration > 1.5) {
            const scanSec = Math.min(decoded.duration, 45);
            const targetRate = 8000;
            const frameCount = Math.floor(scanSec * targetRate);
            const offCtx = new OfflineCtx(1, frameCount, targetRate);
            const src = offCtx.createBufferSource();
            src.buffer = decoded;
            const lowpass = offCtx.createBiquadFilter();
            lowpass.type = "lowpass";
            lowpass.frequency.value = 140;
            lowpass.Q.value = 0.9;
            src.connect(lowpass);
            lowpass.connect(offCtx.destination);
            src.start(0);
            const rendered = await offCtx.startRendering();
            if (cancelled) return;
            const bass = rendered.getChannelData(0);
            const winSamples = Math.floor(0.18 * targetRate);
            const numWindows = Math.floor(bass.length / winSamples);
            const rmsArr: number[] = [];
            for (let w = 0; w < numWindows; w++) {
              let sumSq = 0;
              const base = w * winSamples;
              for (let k = 0; k < winSamples; k++) {
                const s = bass[base + k];
                sumSq += s * s;
              }
              rmsArr.push(Math.sqrt(sumSq / Math.max(1, winSamples)));
            }
            const minWin = Math.max(4, Math.floor(0.8 / 0.18));
            let bestIdx = minWin;
            let bestScore = -1;
            for (let w = minWin; w < rmsArr.length - 2; w++) {
              const prevAvg =
                (rmsArr[w - 4] + rmsArr[w - 3] + rmsArr[w - 2] + rmsArr[w - 1]) / 4;
              const onset = Math.max(0, rmsArr[w] - prevAvg);
              const score = rmsArr[w] * 0.65 + onset * 1.1;
              if (score > bestScore) {
                bestScore = score;
                bestIdx = w;
              }
            }
            const dropSec = Number((bestIdx * 0.18).toFixed(1));
            if (!cancelled) {
              setDetectedBeatDropSec(dropSec);
            }
          }
        } catch {
          // Server FFmpeg detect-beat endpoint acts as fallback on button click
        }
      } catch {
        // Keep fallback waveform bars smoothly
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedTrack?.url, selectedTrack?.filename]);

  // Lazily capture thumbnail filmstrip frames from the source video for Track 1
  useEffect(() => {
    let cancelled = false;
    setVideoThumbs([]);
    if (!videoUrl) return;

    const thumbVideo = document.createElement("video");
    thumbVideo.crossOrigin = "anonymous";
    thumbVideo.muted = true;
    thumbVideo.playsInline = true;
    thumbVideo.preload = "metadata";
    thumbVideo.src = videoUrl;

    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");

    const captureThumbs = async () => {
      if (!ctx || cancelled) return;
      const dur =
        Number.isFinite(thumbVideo.duration) && thumbVideo.duration > 0
          ? thumbVideo.duration
          : totalVideoDuration;
      const count = 9;
      const frames: string[] = [];
      for (let i = 0; i < count; i++) {
        if (cancelled) return;
        const targetTime = Math.min(dur - 0.1, ((i + 0.5) / count) * dur);
        try {
          await new Promise<void>((resolve) => {
            const timeout = window.setTimeout(resolve, 750);
            const onSeeked = () => {
              window.clearTimeout(timeout);
              thumbVideo.removeEventListener("seeked", onSeeked);
              resolve();
            };
            thumbVideo.addEventListener("seeked", onSeeked, { once: true });
            thumbVideo.currentTime = Math.max(0, targetTime);
          });
          ctx.drawImage(thumbVideo, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL("image/jpeg", 0.55));
        } catch {
          break;
        }
      }
      if (!cancelled && frames.length > 0) {
        setVideoThumbs(frames);
      }
      thumbVideo.src = "";
    };

    thumbVideo.addEventListener(
      "loadedmetadata",
      () => {
        void captureThumbs();
      },
      { once: true }
    );

    return () => {
      cancelled = true;
      thumbVideo.src = "";
    };
  }, [videoUrl, totalVideoDuration]);

  // Apply live audio volumes & GTA 6 slow-mo playback rate during playback / slider adjustments
  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      if (previewMode === "rendered") {
        v.muted = false;
        v.volume = 1;
        v.playbackRate = 1.0;
      } else {
        v.muted = mixConfig.muteOriginal || mixConfig.originalVolume <= 0.01;
        v.volume = Math.max(0, Math.min(1, mixConfig.originalVolume));
        v.playbackRate = editStyle === "slowmo_drift" ? 0.85 : 1.0;
      }
    }
    const a = audioRef.current;
    if (a) {
      a.volume = Math.max(0, Math.min(1, mixConfig.phonkVolume));
      a.playbackRate =
        mixConfig.musicVibe === "slowed_reverb"
          ? 0.85
          : mixConfig.musicVibe === "sped_up"
          ? 1.15
          : 1.0;
    }
  }, [
    previewMode,
    editStyle,
    mixConfig.muteOriginal,
    mixConfig.originalVolume,
    mixConfig.phonkVolume,
    mixConfig.musicVibe,
  ]);

  const stopPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    videoRef.current?.pause();
    audioRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const seekBothToClipTime = useCallback(
    (relTime: number) => {
      const clampedRel = Math.max(0, Math.min(clipDuration, relTime));
      setPlayheadPos(clampedRel);

      const v = videoRef.current;
      if (v) {
        v.currentTime =
          previewMode === "rendered" ? clampedRel : videoStart + clampedRel;
      }

      const a = audioRef.current;
      if (a && previewMode === "timeline" && selectedTrack) {
        const pState = computePhonkPositionAtClipTime(
          clampedRel,
          phonkOffset,
          phonkStart,
          phonkEnd,
          loopTrack
        );
        if (Math.abs(a.currentTime - pState.time) > 0.12) {
          a.currentTime = Math.max(0, Math.min(totalPhonkDuration, pState.time));
        }
      }
    },
    [
      clipDuration,
      previewMode,
      videoStart,
      selectedTrack,
      phonkOffset,
      phonkStart,
      phonkEnd,
      loopTrack,
      totalPhonkDuration,
    ]
  );

  // Synchronized Live Playhead animation loop (Video Track 1 + Phonk Track 2 + Live Captions + Live Transitions)
  useEffect(() => {
    if (!isPlaying) return;

    const tick = () => {
      const v = videoRef.current;
      const a = audioRef.current;
      if (!v) {
        setIsPlaying(false);
        return;
      }

      const rawRel =
        previewMode === "rendered" ? v.currentTime : v.currentTime - videoStart;

      if (rawRel >= clipDuration - 0.02 || v.ended) {
        v.pause();
        a?.pause();
        setPlayheadPos(0);
        if (v) v.currentTime = previewMode === "rendered" ? 0 : videoStart;
        setIsPlaying(false);
        return;
      }

      const clampedRel = Math.max(0, Math.min(clipDuration, rawRel));
      setPlayheadPos(clampedRel);

      if (a && previewMode === "timeline" && selectedTrack) {
        const pState = computePhonkPositionAtClipTime(
          clampedRel,
          phonkOffset,
          phonkStart,
          phonkEnd,
          loopTrack
        );

        if (!pState.active) {
          if (!a.paused) a.pause();
        } else {
          if (a.paused) {
            a.currentTime = pState.time;
            void a.play().catch(() => {});
          } else if (Math.abs(a.currentTime - pState.time) > 0.28) {
            a.currentTime = pState.time;
          }

          const remaining = clipDuration - clampedRel;
          const fadeGain =
            fadeOut && remaining < 0.5 ? Math.max(0, remaining / 0.5) : 1;
          a.volume = Math.max(0, Math.min(1, mixConfig.phonkVolume * fadeGain));
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    isPlaying,
    previewMode,
    videoStart,
    clipDuration,
    selectedTrack,
    phonkOffset,
    phonkStart,
    phonkEnd,
    loopTrack,
    fadeOut,
    mixConfig.phonkVolume,
  ]);

  const togglePlaySynced = async () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v) return;

    if (isPlaying) {
      stopPlayback();
      return;
    }

    const startRel = playheadPos >= clipDuration - 0.1 ? 0 : playheadPos;
    v.currentTime = previewMode === "rendered" ? startRel : videoStart + startRel;
    if (previewMode === "timeline") {
      v.muted = mixConfig.muteOriginal || mixConfig.originalVolume <= 0.01;
      v.volume = Math.max(0, Math.min(1, mixConfig.originalVolume));
      v.playbackRate = editStyle === "slowmo_drift" ? 0.85 : 1.0;
    } else {
      v.muted = false;
      v.volume = 1;
      v.playbackRate = 1.0;
    }

    try {
      await v.play();
      if (a && previewMode === "timeline" && selectedTrack) {
        const pState = computePhonkPositionAtClipTime(
          startRel,
          phonkOffset,
          phonkStart,
          phonkEnd,
          loopTrack
        );
        if (pState.active) {
          a.currentTime = Math.max(0, Math.min(totalPhonkDuration, pState.time));
          a.volume = Math.max(0, Math.min(1, mixConfig.phonkVolume));
          a.playbackRate =
            mixConfig.musicVibe === "slowed_reverb"
              ? 0.85
              : mixConfig.musicVibe === "sped_up"
              ? 1.15
              : 1.0;
          await a.play().catch(() => {});
        }
      }
      setIsPlaying(true);
    } catch {
      onNotify("Click Play again or ensure a video preview stream is loaded.", "error");
    }
  };

  // Global pointer drag handler across all 4 timeline tracks
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag.type) return;

      if (drag.type === "v-start" || drag.type === "v-end" || drag.type === "v-move") {
        const bar = track1BarRef.current;
        if (!bar) return;
        const rect = bar.getBoundingClientRect();
        const deltaSec = ((e.clientX - drag.startX) / Math.max(1, rect.width)) * totalVideoDuration;
        if (drag.type === "v-start") {
          const next = Math.max(0, Math.min(drag.initEnd - 0.6, drag.initStart + deltaSec));
          setVideoStart(Number(next.toFixed(1)));
          setPreviewMode("timeline");
        } else if (drag.type === "v-end") {
          const next = Math.min(
            totalVideoDuration,
            Math.max(drag.initStart + 0.6, drag.initEnd + deltaSec)
          );
          setVideoEnd(Number(next.toFixed(1)));
          setPreviewMode("timeline");
        } else if (drag.type === "v-move") {
          const span = drag.initEnd - drag.initStart;
          const nextStart = Math.max(
            0,
            Math.min(totalVideoDuration - span, drag.initStart + deltaSec)
          );
          setVideoStart(Number(nextStart.toFixed(1)));
          setVideoEnd(Number((nextStart + span).toFixed(1)));
          setPreviewMode("timeline");
        }
      } else if (drag.type === "p-start" || drag.type === "p-end" || drag.type === "p-offset") {
        const bar = track2BarRef.current;
        if (!bar) return;
        const rect = bar.getBoundingClientRect();
        const deltaSec = ((e.clientX - drag.startX) / Math.max(1, rect.width)) * totalPhonkDuration;
        if (drag.type === "p-start") {
          const nextStart = Math.max(0, Math.min(drag.initEnd - 0.5, drag.initStart + deltaSec));
          setPhonkStart(Number(nextStart.toFixed(1)));
          if (phonkOffset < nextStart) setPhonkOffset(Number(nextStart.toFixed(1)));
          setPreviewMode("timeline");
        } else if (drag.type === "p-end") {
          const nextEnd = Math.min(
            totalPhonkDuration,
            Math.max(drag.initStart + 0.5, drag.initEnd + deltaSec)
          );
          setPhonkEnd(Number(nextEnd.toFixed(1)));
          if (phonkOffset >= nextEnd - 0.2) {
            setPhonkOffset(Number(Math.max(drag.initStart, nextEnd - 0.3).toFixed(1)));
          }
          setPreviewMode("timeline");
        } else if (drag.type === "p-offset") {
          const nextOffset = Math.max(
            drag.initStart,
            Math.min(drag.initEnd - 0.2, drag.initOffset + deltaSec)
          );
          setPhonkOffset(Number(nextOffset.toFixed(1)));
          setPreviewMode("timeline");
        }
      } else if (drag.type === "c-start" || drag.type === "c-end" || drag.type === "c-move") {
        const bar = track3BarRef.current;
        if (!bar || !drag.targetId) return;
        const rect = bar.getBoundingClientRect();
        const deltaSec = ((e.clientX - drag.startX) / Math.max(1, rect.width)) * clipDuration;
        setCaptions((prev) =>
          prev.map((c) => {
            if (c.id !== drag.targetId) return c;
            if (drag.type === "c-start") {
              const ns = Math.max(0, Math.min(drag.initEnd - 0.3, drag.initStart + deltaSec));
              return { ...c, start: Number(ns.toFixed(1)) };
            }
            if (drag.type === "c-end") {
              const ne = Math.min(clipDuration, Math.max(drag.initStart + 0.3, drag.initEnd + deltaSec));
              return { ...c, end: Number(ne.toFixed(1)) };
            }
            const span = drag.initEnd - drag.initStart;
            const ns = Math.max(0, Math.min(clipDuration - span, drag.initStart + deltaSec));
            return {
              ...c,
              start: Number(ns.toFixed(1)),
              end: Number((ns + span).toFixed(1)),
            };
          })
        );
        setPreviewMode("timeline");
      } else if (drag.type === "t-move") {
        const bar = track4BarRef.current;
        if (!bar || !drag.targetId) return;
        const rect = bar.getBoundingClientRect();
        const deltaSec = ((e.clientX - drag.startX) / Math.max(1, rect.width)) * clipDuration;
        setTransitions((prev) =>
          prev.map((tr) => {
            if (tr.id !== drag.targetId) return tr;
            const nt = Math.max(0, Math.min(Math.max(0, clipDuration - 0.15), drag.initStart + deltaSec));
            return { ...tr, time: Number(nt.toFixed(1)) };
          })
        );
        setPreviewMode("timeline");
      }
    };

    const handlePointerUp = () => {
      dragRef.current.type = null;
      dragRef.current.targetId = undefined;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [totalVideoDuration, totalPhonkDuration, phonkOffset, clipDuration]);

  // Track 1: Split clip at playhead
  const handleSplitAtPlayhead = () => {
    const t = Number(playheadPos.toFixed(1));
    if (t <= 0.3 || t >= clipDuration - 0.3) {
      onNotify("Move the playhead inside the clip before splitting.", "error");
      return;
    }
    if (splitPoints.some((s) => Math.abs(s - t) < 0.25)) {
      onNotify("A split cut already exists near this timestamp.", "error");
      return;
    }
    setSplitPoints((prev) => [...prev, t].sort((a, b) => a - b));
    setPreviewMode("timeline");
    onNotify(`Split added at ${formatMmSsDec(t)} — place a transition badge at this cut below`, "ok");
  };

  // Track 3: Add Caption at playhead
  const handleAddCaptionAtPlayhead = () => {
    const startT = Number(Math.max(0, Math.min(clipDuration - 0.6, playheadPos)).toFixed(1));
    const endT = Number(Math.min(clipDuration, startT + 2.2).toFixed(1));
    const newId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextCap: ClipCaptionLine = {
      id: newId,
      start: startT,
      end: endT,
      text: "PHONK DROP",
    };
    setCaptions((prev) => [...prev, nextCap].sort((a, b) => a.start - b.start));
    setSelectedCaptionId(newId);
    setPreviewMode("timeline");
  };

  const handleAutoFillSpeechCaptions = () => {
    const windowWords = project.words.filter(
      (w) => w.end > videoStart && w.start < videoEnd
    );
    if (windowWords.length === 0) {
      onNotify("No transcribed speech words overlap this clip range.", "error");
      return;
    }
    const grouped: ClipCaptionLine[] = [];
    for (let i = 0; i < windowWords.length; i += 4) {
      const chunk = windowWords.slice(i, i + 4);
      const s = Math.max(0, Number((chunk[0].start - videoStart).toFixed(1)));
      const e = Math.min(
        clipDuration,
        Math.max(s + 0.4, Number((chunk[chunk.length - 1].end - videoStart).toFixed(1)))
      );
      grouped.push({
        id: `cap_auto_${Date.now()}_${i}`,
        start: s,
        end: e,
        text: chunk.map((w) => w.text).join(" "),
      });
    }
    setCaptions(grouped);
    setSelectedCaptionId(grouped[0]?.id ?? null);
    setPreviewMode("timeline");
    onNotify(`Populated ${grouped.length} timed caption blocks`, "ok");
  };

  // Track 4: Add Transition at playhead (or specific point)
  const handleAddTransitionAt = (timeVal: number) => {
    const safeT = Number(Math.max(0, Math.min(Math.max(0, clipDuration - 0.15), timeVal)).toFixed(1));
    const newId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextTr: TimelineTransitionMarker = {
      id: newId,
      type: newTransitionType,
      time: safeT,
      duration: Number(Math.max(0.2, Math.min(1.5, newTransitionDur)).toFixed(1)),
    };
    setTransitions((prev) => [...prev, nextTr].sort((a, b) => a.time - b.time));
    setSelectedTransitionId(newId);
    setPreviewMode("timeline");
  };

  // Handle preset selection straight from Track 2
  const handlePickPresetInTrack2 = async (presetId: string) => {
    const preset = BUILT_IN_PHONK_PRESETS.find((p) => p.id === presetId);
    if (!preset || presetLoading) return;
    const saved = findMatchingSavedTrack(preset.title, musicTracks);
    if (saved) {
      onChangeMixConfig({ ...mixConfig, musicFilename: saved.filename });
      onNotify(`Saved in Library (Ready): ${saved.title}`, "ok");
      return;
    }
    setPresetLoading(true);
    try {
      const res = await api.downloadMusic({ queryOrUrl: preset.query });
      onMusicTracksUpdated?.(res.tracks);
      if (res.downloaded[0]) {
        onChangeMixConfig({ ...mixConfig, musicFilename: res.downloaded[0].filename });
        onNotify(`Saved & loaded preset: ${res.downloaded[0].title}`, "ok");
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Failed to load preset MP3.";
      onNotify(formatFriendlyYoutubeError(rawMsg), "error");
    } finally {
      setPresetLoading(false);
    }
  };

  // 1-Click GTA 6 Edit Style Presets (auto-configures captions, transitions, loop & fade)
  const handleSelectGta6Style = (styleId: Gta6EditStyleId) => {
    setEditStyle(styleId);
    onChangeMixConfig({ ...mixConfig, editStyle: styleId });
    setPreviewMode("timeline");

    const now = Date.now();
    if (styleId === "vice_city_neon") {
      setCaptionConfig({ style: "neon_purple", position: "bottom", fontSize: "lg" });
      const midT = Number(Math.max(0.4, clipDuration * 0.45).toFixed(1));
      setTransitions([
        { id: `tr_vc_flash_${now}`, type: "flash", time: 0, duration: 0.4 },
        { id: `tr_vc_zoom_${now}`, type: "zoom", time: midT, duration: 0.6 },
      ]);
      setLoopTrack(true);
      setFadeOut(true);
      onNotify("Applied Vice City Neon Night (Neon Purple captions + Flash & Zoom)", "ok");
    } else if (styleId === "aggressive_montagem") {
      setCaptionConfig({ style: "yellow_viral", position: "center", fontSize: "xl" });
      const midT = Number(Math.max(0.4, clipDuration * 0.45).toFixed(1));
      setTransitions([
        { id: `tr_mg_flash_${now}`, type: "flash", time: 0, duration: 0.3 },
        { id: `tr_mg_glitch_${now}`, type: "glitch", time: midT, duration: 0.4 },
      ]);
      setLoopTrack(true);
      setFadeOut(true);
      onNotify("Applied Aggressive Montagem Action (Flash + RGB Glitch + Yellow Viral)", "ok");
    } else if (styleId === "slowmo_drift") {
      setCaptionConfig({ style: "bold_white", position: "bottom", fontSize: "md" });
      const endFade = Number(Math.max(0.3, clipDuration - 0.6).toFixed(1));
      setTransitions([
        { id: `tr_sd_in_${now}`, type: "fade", time: 0, duration: 0.6 },
        { id: `tr_sd_out_${now}`, type: "fade", time: endFade, duration: 0.6 },
      ]);
      setLoopTrack(true);
      setFadeOut(true);
      onNotify("Applied Slow-Mo Supercar Drift (0.85x slow-mo + Fade + Phonk Bass Boost)", "ok");
    } else if (styleId === "dark_aura") {
      setCaptionConfig({ style: "bold_white", position: "center", fontSize: "lg" });
      setTransitions([
        { id: `tr_da_fade_${now}`, type: "fade", time: 0, duration: 0.5 },
      ]);
      setLoopTrack(true);
      setFadeOut(true);
      onNotify("Applied Lucia & Jason Dark Aura (Vignette film look + White Outline captions)", "ok");
    } else {
      onNotify("Reset to Standard Studio look", "ok");
    }
  };

  // Auto-Align Phonk Beat Drop (sub-bass <140Hz peak drop + snap Flash transition)
  const handleAutoAlignBeatDrop = async () => {
    if (!selectedTrack || detectingBeat) return;
    setDetectingBeat(true);
    try {
      let dropSec = detectedBeatDropSec;
      if (dropSec === null || dropSec <= 0) {
        const res = await api.detectPhonkBeatDrop(selectedTrack.filename);
        dropSec = res.dropTime;
        setDetectedBeatDropSec(dropSec);
      }
      const clampedBeat = Number(
        Math.max(phonkStart, Math.min(Math.max(phonkStart, phonkEnd - 0.5), dropSec)).toFixed(1)
      );
      setPhonkOffset(clampedBeat);
      setPreviewMode("timeline");

      // Ensure a Beat Drop White Flash snaps onto the first split cut or clip start (0s)
      const anchorTime = splitPoints.length > 0 ? splitPoints[0] : 0;
      const hasNearFlash = transitions.some(
        (tr) => tr.type === "flash" && Math.abs(tr.time - anchorTime) <= 0.35
      );
      if (!hasNearFlash) {
        const flashId = `tr_beat_${Date.now()}`;
        setTransitions((prev) =>
          [
            ...prev,
            { id: flashId, type: "flash" as const, time: anchorTime, duration: 0.3 },
          ].sort((a, b) => a.time - b.time)
        );
        setSelectedTransitionId(flashId);
      }

      seekBothToClipTime(anchorTime);
      onNotify(
        `Auto-Aligned Beat Drop to ${formatMmSsDec(clampedBeat)} (White Flash synced at ${formatMmSsDec(anchorTime)})`,
        "ok"
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not detect beat drop on this track.",
        "error"
      );
    } finally {
      setDetectingBeat(false);
    }
  };

  const hasRenderableEdits = Boolean(
    selectedTrack ||
      captions.length > 0 ||
      transitions.length > 0 ||
      editStyle !== "none" ||
      framingPreset !== defaultFramingFromFormat(batchFormat)
  );

  const handleRenderTimelineMix = async () => {
    if (!hasRenderableEdits) {
      onNotify(
        "Select a Phonk track, GTA 6 Edit Style, Framing Preset, or add Captions / Transitions first.",
        "error"
      );
      return;
    }
    if (rendering) return;
    stopPlayback();
    setRendering(true);
    try {
      let activeMediaId = cachedMediaId || project.serverMediaId || "";
      if (!activeMediaId && videoBlob) {
        const cached = await api.cacheMedia(videoBlob, project.name);
        activeMediaId = cached.mediaId;
        onMediaCached(project.id, activeMediaId);
      }

      const targetClip: ClipItem = editingClip ?? {
        id: `timeline_clip_${Date.now()}`,
        title: `${project.name.replace(/\.[^.]+$/, "")} Timeline Mix`,
        summary: "4-track timeline render",
        socialCaption: "",
        start: videoStart,
        end: videoEnd,
        duration: clipDuration,
        rank: 1,
        source: "manual",
        createdAt: Date.now(),
      };

      const mappedAspect =
        framingPreset === "1920x1080"
          ? "16:9"
          : framingPreset === "1080x1080"
          ? "1:1"
          : "9:16";

      const res = await api.mixClipPhonk({
        mediaId: activeMediaId || undefined,
        clipId: targetClip.id,
        clipFileUrl: targetClip.exportFileUrl,
        clipFilename: targetClip.exportFilename,
        projectId: project.id,
        projectName: project.name,
        title: targetClip.title,
        start: videoStart,
        end: videoEnd,
        videoStart,
        videoEnd,
        format: formatFromFramingPreset(framingPreset),
        aspectRatio: mappedAspect,
        musicFilename: selectedTrack?.filename || "",
        phonkVolume: selectedTrack ? mixConfig.phonkVolume : 0,
        originalVolume: mixConfig.originalVolume,
        muteOriginal: mixConfig.muteOriginal,
        loopSyncFade: loopTrack && fadeOut,
        loopTrack,
        fadeOut,
        phonkOffset,
        phonkStart,
        phonkEnd,
        musicVibe: mixConfig.musicVibe,
        viralScore: targetClip.viralScore,
        captions,
        captionStyle: captionConfig.style,
        captionPosition: captionConfig.position,
        captionFontSize: captionConfig.fontSize,
        timelineCaptionConfig: captionConfig,
        transitions,
        splitPoints,
        editStyle,
        framingPreset,
        smartCrop: true,
      });

      const cacheBustedUrl = `${res.fileUrl}${res.fileUrl.includes("?") ? "&" : "?"}v=${Date.now()}`;
      setLastRenderedUrl(cacheBustedUrl);
      setLastRenderedFilename(res.filename);
      setPreviewMode("rendered");

      onClipUpdated({
        ...targetClip,
        start: res.start ?? videoStart,
        end: res.end ?? videoEnd,
        duration: Number(((res.end ?? videoEnd) - (res.start ?? videoStart)).toFixed(2)),
        aspectRatio: mappedAspect,
        exportFileUrl: cacheBustedUrl,
        exportFilename: res.filename,
        exportSizeBytes: res.sizeBytes,
        mixedMusicFilename: res.mixedMusicFilename,
        mixedMusicTitle: res.mixedMusicTitle,
        phonkVolume: res.phonkVolume,
        originalVolume: res.originalVolume,
        muteOriginal: res.muteOriginal,
        loopSyncFade: res.loopSyncFade,
        loopTrack,
        fadeOut,
        phonkOffset,
        phonkStart,
        phonkEnd,
        captions,
        transitions,
        timelineCaptionConfig: captionConfig,
        splitPoints,
        editStyle,
        framingPreset,
      });

      if (res.exportRecord) {
        onExportSaved({
          ...res.exportRecord,
          projectId: project.id,
          projectName: project.name,
        });
      }
      onNotify(
        `Rendered ${framingPreset} MP4 (${captions.length} captions, ${transitions.length} fx${
          editStyle !== "none" ? `, ${editStyle}` : ""
        }${res.mixedMusicTitle ? `, ${res.mixedMusicTitle}` : ""})`,
        "ok"
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to export timeline video.",
        "error"
      );
    } finally {
      setRendering(false);
    }
  };

  // Compute live preview effects at playheadPos (for "timeline" live mode)
  const activeCaption = useMemo(() => {
    if (previewMode !== "timeline") return null;
    return (
      captions.find((c) => playheadPos >= c.start && playheadPos <= c.end) || null
    );
  }, [captions, playheadPos, previewMode]);

  const activeTransitionState = useMemo(() => {
    if (previewMode !== "timeline") return null;
    for (const tr of transitions) {
      const endT = tr.time + tr.duration;
      if (playheadPos >= tr.time && playheadPos <= endT) {
        const progress = Math.max(0, Math.min(1, (playheadPos - tr.time) / Math.max(0.1, tr.duration)));
        return { ...tr, progress };
      }
    }
    return null;
  }, [transitions, playheadPos, previewMode]);

  const liveVideoStyle: React.CSSProperties = useMemo(() => {
    const baseFilter =
      previewMode !== "timeline"
        ? ""
        : editStyle === "vice_city_neon"
        ? "saturate(1.42) contrast(1.16) hue-rotate(-8deg)"
        : editStyle === "aggressive_montagem"
        ? "contrast(1.26) saturate(1.25) brightness(1.03)"
        : editStyle === "slowmo_drift"
        ? "contrast(1.1) saturate(1.15)"
        : editStyle === "dark_aura"
        ? "contrast(1.22) brightness(0.9) saturate(0.82)"
        : "";

    const styleObj: React.CSSProperties = baseFilter ? { filter: baseFilter } : {};
    if (!activeTransitionState) return styleObj;

    const { type, progress, time, duration } = activeTransitionState;
    if (type === "zoom") {
      return {
        ...styleObj,
        transform: `scale(${(1 + 0.28 * (1 - progress)).toFixed(3)})`,
      };
    }
    if (type === "fade") {
      if (time <= 0.25) return { ...styleObj, opacity: progress };
      if (time >= clipDuration - duration - 0.25) return { ...styleObj, opacity: 1 - progress };
      return {
        ...styleObj,
        opacity: progress < 0.5 ? 1 - progress * 2 : (progress - 0.5) * 2,
      };
    }
    if (type === "glitch") {
      const dx = Math.sin(progress * 44) * 7;
      const dy = Math.cos(progress * 33) * 3;
      return {
        transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`,
        filter: `${baseFilter ? `${baseFilter} ` : ""}contrast(1.25) saturate(1.65)`.trim(),
      };
    }
    if (type === "slide") {
      return {
        ...styleObj,
        transform: `translateX(${((1 - progress) * 26).toFixed(1)}%)`,
      };
    }
    if (type === "crossfade") {
      return {
        ...styleObj,
        opacity: 0.45 + 0.55 * progress,
        transform: `scale(${(1.04 - 0.04 * progress).toFixed(3)})`,
      };
    }
    return styleObj;
  }, [activeTransitionState, clipDuration, editStyle, previewMode]);

  const selectedCaptionObj = useMemo(
    () => captions.find((c) => c.id === selectedCaptionId) || null,
    [captions, selectedCaptionId]
  );

  const selectedTransitionObj = useMemo(
    () => transitions.find((t) => t.id === selectedTransitionId) || null,
    [transitions, selectedTransitionId]
  );

  const track1StartPct = (videoStart / totalVideoDuration) * 100;
  const track1WidthPct = Math.max(1.5, ((videoEnd - videoStart) / totalVideoDuration) * 100);
  const track1PlayPct = ((videoStart + playheadPos) / totalVideoDuration) * 100;

  const track2StartPct = (phonkStart / totalPhonkDuration) * 100;
  const track2WidthPct = Math.max(1.5, ((phonkEnd - phonkStart) / totalPhonkDuration) * 100);
  const track2OffsetPct = (phonkOffset / totalPhonkDuration) * 100;
  const track2SpanEndSec = Math.min(phonkEnd, phonkOffset + clipDuration);
  const track2SpanWidthPct = Math.max(
    1,
    ((track2SpanEndSec - phonkOffset) / totalPhonkDuration) * 100
  );
  const livePhonkPos = computePhonkPositionAtClipTime(
    playheadPos,
    phonkOffset,
    phonkStart,
    phonkEnd,
    loopTrack
  );
  const track2PlayPct = (livePhonkPos.time / totalPhonkDuration) * 100;
  const clipPlayheadPct = Math.max(0, Math.min(100, (playheadPos / clipDuration) * 100));

  const activePreviewUrl =
    previewMode === "rendered" && lastRenderedUrl ? apiUrl(lastRenderedUrl) : videoUrl;

  const captionSizeClass =
    captionConfig.fontSize === "sm"
      ? "text-xs"
      : captionConfig.fontSize === "lg"
      ? "text-lg"
      : captionConfig.fontSize === "xl"
      ? "text-xl"
      : "text-base";

  const captionPosClass =
    captionConfig.position === "top"
      ? "top-6"
      : captionConfig.position === "center"
      ? "top-1/2 -translate-y-1/2"
      : "bottom-12";

  const captionStyleObj: React.CSSProperties =
    captionConfig.style === "yellow_viral"
      ? {
          color: "#FACC15",
          textShadow:
            "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 4px 10px rgba(0,0,0,0.85)",
        }
      : captionConfig.style === "neon_purple"
      ? {
          color: "#FAF5FF",
          textShadow:
            "0 0 10px #D946EF, 0 0 22px #9333EA, -1.5px -1.5px 0 #3B0764, 1.5px 1.5px 0 #3B0764",
        }
      : {
          color: "#FFFFFF",
          textShadow:
            "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 4px 10px rgba(0,0,0,0.85)",
        };

  return (
    <section
      ref={containerRef}
      className="rounded-xl border border-violet-800/60 bg-[#110E1C] overflow-hidden"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-950/70 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-700/60 bg-violet-600/20 text-violet-300">
            <Sliders className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-display text-sm font-bold text-white">
              4-Track Studio Timeline Editor (Video + Phonk + Captions + Transitions)
            </h2>
            <p className="text-xs text-slate-400">
              Preview captions, beat-drop Phonk sync &amp; transitions live, then burn all 4 tracks into a crisp MP4 with FFmpeg
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.clips.length > 0 && (
            <select
              aria-label="Clip in Timeline Editor"
              value={editingClip?.id || ""}
              onChange={(e) => onSelectClipId(e.target.value)}
              className="max-w-[210px] rounded-lg border border-violet-900/70 bg-[#09070F] px-2.5 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
            >
              {project.clips.map((c, idx) => (
                <option key={c.id} value={c.id}>
                  Clip #{idx + 1}: {c.title} ({formatMmSsDec(c.start)}–{formatMmSsDec(c.end)})
                </option>
              ))}
            </select>
          )}

          {lastRenderedUrl && (
            <div className="inline-flex rounded-lg border border-violet-900/70 bg-[#09070F] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  setPreviewMode("timeline");
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  previewMode === "timeline"
                    ? "bg-violet-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Live 4-Track
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  setPreviewMode("rendered");
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  previewMode === "rendered"
                    ? "bg-violet-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Rendered MP4
              </button>
            </div>
          )}

          {lastRenderedUrl && (
            <button
              type="button"
              onClick={() =>
                void handleDownloadClip(
                  lastRenderedFilename || lastRenderedUrl,
                  lastRenderedFilename || "clipforge-final-render.mp4"
                ).catch((err) =>
                  onNotify(err instanceof Error ? err.message : "Download failed.", "error")
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-1.5 text-xs font-semibold text-violet-100 hover:border-violet-500 hover:text-white whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download MP4
            </button>
          )}

          <button
            type="button"
            disabled={rendering || !hasRenderableEdits}
            onClick={handleRenderTimelineMix}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            {rendering ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Flame className="h-3.5 w-3.5" />
            )}
            {rendering ? "Rendering Final MP4…" : "Export / Render Final Video"}
          </button>
        </div>
      </div>

      {/* Main Editor Body */}
      <div className="p-5 grid gap-5 lg:grid-cols-12 items-start">
        {/* Synced Video + Phonk + Live Captions + Social Ready Framing Preview Player */}
        <div className="lg:col-span-4 space-y-3">
          {/* Social Ready Framing & Safe-Zone Bar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-violet-950/80 bg-[#09070F] p-2">
            <div className="flex items-center gap-1">
              <Maximize2 className="h-3.5 w-3.5 text-violet-400 mr-0.5 shrink-0" />
              {SOCIAL_FRAMING_PRESETS.map((fp) => {
                const active = framingPreset === fp.id;
                return (
                  <button
                    key={fp.id}
                    type="button"
                    title={fp.platform}
                    onClick={() => {
                      setFramingPreset(fp.id);
                      onChangeMixConfig({ ...mixConfig, framingPreset: fp.id });
                      setPreviewMode("timeline");
                    }}
                    className={`rounded-md px-2 py-1 font-mono text-[10px] font-semibold tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-violet-600 text-white"
                        : "bg-[#141022] text-slate-400 hover:text-white"
                    }`}
                  >
                    {fp.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !showSafeZone;
                setShowSafeZone(next);
                onChangeMixConfig({ ...mixConfig, showSafeZone: next });
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showSafeZone
                  ? "border-cyan-500/80 bg-cyan-500/20 text-cyan-200"
                  : "border-violet-900/70 bg-[#141022] text-slate-400 hover:text-white"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              Safe-Zone Guide
            </button>
          </div>

          <div
            className={`relative w-full overflow-hidden rounded-lg border border-violet-900/70 bg-black mx-auto transition-all ${
              framingPreset === "1920x1080"
                ? "aspect-video"
                : framingPreset === "1080x1080"
                ? "aspect-square max-w-[300px]"
                : "aspect-[9/16] max-w-[235px]"
            }`}
          >
            {activePreviewUrl ? (
              <video
                key={`${previewMode}-${activePreviewUrl}`}
                ref={videoRef}
                src={activePreviewUrl}
                playsInline
                preload="auto"
                onClick={togglePlaySynced}
                style={liveVideoStyle}
                className={`h-full w-full cursor-pointer transition-transform duration-75 ${
                  previewMode === "rendered" ? "object-contain" : "object-cover"
                }`}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-slate-400">
                Load or restore a video stream to preview synced 4-track playback.
              </div>
            )}

            {/* Dark Aura vignette preview */}
            {previewMode === "timeline" && editStyle === "dark_aura" && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    "radial-gradient(circle, rgba(0,0,0,0) 42%, rgba(0,0,0,0.68) 100%)",
                }}
              />
            )}

            {/* Live RGB Glitch chromatic overlay */}
            {previewMode === "timeline" && activeTransitionState?.type === "glitch" && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 mix-blend-screen opacity-55"
                style={{
                  background:
                    "repeating-linear-gradient(0deg, rgba(217,70,239,0.22) 0px, rgba(34,211,238,0.22) 3px, transparent 6px)",
                  transform: `translateX(${(Math.sin(activeTransitionState.progress * 50) * 6).toFixed(1)}px)`,
                }}
              />
            )}

            {/* Live Beat Drop White Flash overlay */}
            {previewMode === "timeline" && activeTransitionState?.type === "flash" && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-white"
                style={{
                  opacity: Math.max(0, 0.85 * (1 - activeTransitionState.progress)),
                }}
              />
            )}

            {/* Live Synced Caption Overlay */}
            {previewMode === "timeline" && activeCaption && (
              <div
                className={`pointer-events-none absolute inset-x-4 text-center font-display font-extrabold uppercase leading-tight tracking-wide ${captionPosClass} ${captionSizeClass}`}
                style={captionStyleObj}
              >
                {activeCaption.text}
              </div>
            )}

            {/* Social Safe-Zone Guide Overlay (TikTok / Reels / Shorts UI Zones) */}
            {showSafeZone && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
                {framingPreset === "1080x1920" ? (
                  <>
                    <div className="absolute inset-x-0 top-0 h-[10%] border-b border-dashed border-cyan-400/70 bg-cyan-950/25 flex items-center justify-center">
                      <span className="text-[9px] font-mono uppercase tracking-wider text-cyan-300">
                        Top Status / Header Margin
                      </span>
                    </div>
                    <div className="absolute right-0 top-[30%] bottom-[22%] w-[16%] border-l border-dashed border-cyan-400/70 bg-cyan-950/25 flex flex-col items-center justify-center gap-2">
                      <span className="h-3.5 w-3.5 rounded-full border border-cyan-300/80" />
                      <span className="h-3.5 w-3.5 rounded-full border border-cyan-300/80" />
                      <span className="text-[8px] font-mono text-cyan-300 [writing-mode:vertical-rl]">
                        UI Buttons
                      </span>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-[22%] border-t border-dashed border-cyan-400/70 bg-cyan-950/30 flex items-center justify-center">
                      <span className="text-[9px] font-mono uppercase tracking-wider text-cyan-300">
                        TikTok / Reels Caption Safe Margin
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="absolute inset-3 border border-dashed border-cyan-400/80 rounded-sm flex items-start justify-end p-1.5">
                    <span className="rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">
                      {framingPreset} Safe Margin
                    </span>
                  </div>
                )}
              </div>
            )}

            {selectedTrack?.url && (
              <audio
                ref={audioRef}
                src={apiUrl(selectedTrack.url)}
                preload="auto"
                className="hidden"
              />
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-3 flex items-end justify-between text-xs z-20">
              <div className="font-mono tabular-nums text-white">
                {formatMmSsDec(playheadPos)} / {formatMmSsDec(clipDuration)}
              </div>
              <div className="text-[11px] text-violet-200">
                {previewMode === "rendered"
                  ? "Rendered MP4"
                  : activeTransitionState
                  ? `FX: ${activeTransitionState.type.toUpperCase()}`
                  : `${framingPreset}${editStyle === "slowmo_drift" ? " · 0.85x" : ""}`}
              </div>
            </div>
          </div>

          {/* Transport Bar */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-violet-950/80 bg-[#09070F] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!activePreviewUrl}
                onClick={togglePlaySynced}
                className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isPlaying ? "Pause" : "Play Sync"}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  seekBothToClipTime(0);
                }}
                title="Jump Playhead to Start"
                className="inline-flex items-center justify-center rounded-md border border-violet-900/70 bg-[#141022] p-1.5 text-slate-300 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="text-right font-mono text-[11px] tabular-nums text-slate-300">
              <span>{captions.length} cap</span>
              <span className="mx-1 text-slate-600">·</span>
              <span>{transitions.length} fx</span>
              <span className="mx-1 text-slate-600">·</span>
              <span className="text-violet-300">{clipDuration.toFixed(1)}s</span>
            </div>
          </div>

          {/* Master Playhead Scrubber */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>Unified Playhead</span>
              <span>
                Video {formatMmSsDec(videoStart + playheadPos)}
                {selectedTrack ? ` · Phonk ${formatMmSsDec(livePhonkPos.time)}` : ""}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={clipDuration}
              step={0.05}
              value={Math.min(clipDuration, playheadPos)}
              onChange={(e) => seekBothToClipTime(Number(e.target.value))}
              aria-label="Unified 4-track timeline playhead"
              className="w-full accent-violet-500"
            />
          </div>
        </div>

        {/* 4 Synchronized Horizontal Tracks */}
        <div className="lg:col-span-8 space-y-3.5">
          {/* 1-CLICK GTA 6 EDIT STYLE SELECTOR */}
          <div className="rounded-lg border border-violet-900/70 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-fuchsia-400" />
                <span className="text-xs font-bold text-white">
                  1-Click GTA 6 Edit Style
                </span>
                <span className="text-[11px] text-slate-400">
                  Auto-configures color grade, captions, speed &amp; transitions
                </span>
              </div>
              {editStyle !== "none" && (
                <button
                  type="button"
                  onClick={() => handleSelectGta6Style("none")}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Reset Style
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {GTA6_EDIT_STYLES.map((preset) => {
                const active = editStyle === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectGta6Style(preset.id)}
                    title={preset.desc}
                    className={`flex flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-fuchsia-500 bg-fuchsia-500/20 text-white"
                        : "border-violet-950/80 bg-[#141022] text-slate-300 hover:border-violet-700 hover:text-white"
                    }`}
                  >
                    <span className="text-[11px] font-semibold leading-tight">
                      {preset.label}
                    </span>
                    <span
                      className={`font-mono text-[10px] ${
                        active ? "text-fuchsia-200" : "text-slate-400"
                      }`}
                    >
                      {preset.tag}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TRACK 1: VIDEO LINE */}
          <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-sky-400" />
                <span className="text-xs font-bold text-white">Track 1 · Video Line</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400">
                  Total {formatMmSsDec(totalVideoDuration)}
                </span>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <TimeCodeField
                  label="Start Time"
                  value={videoStart}
                  min={0}
                  max={Math.max(0, videoEnd - 0.6)}
                  onCommit={(val) => {
                    setVideoStart(val);
                    setPreviewMode("timeline");
                  }}
                />
                <TimeCodeField
                  label="End Time"
                  value={videoEnd}
                  min={Math.min(totalVideoDuration, videoStart + 0.6)}
                  max={totalVideoDuration}
                  onCommit={(val) => {
                    setVideoEnd(val);
                    setPreviewMode("timeline");
                  }}
                />
                <button
                  type="button"
                  onClick={handleSplitAtPlayhead}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-700/70 bg-[#141022] px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:border-sky-400 hover:text-white whitespace-nowrap"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  Split at Playhead
                </button>
                {splitPoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSplitPoints([])}
                    className="rounded-md border border-violet-950/80 bg-[#141022] px-2 py-1.5 text-[11px] text-slate-400 hover:text-red-300"
                  >
                    Clear Splits ({splitPoints.length})
                  </button>
                )}
              </div>
            </div>

            <div
              ref={track1BarRef}
              onClick={(e) => {
                if (dragRef.current.type) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const clickedSec =
                  ((e.clientX - rect.left) / Math.max(1, rect.width)) * totalVideoDuration;
                if (clickedSec >= videoStart && clickedSec <= videoEnd) {
                  seekBothToClipTime(clickedSec - videoStart);
                }
              }}
              className="relative h-14 w-full select-none overflow-hidden rounded-lg border border-violet-950/90 bg-[#131020] touch-none"
            >
              {videoThumbs.length > 0 && (
                <div className="absolute inset-0 flex opacity-45 pointer-events-none">
                  {videoThumbs.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt=""
                      className="h-full flex-1 object-cover border-r border-black/30 last:border-r-0"
                    />
                  ))}
                </div>
              )}

              <div className="absolute inset-x-0 bottom-1 h-5 flex items-end gap-px px-1 opacity-55 pointer-events-none">
                {(project.waveform.length > 0
                  ? project.waveform
                  : Array.from({ length: 80 }, () => 0.25)
                ).map((amp, idx) => (
                  <div
                    key={idx}
                    style={{ height: `${Math.max(15, Math.min(100, amp * 100))}%` }}
                    className="flex-1 rounded-t-xs bg-sky-400/75"
                  />
                ))}
              </div>

              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = {
                    type: "v-move",
                    startX: e.clientX,
                    initStart: videoStart,
                    initEnd: videoEnd,
                    initOffset: 0,
                  };
                }}
                style={{ left: `${track1StartPct}%`, width: `${track1WidthPct}%` }}
                className="absolute inset-y-0 border-y-2 border-sky-400 bg-sky-500/15 cursor-grab active:cursor-grabbing"
              >
                <button
                  type="button"
                  aria-label="Drag video start time"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = {
                      type: "v-start",
                      startX: e.clientX,
                      initStart: videoStart,
                      initEnd: videoEnd,
                      initOffset: 0,
                    };
                  }}
                  className="absolute left-0 inset-y-0 w-3 -translate-x-1/2 cursor-ew-resize bg-sky-400 hover:bg-sky-300 flex items-center justify-center rounded-l"
                >
                  <span className="h-4 w-0.5 bg-slate-950 rounded" />
                </button>
                <button
                  type="button"
                  aria-label="Drag video end time"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragRef.current = {
                      type: "v-end",
                      startX: e.clientX,
                      initStart: videoStart,
                      initEnd: videoEnd,
                      initOffset: 0,
                    };
                  }}
                  className="absolute right-0 inset-y-0 w-3 translate-x-1/2 cursor-ew-resize bg-sky-400 hover:bg-sky-300 flex items-center justify-center rounded-r"
                >
                  <span className="h-4 w-0.5 bg-slate-950 rounded" />
                </button>
              </div>

              {/* Split markers inside Video Track */}
              {splitPoints.map((sp) => (
                <div
                  key={sp}
                  style={{ left: `${((videoStart + sp) / totalVideoDuration) * 100}%` }}
                  title={`Split cut @ ${formatMmSsDec(sp)}`}
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
                />
              ))}

              <div
                style={{ left: `${Math.max(0, Math.min(100, track1PlayPct))}%` }}
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>
          </div>

          {/* TRACK 2: PHONK / FUNK AUDIO LINE */}
          <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Music className="h-4 w-4 text-violet-400" />
                <span className="text-xs font-bold text-white">
                  Track 2 · Phonk / Funk Audio Line
                </span>
                {selectedTrack && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300 font-medium">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    Saved in Library (Ready)
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Built-In Phonk preset on timeline"
                  value=""
                  disabled={presetLoading}
                  onChange={(e) => {
                    if (e.target.value) void handlePickPresetInTrack2(e.target.value);
                  }}
                  className="max-w-[190px] rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] text-violet-200 focus:border-violet-500 focus:outline-none disabled:opacity-50"
                >
                  <option value="" disabled>
                    {presetLoading ? "Fetching MP3…" : "12 Phonk Presets…"}
                  </option>
                  {BUILT_IN_PHONK_PRESETS.map((p) => {
                    const saved = Boolean(findMatchingSavedTrack(p.title, musicTracks));
                    return (
                      <option key={p.id} value={p.id}>
                        {saved ? "Ready · " : "Download · "}
                        {p.title}
                      </option>
                    );
                  })}
                </select>

                <select
                  aria-label="Phonk MP3 track on timeline"
                  value={selectedTrack?.filename || ""}
                  onChange={(e) =>
                    onChangeMixConfig({ ...mixConfig, musicFilename: e.target.value })
                  }
                  className="max-w-[210px] rounded-md border border-violet-900/70 bg-[#131020] px-2.5 py-1 text-xs text-white focus:border-violet-500 focus:outline-none"
                >
                  <option value="">None (Original Video Audio)</option>
                  {musicTracks.map((track) => (
                    <option key={track.filename} value={track.filename}>
                      {track.title} ({formatMmSsDec(track.duration || 0)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedTrack ? (
              <>
                <div className="flex flex-wrap items-end justify-between gap-2.5">
                  <div className="flex flex-wrap items-end gap-2">
                    <TimeCodeField
                      label="Beat-Drop Offset"
                      value={phonkOffset}
                      min={phonkStart}
                      max={Math.max(phonkStart, phonkEnd - 0.2)}
                      onCommit={(val) => {
                        setPhonkOffset(val);
                        setPreviewMode("timeline");
                      }}
                    />
                    <TimeCodeField
                      label="Phonk Start"
                      value={phonkStart}
                      min={0}
                      max={Math.max(0, phonkEnd - 0.5)}
                      onCommit={(val) => {
                        setPhonkStart(val);
                        if (phonkOffset < val) setPhonkOffset(val);
                        setPreviewMode("timeline");
                      }}
                    />
                    <TimeCodeField
                      label="Phonk End"
                      value={phonkEnd}
                      min={Math.min(totalPhonkDuration, phonkStart + 0.5)}
                      max={totalPhonkDuration}
                      onCommit={(val) => {
                        setPhonkEnd(val);
                        if (phonkOffset >= val - 0.2) {
                          setPhonkOffset(Math.max(phonkStart, Number((val - 0.3).toFixed(1))));
                        }
                        setPreviewMode("timeline");
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={detectingBeat}
                      onClick={handleAutoAlignBeatDrop}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/80 bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {detectingBeat ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Crosshair className="h-3 w-3" />
                      )}
                      {detectingBeat
                        ? "Scanning Bass…"
                        : detectedBeatDropSec !== null
                        ? `Auto-Align Beat Drop (${formatMmSsDec(detectedBeatDropSec)})`
                        : "Auto-Align Beat Drop"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setLoopTrack((v) => !v);
                        setPreviewMode("timeline");
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        loopTrack
                          ? "border-violet-500 bg-violet-600/25 text-white"
                          : "border-violet-950/80 bg-[#141022] text-slate-400 hover:text-white"
                      }`}
                    >
                      <Repeat className="h-3 w-3" />
                      Auto-Loop: {loopTrack ? "On" : "Off"}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFadeOut((v) => !v);
                        setPreviewMode("timeline");
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        fadeOut
                          ? "border-violet-500 bg-violet-600/25 text-white"
                          : "border-violet-950/80 bg-[#141022] text-slate-400 hover:text-white"
                      }`}
                    >
                      <Waves className="h-3 w-3" />
                      0.5s Fade-Out: {fadeOut ? "On" : "Off"}
                    </button>
                  </div>
                </div>

                <div
                  ref={track2BarRef}
                  className="relative h-14 w-full select-none overflow-hidden rounded-lg border border-violet-950/90 bg-[#131020] touch-none"
                >
                  <div className="absolute inset-0 flex items-center gap-px px-1 pointer-events-none">
                    {phonkPeaks.map((amp, idx) => (
                      <div
                        key={idx}
                        style={{ height: `${Math.max(12, Math.min(92, amp * 92))}%` }}
                        className="flex-1 rounded-full bg-violet-500/45"
                      />
                    ))}
                  </div>

                  <div
                    style={{ left: `${track2StartPct}%`, width: `${track2WidthPct}%` }}
                    className="absolute inset-y-0 border-y border-violet-700/80 bg-violet-950/20"
                  >
                    <button
                      type="button"
                      aria-label="Drag Phonk start trim"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = {
                          type: "p-start",
                          startX: e.clientX,
                          initStart: phonkStart,
                          initEnd: phonkEnd,
                          initOffset: phonkOffset,
                        };
                      }}
                      className="absolute left-0 inset-y-0 w-2.5 -translate-x-1/2 cursor-ew-resize bg-violet-700 hover:bg-violet-500 rounded-l"
                    />
                    <button
                      type="button"
                      aria-label="Drag Phonk end trim"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = {
                          type: "p-end",
                          startX: e.clientX,
                          initStart: phonkStart,
                          initEnd: phonkEnd,
                          initOffset: phonkOffset,
                        };
                      }}
                      className="absolute right-0 inset-y-0 w-2.5 translate-x-1/2 cursor-ew-resize bg-violet-700 hover:bg-violet-500 rounded-r"
                    />
                  </div>

                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dragRef.current = {
                        type: "p-offset",
                        startX: e.clientX,
                        initStart: phonkStart,
                        initEnd: phonkEnd,
                        initOffset: phonkOffset,
                      };
                    }}
                    title="Drag left or right to align exact Phonk Beat-Drop Offset"
                    style={{
                      left: `${track2OffsetPct}%`,
                      width: `${Math.min(100 - track2OffsetPct, track2SpanWidthPct)}%`,
                    }}
                    className="absolute inset-y-1 rounded border-2 border-amber-400 bg-amber-400/20 cursor-ew-resize flex items-start justify-between px-1.5 pt-0.5"
                  >
                    <span className="truncate font-mono text-[10px] font-bold text-amber-200">
                      BEAT DROP {formatMmSsDec(phonkOffset)}
                    </span>
                  </div>

                  {livePhonkPos.active && (
                    <div
                      style={{ left: `${Math.max(0, Math.min(100, track2PlayPct))}%` }}
                      className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
                    />
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3 pt-0.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-amber-300 font-medium">Scrub Beat-Drop</span>
                      <span className="font-mono tabular-nums text-white">
                        {formatMmSsDec(phonkOffset)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={phonkStart}
                      max={Math.max(phonkStart + 0.1, phonkEnd - 0.2)}
                      step={0.1}
                      value={phonkOffset}
                      onChange={(e) => {
                        setPhonkOffset(Number(e.target.value));
                        setPreviewMode("timeline");
                      }}
                      aria-label="Beat-Drop Offset scrub slider"
                      className="w-full accent-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-200 font-medium">Phonk Volume</span>
                      <span className="font-mono tabular-nums text-violet-300">
                        {Math.round(mixConfig.phonkVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={mixConfig.phonkVolume}
                      onChange={(e) =>
                        onChangeMixConfig({
                          ...mixConfig,
                          phonkVolume: Number(e.target.value),
                        })
                      }
                      aria-label="Timeline Phonk volume"
                      className="w-full accent-violet-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-slate-200 font-medium">
                        {mixConfig.muteOriginal ? (
                          <VolumeX className="h-3 w-3 text-red-400" />
                        ) : (
                          <Volume2 className="h-3 w-3 text-sky-400" />
                        )}
                        Video Volume
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeMixConfig({
                            ...mixConfig,
                            muteOriginal: !mixConfig.muteOriginal,
                          })
                        }
                        className="font-mono tabular-nums text-slate-300 hover:text-white"
                      >
                        {mixConfig.muteOriginal
                          ? "Muted"
                          : `${Math.round(mixConfig.originalVolume * 100)}%`}
                      </button>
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
                      aria-label="Timeline video original volume"
                      className="w-full accent-sky-400 disabled:opacity-40"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-violet-900/60 bg-[#131020] px-3.5 py-2.5 text-xs text-slate-400">
                Original Video Audio Only (choose a preset or saved track above to mix Phonk MP3).
              </div>
            )}
          </div>

          {/* TRACK 3: CAPTIONS LINE */}
          <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Type className="h-4 w-4 text-emerald-400" />
                <span className="text-xs font-bold text-white">
                  Track 3 · Captions Line ({captions.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Caption style preset"
                  value={captionConfig.style}
                  onChange={(e) =>
                    setCaptionConfig((prev) => ({
                      ...prev,
                      style: e.target.value as TimelineCaptionStyleId,
                    }))
                  }
                  className="rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] text-white focus:border-violet-500 focus:outline-none"
                >
                  {CAPTION_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Caption vertical position"
                  value={captionConfig.position}
                  onChange={(e) =>
                    setCaptionConfig((prev) => ({
                      ...prev,
                      position: e.target.value as TimelineCaptionConfig["position"],
                    }))
                  }
                  className="rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] text-white focus:border-violet-500 focus:outline-none"
                >
                  <option value="bottom">Bottom</option>
                  <option value="center">Center</option>
                  <option value="top">Top</option>
                </select>

                <select
                  aria-label="Caption font size"
                  value={captionConfig.fontSize}
                  onChange={(e) =>
                    setCaptionConfig((prev) => ({
                      ...prev,
                      fontSize: e.target.value as TimelineCaptionConfig["fontSize"],
                    }))
                  }
                  className="rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] text-white focus:border-violet-500 focus:outline-none"
                >
                  <option value="sm">Small</option>
                  <option value="md">Medium</option>
                  <option value="lg">Large</option>
                  <option value="xl">XL</option>
                </select>

                {project.words.length > 0 && (
                  <button
                    type="button"
                    onClick={handleAutoFillSpeechCaptions}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-700/60 bg-emerald-950/30 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:border-emerald-500 whitespace-nowrap"
                  >
                    <Sparkles className="h-3 w-3" />
                    Auto-Fill
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAddCaptionAtPlayhead}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" />
                  + Add Caption
                </button>
              </div>
            </div>

            {/* Interactive Caption Blocks Bar */}
            <div
              ref={track3BarRef}
              onClick={(e) => {
                if (dragRef.current.type) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const t = ((e.clientX - rect.left) / Math.max(1, rect.width)) * clipDuration;
                seekBothToClipTime(t);
              }}
              className="relative h-12 w-full select-none overflow-hidden rounded-lg border border-violet-950/90 bg-[#131020] touch-none"
            >
              {captions.length === 0 && (
                <div className="pointer-events-none flex h-full items-center justify-center text-[11px] text-slate-500">
                  Click &ldquo;+ Add Caption&rdquo; to place timed caption blocks over the video
                </div>
              )}

              {captions.map((cap) => {
                const leftPct = (Math.max(0, cap.start) / clipDuration) * 100;
                const widthPct = Math.max(
                  2.5,
                  ((Math.min(clipDuration, cap.end) - Math.max(0, cap.start)) / clipDuration) * 100
                );
                const isSel = selectedCaptionId === cap.id;
                return (
                  <div
                    key={cap.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedCaptionId(cap.id);
                      dragRef.current = {
                        type: "c-move",
                        targetId: cap.id,
                        startX: e.clientX,
                        initStart: cap.start,
                        initEnd: cap.end,
                        initOffset: 0,
                      };
                    }}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className={`absolute inset-y-1.5 rounded border px-1.5 flex items-center cursor-grab active:cursor-grabbing ${
                      isSel
                        ? "border-emerald-300 bg-emerald-500/35 text-white z-10"
                        : "border-emerald-600/70 bg-emerald-800/35 text-emerald-100"
                    }`}
                  >
                    <button
                      type="button"
                      aria-label="Drag caption start"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedCaptionId(cap.id);
                        dragRef.current = {
                          type: "c-start",
                          targetId: cap.id,
                          startX: e.clientX,
                          initStart: cap.start,
                          initEnd: cap.end,
                          initOffset: 0,
                        };
                      }}
                      className="absolute left-0 inset-y-0 w-2 -translate-x-1/2 cursor-ew-resize bg-emerald-400 rounded-l"
                    />
                    <span className="truncate text-[10px] font-bold pointer-events-none">
                      {cap.text}
                    </span>
                    <button
                      type="button"
                      aria-label="Drag caption end"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedCaptionId(cap.id);
                        dragRef.current = {
                          type: "c-end",
                          targetId: cap.id,
                          startX: e.clientX,
                          initStart: cap.start,
                          initEnd: cap.end,
                          initOffset: 0,
                        };
                      }}
                      className="absolute right-0 inset-y-0 w-2 translate-x-1/2 cursor-ew-resize bg-emerald-400 rounded-r"
                    />
                  </div>
                );
              })}

              <div
                style={{ left: `${clipPlayheadPct}%` }}
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>

            {selectedCaptionObj && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-emerald-900/50 bg-[#131020] p-2.5">
                <label className="flex-1 min-w-[180px] space-y-1">
                  <span className="text-[10px] font-medium text-emerald-300">
                    Selected Caption Text
                  </span>
                  <input
                    type="text"
                    value={selectedCaptionObj.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCaptions((prev) =>
                        prev.map((c) =>
                          c.id === selectedCaptionObj.id ? { ...c, text: val } : c
                        )
                      );
                      setPreviewMode("timeline");
                    }}
                    className="w-full rounded border border-violet-900/70 bg-[#09070F] px-2.5 py-1 text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                </label>

                <TimeCodeField
                  label="Cap Start"
                  value={selectedCaptionObj.start}
                  min={0}
                  max={Math.max(0, selectedCaptionObj.end - 0.3)}
                  onCommit={(val) => {
                    setCaptions((prev) =>
                      prev.map((c) =>
                        c.id === selectedCaptionObj.id ? { ...c, start: val } : c
                      )
                    );
                    setPreviewMode("timeline");
                  }}
                />

                <TimeCodeField
                  label="Cap End"
                  value={selectedCaptionObj.end}
                  min={Math.min(clipDuration, selectedCaptionObj.start + 0.3)}
                  max={clipDuration}
                  onCommit={(val) => {
                    setCaptions((prev) =>
                      prev.map((c) =>
                        c.id === selectedCaptionObj.id ? { ...c, end: val } : c
                      )
                    );
                    setPreviewMode("timeline");
                  }}
                />

                <button
                  type="button"
                  aria-label="Delete selected caption"
                  onClick={() => {
                    const remaining = captions.filter((c) => c.id !== selectedCaptionObj.id);
                    setCaptions(remaining);
                    setSelectedCaptionId(remaining[0]?.id ?? null);
                    setPreviewMode("timeline");
                  }}
                  className="inline-flex items-center gap-1 rounded border border-red-900/60 bg-red-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-red-200 hover:border-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            )}
          </div>

          {/* TRACK 4: TRANSITIONS LINE */}
          <div className="rounded-lg border border-violet-950/80 bg-[#09070F] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-fuchsia-400" />
                <span className="text-xs font-bold text-white">
                  Track 4 · Transitions Line ({transitions.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="New transition effect"
                  value={newTransitionType}
                  onChange={(e) => setNewTransitionType(e.target.value as TimelineTransitionType)}
                  className="rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] text-white focus:border-fuchsia-400 focus:outline-none"
                >
                  {TRANSITION_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="New transition duration"
                  value={newTransitionDur}
                  onChange={(e) => setNewTransitionDur(Number(e.target.value))}
                  className="rounded-md border border-violet-900/70 bg-[#131020] px-2 py-1 text-[11px] font-mono text-white focus:border-fuchsia-400 focus:outline-none"
                >
                  {[0.2, 0.3, 0.5, 0.7, 1.0, 1.5].map((sec) => (
                    <option key={sec} value={sec}>
                      {sec.toFixed(1)}s
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => handleAddTransitionAt(playheadPos)}
                  className="inline-flex items-center gap-1 rounded-md bg-fuchsia-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-fuchsia-500 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" />
                  + Add Transition
                </button>
              </div>
            </div>

            {/* Interactive Transition Badges Bar */}
            <div
              ref={track4BarRef}
              onClick={(e) => {
                if (dragRef.current.type) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const t = ((e.clientX - rect.left) / Math.max(1, rect.width)) * clipDuration;
                seekBothToClipTime(t);
              }}
              className="relative h-12 w-full select-none overflow-hidden rounded-lg border border-violet-950/90 bg-[#131020] touch-none"
            >
              {/* Split snap indicators */}
              {splitPoints.map((sp) => (
                <div
                  key={`tr_sp_${sp}`}
                  style={{ left: `${(sp / clipDuration) * 100}%` }}
                  className="pointer-events-none absolute inset-y-0 w-px border-l border-dashed border-amber-400/70"
                />
              ))}

              {transitions.length === 0 && (
                <div className="pointer-events-none flex h-full items-center justify-center text-[11px] text-slate-500">
                  Click &ldquo;+ Add Transition&rdquo; at the start, a split cut, or your beat drop
                </div>
              )}

              {transitions.map((tr) => {
                const leftPct = (Math.max(0, Math.min(clipDuration, tr.time)) / clipDuration) * 100;
                const widthPct = Math.max(4, (tr.duration / clipDuration) * 100);
                const isSel = selectedTransitionId === tr.id;
                const label =
                  TRANSITION_OPTIONS.find((o) => o.id === tr.type)?.shortLabel || tr.type;
                return (
                  <div
                    key={tr.id}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedTransitionId(tr.id);
                      dragRef.current = {
                        type: "t-move",
                        targetId: tr.id,
                        startX: e.clientX,
                        initStart: tr.time,
                        initEnd: tr.time,
                        initOffset: 0,
                      };
                    }}
                    title="Drag badge left/right along the clip"
                    style={{
                      left: `${Math.min(94, leftPct)}%`,
                      width: `${Math.min(100 - Math.min(94, leftPct), widthPct)}%`,
                    }}
                    className={`absolute inset-y-1.5 rounded border px-1.5 flex items-center gap-1 cursor-ew-resize ${
                      isSel
                        ? "border-fuchsia-300 bg-fuchsia-500/40 text-white z-10"
                        : "border-fuchsia-700/70 bg-fuchsia-900/35 text-fuchsia-100"
                    }`}
                  >
                    <Zap className="h-3 w-3 shrink-0 pointer-events-none" />
                    <span className="truncate text-[10px] font-bold pointer-events-none">
                      {label} ({tr.duration.toFixed(1)}s)
                    </span>
                  </div>
                );
              })}

              <div
                style={{ left: `${clipPlayheadPct}%` }}
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>

            {selectedTransitionObj && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-fuchsia-900/50 bg-[#131020] p-2.5">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-fuchsia-300">Transition Type</span>
                  <select
                    value={selectedTransitionObj.type}
                    onChange={(e) => {
                      const nextType = e.target.value as TimelineTransitionType;
                      setTransitions((prev) =>
                        prev.map((tr) =>
                          tr.id === selectedTransitionObj.id ? { ...tr, type: nextType } : tr
                        )
                      );
                      setPreviewMode("timeline");
                    }}
                    className="block rounded border border-violet-900/70 bg-[#09070F] px-2.5 py-1 text-xs text-white focus:border-fuchsia-400 focus:outline-none"
                  >
                    {TRANSITION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <TimeCodeField
                  label="At Time"
                  value={selectedTransitionObj.time}
                  min={0}
                  max={Math.max(0, clipDuration - 0.15)}
                  onCommit={(val) => {
                    setTransitions((prev) =>
                      prev.map((tr) =>
                        tr.id === selectedTransitionObj.id ? { ...tr, time: val } : tr
                      )
                    );
                    setPreviewMode("timeline");
                  }}
                />

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-slate-400">
                    Duration ({selectedTransitionObj.duration.toFixed(1)}s)
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={1.5}
                    step={0.1}
                    value={selectedTransitionObj.duration}
                    onChange={(e) => {
                      const d = Number(e.target.value);
                      setTransitions((prev) =>
                        prev.map((tr) =>
                          tr.id === selectedTransitionObj.id ? { ...tr, duration: d } : tr
                        )
                      );
                      setPreviewMode("timeline");
                    }}
                    className="block w-28 accent-fuchsia-400"
                  />
                </label>

                <button
                  type="button"
                  aria-label="Delete selected transition"
                  onClick={() => {
                    const remaining = transitions.filter((tr) => tr.id !== selectedTransitionObj.id);
                    setTransitions(remaining);
                    setSelectedTransitionId(remaining[0]?.id ?? null);
                    setPreviewMode("timeline");
                  }}
                  className="inline-flex items-center gap-1 rounded border border-red-900/60 bg-red-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-red-200 hover:border-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
