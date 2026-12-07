import type {
  CaptionCustomConfig,
  CaptionPosition,
  CaptionStyleId,
  ClipCaptionLine,
  ColorGradeConfig,
  ColorGradeId,
  ExportFormat,
  HookBannerConfig,
  KeepSegment,
  MusicVibeMode,
  ProgressBarConfig,
  SpeechWindow,
  TransitionType,
  VerticalMode,
  WatermarkPosition,
  WordToken,
} from "../types";

export const CAPTION_STYLES: Array<{
  id: CaptionStyleId;
  title: string;
  accentHex: string;
  swatchClass: string;
}> = [
  { id: "violet", title: "Royal Violet", accentHex: "#A78BFA", swatchClass: "bg-violet-400" },
  { id: "amber", title: "Amber Pop", accentHex: "#F59E0B", swatchClass: "bg-amber-400" },
  { id: "mint", title: "Neon Mint", accentHex: "#34D399", swatchClass: "bg-emerald-400" },
  { id: "boxed", title: "Clean Box", accentHex: "#FFFFFF", swatchClass: "bg-white" },
];

export const COLOR_GRADE_PRESETS: Array<{
  id: ColorGradeId;
  title: string;
  swatch: string;
}> = [
  { id: "none", title: "Original", swatch: "bg-slate-500" },
  { id: "studio", title: "Crisp Studio", swatch: "bg-sky-400" },
  { id: "neon_purple", title: "Neon Purple", swatch: "bg-violet-500" },
  { id: "cinema", title: "Cinema Warm", swatch: "bg-amber-500" },
  { id: "noir", title: "Film Noir", swatch: "bg-zinc-300" },
];

export const MUSIC_VIBE_MODES: Array<{
  id: MusicVibeMode;
  label: string;
  rate: number;
}> = [
  { id: "normal", label: "Normal 1.0x", rate: 1.0 },
  { id: "slowed_reverb", label: "Slowed + Reverb 0.85x", rate: 0.85 },
  { id: "sped_up", label: "Sped Up 1.15x", rate: 1.15 },
];

export function buildCssFilterString(grade?: Partial<ColorGradeConfig>): string {
  if (!grade) return "none";
  const preset = grade.preset || "none";
  const brightness = 1 + (grade.brightness ?? 0);
  let contrast = grade.contrast ?? 1;
  let saturation = grade.saturation ?? 1;
  let hueRotate = 0;
  let sepia = 0;

  if (preset === "studio") {
    contrast *= 1.07;
    saturation *= 1.1;
  } else if (preset === "neon_purple") {
    contrast *= 1.12;
    saturation *= 1.18;
    hueRotate = -6;
  } else if (preset === "cinema") {
    contrast *= 1.1;
    saturation *= 0.94;
    sepia = 0.14;
  } else if (preset === "noir") {
    contrast *= 1.22;
    saturation = 0;
  }

  const parts = [
    `brightness(${brightness.toFixed(2)})`,
    `contrast(${contrast.toFixed(2)})`,
    `saturate(${saturation.toFixed(2)})`,
  ];
  if (hueRotate !== 0) parts.push(`hue-rotate(${hueRotate}deg)`);
  if (sepia > 0) parts.push(`sepia(${sepia.toFixed(2)})`);
  return parts.join(" ");
}

export function isVerticalFormat(format: ExportFormat): boolean {
  return format === "shorts" || format === "shorts_1440";
}

export function isSquareFormat(format: ExportFormat): boolean {
  return format === "square";
}

export function getFormatAspectLabel(format: ExportFormat): "16:9" | "9:16" | "1:1" {
  if (isVerticalFormat(format)) return "9:16";
  if (isSquareFormat(format)) return "1:1";
  return "16:9";
}

export function getFormatDimensions(format: ExportFormat): { width: number; height: number } {
  switch (format) {
    case "1440p":
      return { width: 2560, height: 1440 };
    case "1080p":
      return { width: 1920, height: 1080 };
    case "shorts_1440":
      return { width: 1440, height: 2560 };
    case "shorts":
      return { width: 1080, height: 1920 };
    case "square":
      return { width: 1080, height: 1080 };
    case "720p":
    default:
      return { width: 1280, height: 720 };
  }
}

async function seekVideoSafely(video: HTMLVideoElement, targetTime: number): Promise<void> {
  const clamped = Math.max(0, Math.min(video.duration || targetTime, targetTime));
  if (Math.abs(video.currentTime - clamped) < 0.03) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1200);
    video.addEventListener("seeked", finish);
    video.currentTime = clamped;
  });
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatTimePrecise(seconds: number): string {
  const safe = Math.max(0, seconds || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${mins}:${secs.toString().padStart(2, "0")}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDateTime(timestamp?: number): {
  date: string;
  time: string;
  shortDate: string;
  shortTime: string;
  full: string;
} {
  if (!timestamp || !Number.isFinite(timestamp)) {
    return { date: "—", time: "—", shortDate: "—", shortTime: "—", full: "—" };
  }
  const d = new Date(timestamp);
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(d);
  const shortDate = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(d);
  const shortTime = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
  return {
    date,
    time,
    shortDate,
    shortTime,
    full: `${date} · ${time}`,
  };
}

export function probeVideoMeta(blob: Blob): Promise<{
  duration: number;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      URL.revokeObjectURL(url);
      resolve({ duration, width, height });
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read video metadata. Try an MP4 or WebM video."));
    };
    video.src = url;
  });
}

export async function extractAudioAndWaveform(
  videoBlob: Blob,
  knownDuration?: number
): Promise<{
  waveform: number[];
  speechWindows: SpeechWindow[];
  duration: number;
}> {
  try {
    const arrayBuffer = await videoBlob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    await ctx.close();

    const duration = audioBuffer.duration || knownDuration || 1;
    const chan0 = audioBuffer.getChannelData(0);
    const chan1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    const mono = new Float32Array(chan0.length);
    for (let i = 0; i < chan0.length; i++) {
      mono[i] = chan1 ? (chan0[i] + chan1[i]) * 0.5 : chan0[i];
    }

    const barsCount = 120;
    const samplesPerBar = Math.max(1, Math.floor(mono.length / barsCount));
    const waveform: number[] = [];
    let maxBar = 0.001;
    for (let b = 0; b < barsCount; b++) {
      const start = b * samplesPerBar;
      const end = Math.min(mono.length, start + samplesPerBar);
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += Math.abs(mono[i]);
      }
      const avg = sum / Math.max(1, end - start);
      waveform.push(avg);
      if (avg > maxBar) maxBar = avg;
    }
    const normalizedWaveform = waveform.map((v) => Math.max(0.06, Math.min(1, v / maxBar)));

    const frameSec = 0.05;
    const frameSamples = Math.max(1, Math.floor(audioBuffer.sampleRate * frameSec));
    const frameCount = Math.floor(mono.length / frameSamples);
    const rmsList: number[] = [];
    let peakRms = 0;
    for (let f = 0; f < frameCount; f++) {
      const s = f * frameSamples;
      let sq = 0;
      for (let i = s; i < s + frameSamples; i++) {
        sq += mono[i] * mono[i];
      }
      const rms = Math.sqrt(sq / frameSamples);
      rmsList.push(rms);
      if (rms > peakRms) peakRms = rms;
    }

    const threshold = Math.max(0.012, peakRms * 0.14);
    const rawWindows: SpeechWindow[] = [];
    let inSpeech = false;
    let winStart = 0;
    let silenceRun = 0;

    for (let f = 0; f < rmsList.length; f++) {
      const active = rmsList[f] > threshold;
      const t = f * frameSec;
      if (active) {
        if (!inSpeech) {
          inSpeech = true;
          winStart = Math.max(0, t - 0.04);
        }
        silenceRun = 0;
      } else if (inSpeech) {
        silenceRun += frameSec;
        if (silenceRun >= 0.24) {
          inSpeech = false;
          rawWindows.push({
            start: winStart,
            end: Math.max(winStart + 0.08, t - silenceRun + 0.06),
          });
        }
      }
    }
    if (inSpeech) {
      rawWindows.push({ start: winStart, end: duration });
    }

    return {
      waveform: normalizedWaveform,
      speechWindows: rawWindows,
      duration,
    };
  } catch {
    return {
      waveform: Array.from({ length: 120 }, () => 0.12),
      speechWindows: [],
      duration: knownDuration || 1,
    };
  }
}

export function buildKeepSegments(words: WordToken[], maxPause = 0.6): KeepSegment[] {
  const segments: KeepSegment[] = [];
  let broken = false;
  for (const w of words) {
    if (w.deleted) {
      broken = true;
      continue;
    }
    const last = segments[segments.length - 1];
    if (last && !broken && w.start - last.end <= maxPause) {
      last.end = Math.max(last.end, w.end + 0.03);
    } else {
      segments.push({
        start: Math.max(0, w.start - 0.03),
        end: w.end + 0.05,
      });
    }
    broken = false;
  }
  return segments;
}

export function buildSrt(words: WordToken[], start = 0, end?: number): string {
  const windowWords = words.filter(
    (w) => !w.deleted && w.end > start && (end === undefined || w.start < end)
  );
  const lines: WordToken[][] = [];
  let cur: WordToken[] = [];
  for (const w of windowWords) {
    const last = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (cur.length >= 6 || w.start - last.end > 0.7 || /[.!?]$/.test(last.text))
    ) {
      lines.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) lines.push(cur);

  const fmtSrt = (sec: number) => {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(
      2,
      "0"
    )},${String(ms).padStart(3, "0")}`;
  };

  return lines
    .map((line, i) => {
      const t0 = fmtSrt(line[0].start - start);
      const t1 = fmtSrt(line[line.length - 1].end - start);
      return `${i + 1}\n${t0} --> ${t1}\n${line.map((w) => w.text).join(" ")}\n`;
    })
    .join("\n");
}

export interface CaptionPhrase {
  words: WordToken[];
  start: number;
  end: number;
}

export function groupCaptionPhrases(
  words: WordToken[] | undefined,
  start: number,
  end: number,
  vertical: boolean
): CaptionPhrase[] {
  const inside = (Array.isArray(words) ? words : []).filter(
    (w) => w && !w.deleted && w.end > start && w.start < end
  );
  const maxWords = vertical ? 3 : 6;
  const phrases: CaptionPhrase[] = [];
  let cur: WordToken[] = [];

  for (const w of inside) {
    const last = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (cur.length >= maxWords || w.start - last.end > 0.7 || /[.!?]$/.test(last.text))
    ) {
      phrases.push({
        words: cur,
        start: cur[0].start,
        end: cur[cur.length - 1].end,
      });
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) {
    phrases.push({
      words: cur,
      start: cur[0].start,
      end: cur[cur.length - 1].end,
    });
  }
  return phrases;
}

export function buildPhrasesFromCustomCaptions(
  customCaptions: ClipCaptionLine[],
  start: number,
  end: number
): CaptionPhrase[] {
  return customCaptions
    .filter((line) => line.text.trim().length > 0 && line.end > start && line.start < end)
    .sort((a, b) => a.start - b.start)
    .map((line) => {
      const tokens = line.text.trim().split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, line.end - line.start);
      const step = span / Math.max(1, tokens.length);
      const words: WordToken[] = tokens.map((tok, i) => ({
        id: `${line.id}_w_${i}`,
        text: tok,
        start: line.start + i * step,
        end: line.start + (i + 1) * step,
      }));
      return {
        words,
        start: line.start,
        end: line.end,
      };
    });
}

function resolveCanvasFontFamily(family?: CaptionCustomConfig["fontFamily"]): string {
  switch (family) {
    case "display":
      return '"Space Grotesk", Impact, "Arial Black", sans-serif';
    case "serif":
      return 'Georgia, "Times New Roman", serif';
    case "mono":
      return '"JetBrains Mono", "Courier New", monospace';
    case "sans":
    default:
      return '"Inter", sans-serif';
  }
}

function resolveCaptionFontScale(size?: CaptionCustomConfig["fontSize"]): number {
  switch (size) {
    case "sm":
      return 0.78;
    case "lg":
      return 1.2;
    case "xl":
      return 1.42;
    case "md":
    default:
      return 1.0;
  }
}

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  phrases: CaptionPhrase[],
  currentTime: number,
  vertical: boolean,
  styleId: CaptionStyleId,
  position: CaptionPosition,
  captionConfig?: Partial<CaptionCustomConfig>
) {
  const phrase = phrases.find(
    (p) => currentTime >= p.start - 0.08 && currentTime <= p.end + 0.14
  );
  if (!phrase || phrase.words.length === 0) return;

  const style = CAPTION_STYLES.find((s) => s.id === styleId) || CAPTION_STYLES[0];
  const baseSize = vertical ? Math.round(width * 0.064) : Math.round(height * 0.052);
  const fontSize = Math.round(baseSize * resolveCaptionFontScale(captionConfig?.fontSize));
  const fontStack = resolveCanvasFontFamily(captionConfig?.fontFamily);
  const textColor = captionConfig?.textColor || "#FFFFFF";
  const accentColor = captionConfig?.accentColor || style.accentHex;
  const bgColor =
    captionConfig?.bgColor !== undefined
      ? captionConfig.bgColor
      : styleId === "boxed"
      ? "rgba(17, 14, 28, 0.88)"
      : "transparent";

  ctx.font = `800 ${fontSize}px ${fontStack}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  const words = phrase.words.map((w) =>
    vertical ? String(w?.text || "").toUpperCase() : String(w?.text || "")
  );
  const spaceW = ctx.measureText(" ").width;
  const wordWidths = words.map((t) => ctx.measureText(t).width);
  const totalWidth =
    wordWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, words.length - 1);

  const y =
    position === "top"
      ? height * (vertical ? 0.16 : 0.12)
      : position === "center"
      ? height * 0.5
      : height * (vertical ? 0.78 : 0.87);

  if (bgColor && bgColor !== "transparent") {
    const padX = fontSize * 0.48;
    const padY = fontSize * 0.36;
    ctx.save();
    ctx.fillStyle = bgColor;
    ctx.globalAlpha = 0.88;
    const rx = width / 2 - totalWidth / 2 - padX;
    const ry = y - fontSize / 2 - padY;
    const rw = totalWidth + padX * 2;
    const rh = fontSize + padY * 2;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 12);
    ctx.fill();
    ctx.restore();
  }

  let cursorX = width / 2 - totalWidth / 2;
  for (let i = 0; i < phrase.words.length; i++) {
    const w = phrase.words[i];
    const isActive = currentTime >= w.start - 0.03 && currentTime <= w.end + 0.05;
    const txt = words[i];

    ctx.save();
    const cx = cursorX + wordWidths[i] / 2;
    ctx.translate(cx, y);
    if (isActive) {
      ctx.scale(1.08, 1.08);
    }
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(4, fontSize * 0.14);
    ctx.strokeStyle = "rgba(0,0,0,0.92)";
    if (!bgColor || bgColor === "transparent") {
      ctx.strokeText(txt, -wordWidths[i] / 2, 0);
    }
    ctx.fillStyle = isActive ? accentColor : textColor;
    ctx.fillText(txt, -wordWidths[i] / 2, 0);
    ctx.restore();

    cursorX += wordWidths[i] + spaceW;
  }
}

export interface RenderOptions {
  videoBlob: Blob;
  segments: KeepSegment[];
  words: WordToken[];
  customCaptions?: ClipCaptionLine[];
  format: ExportFormat;
  verticalMode: VerticalMode;
  burnSubtitles: boolean;
  captionStyle: CaptionStyleId;
  captionPosition: CaptionPosition;
  captionConfig?: Partial<CaptionCustomConfig>;
  fade: boolean;
  normalizeAudio: boolean;
  denoise?: boolean;
  voiceBoost?: boolean;
  colorGrade?: ColorGradeConfig;
  hookBanner?: HookBannerConfig;
  progressBar?: ProgressBarConfig;
  transition?: TransitionType;
  transitionDuration?: number;
  panOffset?: number;
  watermark?: string;
  watermarkPosition?: WatermarkPosition;
  logoBlob?: Blob | null;
  musicBlob?: Blob | null;
  musicVolume?: number;
  musicDucking?: boolean;
  musicVibeMode?: MusicVibeMode;
  onProgress: (pct: number) => void;
}

export async function renderClipVideo(
  opts: RenderOptions
): Promise<{ blob: Blob; mimeType: string; seconds: number }> {
  const {
    videoBlob,
    segments,
    words,
    customCaptions,
    format,
    verticalMode,
    burnSubtitles,
    captionStyle,
    captionPosition,
    captionConfig,
    fade,
    normalizeAudio,
    denoise = false,
    voiceBoost = false,
    colorGrade,
    hookBanner,
    progressBar,
    transition = "cut",
    transitionDuration = 0.45,
    panOffset = 0,
    watermark = "",
    watermarkPosition = "top-right",
    logoBlob = null,
    musicBlob = null,
    musicVolume = 0.25,
    musicDucking = true,
    musicVibeMode = "normal",
    onProgress,
  } = opts;

  const validSegments = segments
    .filter((s) => s.end - s.start >= 0.15)
    .map((s) => ({
      ...s,
      speed: Math.max(0.5, Math.min(2.0, s.speed ?? 1)),
      volume: Math.max(0, Math.min(2.0, s.volume ?? 1)),
    }));
  if (validSegments.length === 0) {
    throw new Error("Selected clip range is too short to render.");
  }

  const totalOutputSeconds = validSegments.reduce(
    (acc, s) => acc + (s.end - s.start) / s.speed,
    0
  );
  const vertical = isVerticalFormat(format);
  const isSquare = isSquareFormat(format);
  const { width: outW, height: outH } = getFormatDimensions(format);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  const frameCanvas = document.createElement("canvas");
  frameCanvas.width = outW;
  frameCanvas.height = outH;
  const frameCtx = frameCanvas.getContext("2d")!;

  const prevFrameCanvas = document.createElement("canvas");
  prevFrameCanvas.width = outW;
  prevFrameCanvas.height = outH;
  const prevFrameCtx = prevFrameCanvas.getContext("2d")!;

  let logoImg: HTMLImageElement | null = null;
  if (logoBlob) {
    try {
      const logoUrl = URL.createObjectURL(logoBlob);
      logoImg = await new Promise<HTMLImageElement>((res, rej) => {
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(logoUrl);
          res(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(logoUrl);
          rej(new Error("logo decode failed"));
        };
        img.src = logoUrl;
      });
    } catch {
      logoImg = null;
    }
  }

  const url = URL.createObjectURL(videoBlob);
  const video = document.createElement("video");
  video.src = url;
  video.playsInline = true;
  video.crossOrigin = "anonymous";

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 2) {
      resolve();
      return;
    }
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video for rendering."));
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume().catch(() => {});
  }
  const source = audioCtx.createMediaElementSource(video);
  const dest = audioCtx.createMediaStreamDestination();

  const gain = audioCtx.createGain();
  let lastAudioNode: AudioNode = source;
  if (denoise) {
    const hp = audioCtx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 85;
    lastAudioNode.connect(hp);
    lastAudioNode = hp;
  }
  if (voiceBoost) {
    const presence = audioCtx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3200;
    presence.Q.value = 1.1;
    presence.gain.value = 3.2;
    lastAudioNode.connect(presence);
    lastAudioNode = presence;
  }
  if (normalizeAudio || voiceBoost) {
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;
    const makeup = audioCtx.createGain();
    makeup.gain.value = voiceBoost ? 1.55 : 1.4;
    lastAudioNode.connect(comp);
    comp.connect(makeup);
    lastAudioNode = makeup;
  }
  lastAudioNode.connect(gain);
  gain.connect(dest);

  // Mix real MP3/WAV audio track when provided (zero synthetic sound generation)
  let musicSource: AudioBufferSourceNode | null = null;
  let musicGain: GainNode | null = null;
  if (musicBlob) {
    try {
      const mBuf = await audioCtx.decodeAudioData(await musicBlob.arrayBuffer());
      musicSource = audioCtx.createBufferSource();
      musicSource.buffer = mBuf;
      musicSource.loop = true;
      musicSource.playbackRate.value =
        musicVibeMode === "slowed_reverb" ? 0.85 : musicVibeMode === "sped_up" ? 1.15 : 1.0;
      musicGain = audioCtx.createGain();
      musicGain.gain.value = musicVolume;
      musicSource.connect(musicGain);
      musicGain.connect(dest);
      musicSource.start();
    } catch {
      // Ignore unreadable music file gracefully
    }
  }

  const canvasStream = canvas.captureStream(30);
  const combinedTracks = [
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ];
  const combinedStream = new MediaStream(combinedTracks);

  const preferredMimes = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType =
    preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";

  const videoBitsPerSecond =
    format === "1440p" || format === "shorts_1440"
      ? 14_000_000
      : format === "1080p" || format === "shorts"
      ? 8_500_000
      : 4_500_000;

  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const phrases = burnSubtitles
    ? customCaptions && customCaptions.length > 0
      ? buildPhrasesFromCustomCaptions(customCaptions, 0, video.duration || 99999)
      : groupCaptionPhrases(words, 0, video.duration || 99999, vertical)
    : [];

  const videoCssFilter = buildCssFilterString(colorGrade);

  const drawVideoInto = (targetCtx: CanvasRenderingContext2D) => {
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;

    targetCtx.fillStyle = "#000000";
    targetCtx.fillRect(0, 0, outW, outH);

    if ((vertical || isSquare) && verticalMode === "blur") {
      const bgScale = Math.max(outW / vw, outH / vh);
      const bgW = vw * bgScale;
      const bgH = vh * bgScale;
      targetCtx.save();
      targetCtx.filter = "blur(26px) brightness(0.65)";
      targetCtx.drawImage(video, (outW - bgW) / 2, (outH - bgH) / 2, bgW, bgH);
      targetCtx.restore();

      const fgScale = Math.min(outW / vw, outH / vh);
      const fgW = vw * fgScale;
      const fgH = vh * fgScale;
      targetCtx.save();
      if (videoCssFilter !== "none") targetCtx.filter = videoCssFilter;
      targetCtx.drawImage(video, (outW - fgW) / 2, (outH - fgH) / 2, fgW, fgH);
      targetCtx.restore();
    } else {
      const scale = Math.max(outW / vw, outH / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      const maxPanX = Math.max(0, (dw - outW) / 2);
      const offsetX = (outW - dw) / 2 - panOffset * maxPanX;
      targetCtx.save();
      if (videoCssFilter !== "none") targetCtx.filter = videoCssFilter;
      targetCtx.drawImage(video, offsetX, (outH - dh) / 2, dw, dh);
      targetCtx.restore();
    }
  };

  const drawCompositeFrame = (
    segIndex: number,
    segElapsed: number,
    elapsedOut: number
  ) => {
    drawVideoInto(frameCtx);

    const tDur = Math.max(0.15, Math.min(1.0, transitionDuration));
    const inSegTransition = segIndex > 0 && transition !== "cut" && segElapsed < tDur;
    const inIntroTransition = segIndex === 0 && transition !== "cut" && elapsedOut < tDur;
    const remainOut = totalOutputSeconds - elapsedOut;
    const inOutroTransition =
      validSegments.length === 1 && transition !== "cut" && remainOut < tDur && remainOut >= 0;

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, outW, outH);

    if (inSegTransition) {
      const p = Math.max(0, Math.min(1, segElapsed / tDur));
      const eased = 1 - Math.pow(1 - p, 3);
      if (transition === "crossfade" || transition === "fade") {
        ctx.drawImage(prevFrameCanvas, 0, 0);
        ctx.save();
        ctx.globalAlpha = p;
        ctx.drawImage(frameCanvas, 0, 0);
        ctx.restore();
      } else if (transition === "dip") {
        if (p < 0.5) {
          ctx.save();
          ctx.globalAlpha = 1 - p * 2;
          ctx.drawImage(prevFrameCanvas, 0, 0);
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = (p - 0.5) * 2;
          ctx.drawImage(frameCanvas, 0, 0);
          ctx.restore();
        }
      } else if (transition === "slide") {
        ctx.drawImage(prevFrameCanvas, -outW * eased, 0);
        ctx.drawImage(frameCanvas, outW * (1 - eased), 0);
      } else if (transition === "wipe") {
        ctx.drawImage(prevFrameCanvas, 0, 0);
        const clipW = Math.round(outW * eased);
        ctx.drawImage(frameCanvas, 0, 0, clipW, outH, 0, 0, clipW, outH);
      } else if (transition === "zoom") {
        ctx.drawImage(prevFrameCanvas, 0, 0);
        ctx.save();
        ctx.globalAlpha = eased;
        const scale = 0.72 + 0.28 * eased;
        const zw = outW * scale;
        const zh = outH * scale;
        ctx.drawImage(frameCanvas, (outW - zw) / 2, (outH - zh) / 2, zw, zh);
        ctx.restore();
      } else if (transition === "blur") {
        ctx.save();
        ctx.filter = `blur(${Math.round((1 - p) * 16)}px)`;
        ctx.globalAlpha = p;
        ctx.drawImage(prevFrameCanvas, 0, 0);
        ctx.drawImage(frameCanvas, 0, 0);
        ctx.restore();
      } else if (transition === "flash") {
        ctx.drawImage(p < 0.5 ? prevFrameCanvas : frameCanvas, 0, 0);
        const flashAlpha = 1 - Math.abs(p - 0.5) * 2;
        ctx.fillStyle = `rgba(255,255,255,${Math.min(1, flashAlpha * 0.9)})`;
        ctx.fillRect(0, 0, outW, outH);
      } else {
        ctx.drawImage(frameCanvas, 0, 0);
      }
    } else if (inIntroTransition) {
      const p = Math.max(0, Math.min(1, elapsedOut / tDur));
      const eased = 1 - Math.pow(1 - p, 3);
      if (transition === "slide") {
        ctx.save();
        ctx.globalAlpha = Math.min(1, p * 1.4);
        ctx.drawImage(frameCanvas, outW * (1 - eased), 0);
        ctx.restore();
      } else if (transition === "zoom") {
        ctx.save();
        ctx.globalAlpha = eased;
        const scale = 1.18 - 0.18 * eased;
        const zw = outW * scale;
        const zh = outH * scale;
        ctx.drawImage(frameCanvas, (outW - zw) / 2, (outH - zh) / 2, zw, zh);
        ctx.restore();
      } else if (transition === "wipe") {
        const clipW = Math.max(1, Math.round(outW * eased));
        ctx.drawImage(frameCanvas, 0, 0, clipW, outH, 0, 0, clipW, outH);
      } else if (transition === "blur") {
        ctx.save();
        ctx.filter = `blur(${Math.round((1 - p) * 14)}px)`;
        ctx.globalAlpha = eased;
        ctx.drawImage(frameCanvas, 0, 0);
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = eased;
        ctx.drawImage(frameCanvas, 0, 0);
        ctx.restore();
      }
    } else if (inOutroTransition) {
      const p = Math.max(0, Math.min(1, remainOut / tDur));
      ctx.save();
      ctx.globalAlpha = p;
      ctx.drawImage(frameCanvas, 0, 0);
      ctx.restore();
    } else {
      ctx.drawImage(frameCanvas, 0, 0);
    }

    if (burnSubtitles && phrases.length > 0) {
      drawCaptionOverlay(
        ctx,
        outW,
        outH,
        phrases,
        video.currentTime,
        vertical,
        captionStyle,
        captionPosition,
        captionConfig
      );
    }

    if (
      hookBanner?.enabled &&
      hookBanner.text.trim() &&
      elapsedOut <= (hookBanner.durationSec || 3)
    ) {
      const bgColors: Record<string, string> = {
        violet: "rgba(109, 40, 217, 0.94)",
        amber: "rgba(217, 119, 6, 0.94)",
        crimson: "rgba(220, 38, 38, 0.94)",
        dark: "rgba(17, 14, 28, 0.94)",
      };
      const fs = vertical ? Math.round(outW * 0.046) : Math.round(outH * 0.044);
      const bx = Math.round(outW * 0.07);
      const bw = Math.round(outW * 0.86);
      const by = Math.round(outH * (vertical ? 0.08 : 0.05));
      const bh = Math.round(fs * 2.0);
      ctx.save();
      ctx.fillStyle = bgColors[hookBanner.style] || bgColors.violet;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.font = `800 ${fs}px "Space Grotesk", "Inter", sans-serif`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hookBanner.text.trim(), outW / 2, by + bh / 2);
      ctx.restore();
    }

    const wmPad = 26;
    const isLeft = watermarkPosition.includes("left");
    const isBottom = watermarkPosition.includes("bottom");
    if (watermark.trim()) {
      ctx.save();
      ctx.font = `600 ${Math.round(outW * 0.024)}px "Inter", sans-serif`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
      ctx.textAlign = isLeft ? "left" : "right";
      ctx.textBaseline = isBottom ? "bottom" : "top";
      ctx.shadowColor = "rgba(0,0,0,0.85)";
      ctx.shadowBlur = 6;
      const wx = isLeft ? wmPad : outW - wmPad;
      const wy = isBottom ? outH - wmPad - (progressBar?.enabled ? 12 : 0) : wmPad;
      ctx.fillText(watermark.trim(), wx, wy);
      ctx.restore();
    }
    if (logoImg) {
      const lw = Math.max(48, Math.round(outW * 0.085));
      const lh = Math.round((logoImg.height / Math.max(1, logoImg.width)) * lw);
      const lx = isLeft ? wmPad : outW - lw - wmPad;
      const ly = isBottom
        ? outH - lh - wmPad - (watermark.trim() ? 32 : 0) - (progressBar?.enabled ? 12 : 0)
        : wmPad + (watermark.trim() ? 32 : 0);
      ctx.drawImage(logoImg, lx, ly, lw, lh);
    }

    if (progressBar?.enabled) {
      const barH = Math.max(6, Math.round(outH * 0.008));
      const barY = progressBar.position === "top" ? 0 : outH - barH;
      const pct = Math.max(0, Math.min(1, elapsedOut / Math.max(0.1, totalOutputSeconds)));
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(0, barY, outW, barH);
      ctx.fillStyle = progressBar.colorHex || "#8B5CF6";
      ctx.fillRect(0, barY, Math.round(outW * pct), barH);
    }

    if (fade) {
      const fDur = Math.min(0.35, totalOutputSeconds / 4);
      let alpha = 0;
      if (elapsedOut < fDur) alpha = 1 - elapsedOut / fDur;
      else if (elapsedOut > totalOutputSeconds - fDur)
        alpha = (elapsedOut - (totalOutputSeconds - fDur)) / fDur;
      if (alpha > 0.01) {
        ctx.fillStyle = `rgba(0,0,0,${Math.min(1, Math.max(0, alpha))})`;
        ctx.fillRect(0, 0, outW, outH);
      }
    }
  };

  await seekVideoSafely(video, validSegments[0].start);
  recorder.start(200);

  let renderedSoFar = 0;
  for (let i = 0; i < validSegments.length; i++) {
    const seg = validSegments[i];
    const segOutDur = (seg.end - seg.start) / seg.speed;

    if (i > 0) {
      await seekVideoSafely(video, seg.start);
    }

    video.playbackRate = seg.speed;

    if (fade && i === 0) {
      gain.gain.setValueAtTime(0, audioCtx.currentTime);
      gain.gain.linearRampToValueAtTime(
        seg.volume,
        audioCtx.currentTime + Math.min(0.3, segOutDur / 3)
      );
    } else {
      gain.gain.setValueAtTime(seg.volume, audioCtx.currentTime);
    }

    await video.play();

    await new Promise<void>((resolve) => {
      let rafId = 0;
      const step = () => {
        const segElapsed = Math.max(0, (video.currentTime - seg.start) / seg.speed);
        const totalElapsed = renderedSoFar + segElapsed;
        drawCompositeFrame(i, segElapsed, totalElapsed);
        onProgress(Math.min(99, Math.round((totalElapsed / totalOutputSeconds) * 100)));

        if (musicGain) {
          const speakingNow =
            musicDucking &&
            words.some(
              (w) =>
                !w.deleted && video.currentTime >= w.start - 0.15 && video.currentTime <= w.end + 0.15
            );
          const targetVol = speakingNow ? musicVolume * 0.28 : musicVolume;
          musicGain.gain.setTargetAtTime(targetVol, audioCtx.currentTime, 0.12);
        }

        if (fade && i === validSegments.length - 1 && (seg.end - video.currentTime) / seg.speed <= 0.3) {
          const remain = Math.max(0, (seg.end - video.currentTime) / seg.speed);
          gain.gain.setValueAtTime(
            seg.volume * Math.max(0, remain / 0.3),
            audioCtx.currentTime
          );
        }

        if (
          video.currentTime >= seg.end - 0.02 ||
          video.ended ||
          segElapsed >= segOutDur + 0.05
        ) {
          cancelAnimationFrame(rafId);
          prevFrameCtx.drawImage(frameCanvas, 0, 0);
          video.pause();
          resolve();
          return;
        }
        rafId = requestAnimationFrame(step);
      };
      rafId = requestAnimationFrame(step);
    });

    renderedSoFar += segOutDur;
  }

  if (musicSource) {
    try {
      musicSource.stop();
    } catch {
      // already stopped
    }
  }

  onProgress(100);
  const finalBlob = await new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
    recorder.stop();
  });

  combinedStream.getTracks().forEach((t) => t.stop());
  URL.revokeObjectURL(url);
  await audioCtx.close();

  return {
    blob: finalBlob,
    mimeType,
    seconds: Number(totalOutputSeconds.toFixed(1)),
  };
}

export async function extractCandidateFrames(
  videoBlob: Blob,
  start: number,
  end: number,
  count = 6
): Promise<Array<{ index: number; time: number; imageBase64: string; dataUrl: string }>> {
  const url = URL.createObjectURL(videoBlob);
  const video = document.createElement("video");
  video.src = url;
  video.playsInline = true;
  video.muted = true;

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 2) {
      resolve();
      return;
    }
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("Could not read video frames."));
  });

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const targetW = 640;
  const targetH = Math.max(180, Math.round((vh / vw) * targetW));
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d")!;

  const span = Math.max(1, end - start);
  const frames: Array<{ index: number; time: number; imageBase64: string; dataUrl: string }> = [];
  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0.5 : (i + 0.5) / count;
    const t = Number(Math.min(video.duration || end, start + span * frac).toFixed(2));
    await seekVideoSafely(video, t);
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    const commaIdx = dataUrl.indexOf(",");
    frames.push({
      index: i,
      time: t,
      dataUrl,
      imageBase64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    });
  }

  URL.revokeObjectURL(url);
  return frames;
}

export async function renderThumbnailPng(
  videoBlob: Blob,
  time: number,
  hookText: string,
  accentHex: string,
  vertical: boolean,
  options?: {
    quality?: "1440p" | "1080p";
    mimeType?: "image/png" | "image/jpeg";
    colorGrade?: ColorGradeConfig;
    watermark?: string;
  }
): Promise<Blob> {
  const url = URL.createObjectURL(videoBlob);
  const video = document.createElement("video");
  video.src = url;
  video.playsInline = true;

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 1) {
      resolve();
      return;
    }
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video frame."));
  });

  await seekVideoSafely(video, time);

  const is2k = options?.quality === "1440p";
  const w = vertical ? (is2k ? 1440 : 1080) : is2k ? 2560 : 1920;
  const h = vertical ? (is2k ? 2560 : 1920) : is2k ? 1440 : 1080;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const cssFilter = buildCssFilterString(options?.colorGrade);
  ctx.save();
  if (cssFilter !== "none") ctx.filter = cssFilter;
  ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();

  const grad = ctx.createLinearGradient(0, h * 0.45, 0, h);
  grad.addColorStop(0, "rgba(9, 7, 15, 0)");
  grad.addColorStop(1, "rgba(9, 7, 15, 0.88)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (options?.watermark?.trim()) {
    ctx.save();
    ctx.font = `600 ${Math.round(w * 0.024)}px "Inter", sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(options.watermark.trim(), w - 36, 32);
    ctx.restore();
  }

  if (hookText.trim()) {
    const fontSize = vertical ? Math.round(w * 0.072) : Math.round(h * 0.082);
    ctx.font = `800 ${fontSize}px "Space Grotesk", "Inter", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const words = hookText.trim().split(/\s+/);
    const lines: string[] = [];
    let cur = "";
    for (const word of words) {
      const test = cur ? `${cur} ${word}` : word;
      if (ctx.measureText(test).width > w * 0.82 && cur) {
        lines.push(cur);
        cur = word;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);

    const startY = h - lines.length * fontSize * 1.15 - (vertical ? h * 0.12 : h * 0.09);
    lines.forEach((line, idx) => {
      const y = startY + idx * fontSize * 1.18;
      ctx.lineWidth = Math.max(8, Math.round(fontSize * 0.16));
      ctx.strokeStyle = "rgba(0,0,0,0.92)";
      ctx.strokeText(line, w / 2, y);
      ctx.fillStyle = idx === 0 ? accentHex : "#FFFFFF";
      ctx.fillText(line, w / 2, y);
    });
  }

  URL.revokeObjectURL(url);
  const outMime = options?.mimeType || "image/png";
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not encode cover thumbnail."));
      },
      outMime,
      outMime === "image/jpeg" ? 0.94 : undefined
    );
  });
}
