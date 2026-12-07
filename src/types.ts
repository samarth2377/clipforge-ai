export interface WordToken {
  id: string;
  text: string;
  start: number;
  end: number;
  deleted?: boolean;
  filler?: boolean;
}

export interface SpeechWindow {
  start: number;
  end: number;
}

export interface ClipCaptionLine {
  id: string;
  start: number;
  end: number;
  text: string;
}

export type CaptionFontStyle = "sans" | "display" | "serif" | "mono";
export type CaptionSizePreset = "sm" | "md" | "lg" | "xl";

export type TimelineCaptionStyleId = "bold_white" | "yellow_viral" | "neon_purple";

export interface TimelineCaptionConfig {
  style: TimelineCaptionStyleId;
  fontSize: CaptionSizePreset;
  position: CaptionPosition;
}

export type TimelineTransitionType =
  | "fade"
  | "flash"
  | "zoom"
  | "glitch"
  | "slide"
  | "crossfade";

export interface TimelineTransitionMarker {
  id: string;
  type: TimelineTransitionType;
  time: number; // clip-relative start time in seconds
  duration: number; // 0.2s to 1.5s
}

export type Gta6EditStyleId =
  | "none"
  | "vice_city_neon"
  | "aggressive_montagem"
  | "slowmo_drift"
  | "dark_aura";

export type SocialFramingPreset = "1080x1920" | "1920x1080" | "1080x1080";

export interface CaptionCustomConfig {
  fontFamily: CaptionFontStyle;
  fontSize: CaptionSizePreset;
  textColor: string;
  bgColor: string;
  accentColor: string;
}

export interface ClipItem {
  id: string;
  title: string;
  summary: string;
  socialCaption: string;
  start: number;
  end: number;
  duration: number;
  rank: number;
  source?: "ai" | "manual";
  captions?: ClipCaptionLine[];
  aspectRatio?: "16:9" | "9:16" | "1:1";
  transition?: TransitionType;
  captionConfig?: Partial<CaptionCustomConfig>;
  viralScore?: number;
  viralTier?: "Breakout" | "High" | "Steady";
  hookScore?: number;
  pacingScore?: number;
  shareabilityScore?: number;
  bestPlatform?: string;
  viralTip?: string;
  createdAt?: number;
  exportFileUrl?: string;
  exportFilename?: string;
  exportSizeBytes?: number;
  mixedMusicFilename?: string;
  mixedMusicTitle?: string;
  phonkVolume?: number;
  originalVolume?: number;
  muteOriginal?: boolean;
  loopSyncFade?: boolean;
  loopTrack?: boolean;
  fadeOut?: boolean;
  phonkOffset?: number;
  phonkStart?: number;
  phonkEnd?: number;
  transitions?: TimelineTransitionMarker[];
  timelineCaptionConfig?: TimelineCaptionConfig;
  splitPoints?: number[];
  editStyle?: Gta6EditStyleId;
  framingPreset?: SocialFramingPreset;
}

export interface TimelineSegment {
  id: string;
  title: string;
  start: number;
  end: number;
  speed: number; // 0.5 to 2.0
  volume: number; // 0 to 2.0
}

export interface ChapterItem {
  time: number;
  title: string;
}

export interface VideoProject {
  id: string;
  name: string;
  sourceUrl?: string;
  duration: number;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
  createdAt: number;
  waveform: number[];
  speechWindows: SpeechWindow[];
  transcript: string;
  words: WordToken[];
  clips: ClipItem[];
  chapters?: ChapterItem[];
  episodeSummary?: string;
  serverMediaId?: string;
  downloadedFileUrl?: string;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  projectName: string;
  clipId?: string;
  title: string;
  format: ExportFormat;
  seconds: number;
  sizeBytes: number;
  mimeType: string;
  createdAt: number;
  start?: number;
  end?: number;
  viralScore?: number;
  filename?: string;
  fileUrl?: string;
}

export interface MusicTrackItem {
  id: string;
  filename: string;
  title: string;
  category?: string;
  presetId?: string;
  url: string;
  duration?: number;
  sizeBytes: number;
  sourceUrl?: string;
  createdAt: number;
}

export type WorkspaceTab = "clips" | "reel" | "export" | "library" | "removed";
export type ExportFormat = "1440p" | "1080p" | "shorts_1440" | "shorts" | "square" | "720p";
export type VerticalMode = "crop" | "blur";
export type CaptionStyleId = "violet" | "amber" | "mint" | "boxed";
export type CaptionPosition = "bottom" | "center" | "top";
export type TransitionType =
  | "cut"
  | "fade"
  | "crossfade"
  | "dip"
  | "slide"
  | "wipe"
  | "zoom"
  | "blur"
  | "flash";

export type ColorGradeId = "none" | "studio" | "neon_purple" | "cinema" | "noir";

export interface ColorGradeConfig {
  preset: ColorGradeId;
  brightness: number; // -0.25 to +0.25
  contrast: number; // 0.75 to 1.45
  saturation: number; // 0 to 1.6
  sharpen: boolean;
}

export interface AudioStudioConfig {
  denoise: boolean;
  voiceBoost: boolean;
  normalizeAudio: boolean;
  musicDucking: boolean;
  musicVolume: number; // 0.05 to 0.65
}

export type WatermarkPosition = "top-right" | "top-left" | "bottom-right" | "bottom-left";

export type HookBannerStyle = "violet" | "amber" | "crimson" | "dark";

export interface HookBannerConfig {
  enabled: boolean;
  text: string;
  durationSec: number;
  style: HookBannerStyle;
}

export interface ProgressBarConfig {
  enabled: boolean;
  position: "bottom" | "top";
  colorHex: string;
}

export type MusicVibeMode = "normal" | "slowed_reverb" | "sped_up";

export interface PhonkMixConfig {
  musicFilename: string;
  phonkVolume: number; // 0 to 1 (default 0.75)
  originalVolume: number; // 0 to 1 (default 0.35)
  muteOriginal: boolean;
  loopSyncFade: boolean; // Loop track if shorter + 0.5s smooth end fade-out
  musicVibe: MusicVibeMode;
  autoApplyOnGenerate: boolean;
  phonkOffset?: number;
  phonkStart?: number;
  phonkEnd?: number;
  editStyle?: Gta6EditStyleId;
  framingPreset?: SocialFramingPreset;
  showSafeZone?: boolean;
}

export interface RemovedClipRecord {
  id: string;
  removedAt: number;
  removedDate: string;
  removedTime: string;
  origin: "queue" | "library";
  projectId: string;
  projectName: string;
  title: string;
  start: number;
  end: number;
  duration: number;
  source: "ai" | "manual";
  viralScore?: number;
  clip?: ClipItem;
  exportRecord?: ExportRecord;
}

export interface ThumbnailSuggestion {
  index: number;
  time: number;
  ctrScore: number;
  reason: string;
  coverText: string;
  titleIdea: string;
  dataUrl: string;
}

export interface AiDirectorPlan {
  hookText: string;
  hookStyle: HookBannerStyle;
  colorPreset: ColorGradeId;
  captionStyle: CaptionStyleId;
  voiceBoost: boolean;
  progressBarColor: string;
  coverText: string;
  reasoning: string;
}

export interface KeepSegment {
  start: number;
  end: number;
  label?: string;
  speed?: number;
  volume?: number;
}

export interface RepurposeResult {
  hooks: string[];
  shortsTitle: string;
  socialPost: string;
}
