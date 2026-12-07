import type {
  AiDirectorPlan,
  CaptionCustomConfig,
  CaptionPosition,
  CaptionStyleId,
  ChapterItem,
  ClipCaptionLine,
  ClipItem,
  ColorGradeConfig,
  ExportFormat,
  ExportRecord,
  Gta6EditStyleId,
  HookBannerConfig,
  KeepSegment,
  MusicTrackItem,
  MusicVibeMode,
  ProgressBarConfig,
  RepurposeResult,
  SocialFramingPreset,
  SpeechWindow,
  TimelineCaptionConfig,
  TimelineTransitionMarker,
  TransitionType,
  VerticalMode,
  WatermarkPosition,
  WordToken,
} from "../types";
import {
  isLocalHostEnvironment,
  resolveYoutubeStreamFromBrowser,
} from "./clientYoutubeResolver";

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const envUrl = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
  return envUrl ? `${envUrl}${normalized}` : normalized;
}

export async function handleDownloadClip(
  filenameOrUrl: string,
  downloadFilename?: string
): Promise<void> {
  const raw = String(filenameOrUrl || "").trim();
  if (!raw) {
    throw new Error("Clip filename is missing.");
  }

  let blob: Blob;
  let resolvedName = (downloadFilename || "").trim();

  if (raw.startsWith("blob:") || raw.startsWith("data:")) {
    const res = await fetch(raw);
    if (!res.ok) {
      throw new Error(`Could not read local clip (${res.status}).`);
    }
    blob = await res.blob();
    if (!resolvedName) resolvedName = "clip.mp4";
  } else {
    const withoutQuery = raw.split("?")[0].split("#")[0];
    const lastSeg = withoutQuery.split("/").pop() || withoutQuery;
    let baseName = lastSeg;
    try {
      baseName = decodeURIComponent(lastSeg);
    } catch {
      baseName = lastSeg;
    }
    if (!baseName) {
      throw new Error("Invalid clip filename.");
    }
    const res = await fetch(apiUrl(`/api/download-clip/${encodeURIComponent(baseName)}`));
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Download failed (${res.status}).`);
    }
    blob = await res.blob();
    if (!resolvedName) resolvedName = baseName;
  }

  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = resolvedName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errBody = data as { error?: string; stderr?: string };
    throw new Error(errBody.stderr || errBody.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface HealthStatus {
  ok: boolean;
  geminiConfigured: boolean;
  ffmpegAvailable: boolean;
}

export interface AutoClipsResponse {
  mode: "auto_clips";
  platform: string;
  title: string;
  mediaId: string;
  duration: number;
  width: number;
  height: number;
  aspectRatio?: string;
  downloadedFileUrl?: string;
  clips: ClipItem[];
  exports: ExportRecord[];
  clipUrls?: string[];
}

export interface BackgroundJobStatus {
  id?: string;
  status: "downloading" | "analyzing" | "rendering" | "done" | "error";
  progress: string;
  clips?: ClipItem[];
  result?: Partial<AutoClipsResponse>;
  error?: string;
}

function normalizeAutoClipsResponse(
  data: Partial<AutoClipsResponse> | undefined,
  defaults: { platform: string; title: string; aspectRatio?: string }
): AutoClipsResponse {
  return {
    mode: "auto_clips",
    platform: data?.platform || defaults.platform,
    title: data?.title || defaults.title,
    mediaId: data?.mediaId || "",
    duration: Number(data?.duration || 1),
    width: Number(data?.width || 1280),
    height: Number(data?.height || 720),
    aspectRatio: data?.aspectRatio || defaults.aspectRatio,
    downloadedFileUrl: data?.downloadedFileUrl,
    clips: Array.isArray(data?.clips) ? data.clips : [],
    exports: Array.isArray(data?.exports) ? data.exports : [],
    clipUrls: Array.isArray(data?.clipUrls) ? data.clipUrls : [],
  };
}

async function readNdjsonStream<T extends Record<string, unknown>>(
  res: Response,
  onProgress?: (progress: string, percent?: number) => void
): Promise<T> {
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(errBody.error || errBody.message || `Request failed (${res.status})`);
  }

  if (!res.body) {
    const fallback = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
    if (fallback.error || fallback.message) {
      throw new Error(fallback.error || fallback.message);
    }
    return fallback;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload: T | null = null;

  const handleLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: {
      type?: string;
      step?: string;
      percent?: number;
      message?: string;
      error?: string;
    } & T;
    try {
      parsed = JSON.parse(line) as typeof parsed;
    } catch {
      return;
    }

    if (parsed.type === "ping") return;
    if (parsed.type === "progress") {
      if (parsed.step) {
        onProgress?.(parsed.step, parsed.percent);
      }
      return;
    }
    if (parsed.type === "error") {
      throw new Error(parsed.message || parsed.error || "Video processing failed.");
    }
    if (parsed.type === "done") {
      donePayload = parsed;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx = buffer.indexOf("\n");
    while (nlIdx !== -1) {
      const line = buffer.slice(0, nlIdx);
      buffer = buffer.slice(nlIdx + 1);
      handleLine(line);
      nlIdx = buffer.indexOf("\n");
    }
  }

  if (buffer.trim()) {
    handleLine(buffer);
  }

  if (!donePayload) {
    throw new Error("Video processing stream closed before completing.");
  }
  return donePayload;
}

const COOKIE_SESSION_STORAGE_KEY = "clipforge_cookie_session_id";

function getStoredCookieSessionId(): string {
  try {
    return typeof window !== "undefined"
      ? String(window.sessionStorage.getItem(COOKIE_SESSION_STORAGE_KEY) || "").trim()
      : "";
  } catch {
    return "";
  }
}

function setStoredCookieSessionId(id: string): void {
  try {
    if (typeof window === "undefined") return;
    if (id) {
      window.sessionStorage.setItem(COOKIE_SESSION_STORAGE_KEY, id);
    } else {
      window.sessionStorage.removeItem(COOKIE_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function getCookieSessionHeaders(): Record<string, string> {
  const id = getStoredCookieSessionId();
  return id ? { "X-ClipForge-Cookie-Id": id } : {};
}

export function isYoutubeCloudBlockError(msg: string): boolean {
  const lower = String(msg || "").toLowerCase();
  return (
    lower.includes("sign in to confirm you") ||
    lower.includes("not a bot") ||
    lower.includes("blocked this cloud server") ||
    lower.includes("asked for verification") ||
    lower.includes("cloud server ip") ||
    lower.includes("youtube_bot_check") ||
    lower.includes("browser_resolver_unavailable") ||
    lower.includes("exporting-youtube-cookies")
  );
}

export function formatFriendlyYoutubeError(msg: string): string {
  const cleaned = String(msg || "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*at\s+/i.test(l))
    .join("\n")
    .trim();
  if (isYoutubeCloudBlockError(cleaned)) {
    return 'YouTube asked for verification on this cloud server IP. Click "Add YouTube Cookies (cookies.txt)" above to supply your own session cookies, or drop a local .MP4 / .MOV video file below.';
  }
  return cleaned || "Could not process this request. Please try again or upload a local .MP4 file.";
}

export const api = {
  health: () =>
    fetch(apiUrl("/api/health"), { cache: "no-store" }).then((r) => parseJson<HealthStatus>(r)),

  getVersion: () =>
    fetch(apiUrl("/api/version"), { cache: "no-store" }).then((r) =>
      parseJson<{ version: string; startedAt: string }>(r)
    ),

  getBundleSource: () =>
    fetch(apiUrl("/api/bundle-source"), { cache: "no-store" }).then((r) =>
      parseJson<{
        ok: boolean;
        version: string;
        fileCount: number;
        files: Record<string, string>;
      }>(r)
    ),

  syncUpdateToLocalhost: (
    files: Record<string, string>,
    targetOrigin = "http://localhost:3000"
  ) =>
    fetch(`${targetOrigin.replace(/\/+$/, "")}/api/sync-update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    }).then((r) =>
      parseJson<{
        ok: boolean;
        updatedCount: number;
        updatedFiles: string[];
        preserved: string[];
        version: string;
      }>(r)
    ),

  uploadMedia: async (
    file: File,
    target: "video" | "music"
  ): Promise<{
    ok: boolean;
    target: "video" | "music";
    mediaId?: string;
    track?: MusicTrackItem;
    tracks?: MusicTrackItem[];
    filename?: string;
    sizeBytes?: number;
    duration?: number;
    width?: number;
    height?: number;
  }> => {
    const res = await fetch(apiUrl(`/api/upload-media?target=${target}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-ClipForge-Filename": encodeURIComponent(file.name),
        "X-ClipForge-Target": target,
      },
      body: file,
    });
    return parseJson(res);
  },

  uploadAndClip: async (
    blob: Blob,
    payload: {
      filename: string;
      projectName: string;
      aspectRatio?: "9:16" | "16:9" | "1:1";
      format?: ExportFormat;
      suggestion?: string;
      musicTrack?: string;
      musicVolume?: number;
      originalVolume?: number;
      muteOriginal?: boolean;
      loopSyncFade?: boolean;
      musicVibe?: MusicVibeMode;
      jobId?: string;
    },
    onProgress?: (progress: string, percent?: number) => void
  ): Promise<AutoClipsResponse> => {
    const qs = new URLSearchParams();
    qs.set("filename", payload.filename);
    qs.set("projectName", payload.projectName);
    if (payload.aspectRatio) qs.set("aspectRatio", payload.aspectRatio);
    if (payload.format) qs.set("format", payload.format);
    if (payload.suggestion) qs.set("suggestion", payload.suggestion);
    if (payload.musicTrack) qs.set("musicTrack", payload.musicTrack);
    if (typeof payload.musicVolume === "number") {
      qs.set("musicVolume", String(payload.musicVolume));
    }
    if (typeof payload.originalVolume === "number") {
      qs.set("originalVolume", String(payload.originalVolume));
    }
    if (typeof payload.muteOriginal === "boolean") {
      qs.set("muteOriginal", String(payload.muteOriginal));
    }
    if (typeof payload.loopSyncFade === "boolean") {
      qs.set("loopSyncFade", String(payload.loopSyncFade));
    }
    if (payload.musicVibe) qs.set("musicVibe", payload.musicVibe);
    if (payload.jobId) qs.set("jobId", payload.jobId);

    onProgress?.("Sending video to FFmpeg clipping engine...", 54);
    const res = await fetch(apiUrl(`/api/upload-and-clip?${qs.toString()}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-ClipForge-Filename": encodeURIComponent(payload.filename),
      },
      body: blob,
    });
    const data = await readNdjsonStream<Partial<AutoClipsResponse> & Record<string, unknown>>(
      res,
      onProgress
    );
    return normalizeAutoClipsResponse(data, {
      platform: "YouTube",
      title: payload.projectName || "YouTube Video",
      aspectRatio: payload.aspectRatio,
    });
  },

  process: async (
    payload: {
      url?: string;
      mediaId?: string;
      projectName?: string;
      aspectRatio?: "9:16" | "16:9" | "1:1";
      format?: ExportFormat;
      suggestion?: string;
      musicTrack?: string;
      musicFilename?: string;
      musicVolume?: number;
      originalVolume?: number;
      muteOriginal?: boolean;
      loopSyncFade?: boolean;
      musicVibe?: MusicVibeMode;
      durationHint?: number;
      jobId?: string;
    },
    onProgress?: (progress: string, percent?: number) => void
  ): Promise<AutoClipsResponse> => {
    const res = await fetch(apiUrl("/api/process"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await readNdjsonStream<Partial<AutoClipsResponse> & Record<string, unknown>>(
      res,
      onProgress
    );
    return normalizeAutoClipsResponse(data, {
      platform: payload.mediaId ? "Upload" : "YouTube",
      title: payload.projectName || "Studio Video",
      aspectRatio: payload.aspectRatio,
    });
  },

  processYoutube: async (
    payload: {
      url: string;
      aspectRatio: "9:16" | "16:9" | "1:1";
      suggestion?: string;
      musicTrack?: string;
      musicVolume?: number;
      originalVolume?: number;
      muteOriginal?: boolean;
      loopSyncFade?: boolean;
      musicVibe?: MusicVibeMode;
      jobId?: string;
    },
    onProgress?: (progress: string, percent?: number) => void
  ): Promise<AutoClipsResponse> => {
    const startRes = await fetch(apiUrl("/api/process-youtube"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getCookieSessionHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const started = await parseJson<{ jobId: string }>(startRes);
    const jobId = started.jobId || payload.jobId;
    if (!jobId) {
      throw new Error("Could not start YouTube download job.");
    }

    while (true) {
      await new Promise((r) => setTimeout(r, 900));
      const statusRes = await fetch(apiUrl(`/api/jobs/${encodeURIComponent(jobId)}`), {
        cache: "no-store",
      });
      const job = await parseJson<BackgroundJobStatus>(statusRes);
      if (job.progress) {
        const pctMatch = job.progress.match(/(\d+(?:\.\d+)?)%/);
        const pct = pctMatch ? Math.round(Number.parseFloat(pctMatch[1])) : undefined;
        onProgress?.(job.progress, pct);
      }
      if (job.status === "error") {
        throw new Error(job.error || job.progress || "yt-dlp failed.");
      }
      if (job.status === "done") {
        return normalizeAutoClipsResponse(job.result, {
          platform: "YouTube",
          title: job.result?.title || "YouTube Video",
          aspectRatio: payload.aspectRatio,
        });
      }
    }
  },

  importUrl: async (
    payload: {
      url: string;
      aspectRatio?: "9:16" | "16:9" | "1:1";
      format?: ExportFormat;
      suggestion?: string;
      musicTrack?: string;
      musicFilename?: string;
      musicVolume?: number;
      musicVibe?: MusicVibeMode;
      jobId?: string;
    },
    onProgress?: (progress: string, percent?: number) => void
  ): Promise<AutoClipsResponse> => {
    const res = await fetch(apiUrl("/api/process"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getCookieSessionHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const data = await readNdjsonStream<Partial<AutoClipsResponse> & Record<string, unknown>>(
      res,
      onProgress
    );
    return normalizeAutoClipsResponse(data, {
      platform: "direct",
      title: "Imported Video",
      aspectRatio: payload.aspectRatio,
    });
  },

  processFile: async (
    payload: {
      mediaId: string;
      projectName: string;
      aspectRatio?: "9:16" | "16:9" | "1:1";
      format?: ExportFormat;
      suggestion?: string;
      musicTrack?: string;
      musicFilename?: string;
      musicVolume?: number;
      originalVolume?: number;
      muteOriginal?: boolean;
      loopSyncFade?: boolean;
      musicVibe?: MusicVibeMode;
      durationHint?: number;
      jobId?: string;
    },
    onProgress?: (progress: string, percent?: number) => void
  ): Promise<AutoClipsResponse> => {
    const res = await fetch(apiUrl("/api/process"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await readNdjsonStream<Partial<AutoClipsResponse> & Record<string, unknown>>(
      res,
      onProgress
    );
    return normalizeAutoClipsResponse(data, {
      platform: "Upload",
      title: payload.projectName,
      aspectRatio: payload.aspectRatio,
    });
  },

  autoClip: (payload: {
    mediaId: string;
    projectName: string;
    format?: ExportFormat;
    musicFilename?: string;
    musicVolume?: number;
    musicVibe?: MusicVibeMode;
    durationHint?: number;
    jobId?: string;
  }) =>
    fetch(apiUrl("/api/media/auto-clip"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((r) =>
        parseJson<{
          mediaId: string;
          duration: number;
          width: number;
          height: number;
          clips?: ClipItem[];
          exports?: ExportRecord[];
        }>(r)
      )
      .then((d) => ({
        ...d,
        clips: Array.isArray(d?.clips) ? d.clips : [],
        exports: Array.isArray(d?.exports) ? d.exports : [],
      })),

  renderClips: (payload: {
    mediaId: string;
    projectName: string;
    clips: ClipItem[];
    format?: ExportFormat;
    musicFilename?: string;
    musicVolume?: number;
    originalVolume?: number;
    muteOriginal?: boolean;
    loopSyncFade?: boolean;
    musicVibe?: MusicVibeMode;
  }) =>
    fetch(apiUrl("/api/media/render-clips"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((r) =>
        parseJson<{
          clips?: ClipItem[];
          exports?: ExportRecord[];
        }>(r)
      )
      .then((d) => ({
        clips: Array.isArray(d?.clips) ? d.clips : [],
        exports: Array.isArray(d?.exports) ? d.exports : [],
      })),

  mixClipPhonk: (payload: {
    mediaId?: string;
    clipId: string;
    clipFileUrl?: string;
    clipFilename?: string;
    projectId?: string;
    projectName?: string;
    jobId?: string;
    title?: string;
    start: number;
    end: number;
    videoStart?: number;
    videoEnd?: number;
    format?: ExportFormat;
    aspectRatio?: string;
    musicFilename?: string;
    phonkVolume: number;
    originalVolume: number;
    muteOriginal: boolean;
    loopSyncFade: boolean;
    loopTrack?: boolean;
    fadeOut?: boolean;
    phonkOffset?: number;
    phonkStart?: number;
    phonkEnd?: number;
    musicVibe?: MusicVibeMode;
    viralScore?: number;
    captions?: ClipCaptionLine[];
    captionStyle?: TimelineCaptionConfig["style"];
    captionPosition?: TimelineCaptionConfig["position"];
    captionFontSize?: TimelineCaptionConfig["fontSize"];
    timelineCaptionConfig?: TimelineCaptionConfig;
    transitions?: TimelineTransitionMarker[];
    splitPoints?: number[];
    editStyle?: Gta6EditStyleId;
    framingPreset?: SocialFramingPreset;
    smartCrop?: boolean;
  }) =>
    fetch(apiUrl("/api/clips/mix-phonk"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      parseJson<{
        filename: string;
        fileUrl: string;
        sizeBytes: number;
        seconds: number;
        start?: number;
        end?: number;
        mixedMusicFilename: string;
        mixedMusicTitle: string;
        phonkVolume: number;
        originalVolume: number;
        muteOriginal: boolean;
        loopSyncFade: boolean;
        loopTrack?: boolean;
        fadeOut?: boolean;
        phonkOffset?: number;
        phonkStart?: number;
        phonkEnd?: number;
        captions?: ClipCaptionLine[];
        transitions?: TimelineTransitionMarker[];
        timelineCaptionConfig?: TimelineCaptionConfig;
        splitPoints?: number[];
        editStyle?: Gta6EditStyleId;
        framingPreset?: SocialFramingPreset;
        exportRecord: ExportRecord;
      }>(r)
    ),

  cacheMedia: async (
    blob: Blob,
    filename: string,
    onProgress?: (pct: number) => void
  ): Promise<{ mediaId: string }> => {
    const CHUNK_SIZE =
      blob.size > 256 * 1024 * 1024 ? 16 * 1024 * 1024 : 8 * 1024 * 1024;
    if (blob.size <= CHUNK_SIZE) {
      onProgress?.(50);
      const res = await fetch(apiUrl("/api/media/cache"), {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-ClipForge-Filename": encodeURIComponent(filename),
        },
        body: blob,
      });
      onProgress?.(100);
      return parseJson<{ mediaId: string }>(res);
    }

    const totalChunks = Math.ceil(blob.size / CHUNK_SIZE);
    const uploadId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    let mediaId = "";
    for (let idx = 0; idx < totalChunks; idx++) {
      const slice = blob.slice(idx * CHUNK_SIZE, Math.min(blob.size, (idx + 1) * CHUNK_SIZE));
      const res = await fetch(apiUrl("/api/media/cache"), {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-ClipForge-Filename": encodeURIComponent(filename),
          "X-ClipForge-Upload-Id": uploadId,
          "X-ClipForge-Chunk-Index": String(idx),
          "X-ClipForge-Total-Chunks": String(totalChunks),
        },
        body: slice,
      });
      const data = await parseJson<{ mediaId?: string; received?: number }>(res);
      onProgress?.(Math.round(((idx + 1) / totalChunks) * 100));
      if (data.mediaId) mediaId = data.mediaId;
    }

    if (!mediaId) {
      throw new Error("Chunked media upload did not finalize.");
    }
    return { mediaId };
  },

  resolveSourceMedia: (params: { mediaId?: string; sourceUrl?: string }) => {
    const qs = new URLSearchParams();
    if (params.mediaId) qs.set("mediaId", params.mediaId);
    if (params.sourceUrl) qs.set("sourceUrl", params.sourceUrl);
    return fetch(apiUrl(`/api/media/resolve-source?${qs.toString()}`)).then((r) =>
      parseJson<{
        available: boolean;
        mediaId?: string;
        streamUrl?: string;
        downloadedFileUrl?: string;
        canRestoreYoutube?: boolean;
        videoId?: string;
      }>(r)
    );
  },

  restoreYoutubeMedia: async (
    payload: { url: string; mediaId?: string },
    onProgress?: (progress: string) => void
  ): Promise<{
    mediaId: string;
    downloadedFileUrl: string;
    streamUrl: string;
    duration: number;
    width: number;
    height: number;
  }> => {
    onProgress?.("Restoring YouTube video stream...");
    const res = await fetch(apiUrl("/api/media/restore-youtube"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        stream: true,
      }),
    });
    const r = await readNdjsonStream<{
      mediaId?: string;
      downloadedFileUrl?: string;
      streamUrl?: string;
      duration?: number;
      width?: number;
      height?: number;
    }>(res, (step) => onProgress?.(step));

    if (!r.mediaId || !r.streamUrl) {
      throw new Error("Restored stream did not return a valid media URL.");
    }
    return {
      mediaId: r.mediaId,
      downloadedFileUrl: r.downloadedFileUrl || "",
      streamUrl: r.streamUrl,
      duration: Number(r.duration || 0),
      width: Number(r.width || 1280),
      height: Number(r.height || 720),
    };
  },

  extractMediaAudio: (mediaId: string) =>
    fetch(apiUrl("/api/media/extract-audio"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId }),
    }).then((r) =>
      parseJson<{
        duration: number;
        width: number;
        height: number;
        waveform: number[];
        speechWindows: SpeechWindow[];
      }>(r)
    ),

  detectPhonkBeatDrop: (filename: string) =>
    fetch(apiUrl("/api/music/detect-beat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename }),
    }).then((r) =>
      parseJson<{
        ok: boolean;
        filename: string;
        dropTime: number;
        duration: number;
      }>(r)
    ),

  listMusic: () =>
    fetch(apiUrl("/api/music"), { cache: "no-store" })
      .then((r) => parseJson<{ tracks?: MusicTrackItem[] }>(r))
      .then((d) => ({ tracks: Array.isArray(d?.tracks) ? d.tracks : [] })),

  downloadMusic: async (payload: {
    queryOrUrl?: string;
    fetchTrending?: boolean;
  }): Promise<{
    downloaded: MusicTrackItem[];
    alreadySaved: boolean;
    tracks: MusicTrackItem[];
    message?: string;
  }> => {
    return fetch(apiUrl("/api/music/download"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getCookieSessionHeaders(),
      },
      body: JSON.stringify(payload),
    })
      .then((r) =>
        parseJson<{
          downloaded?: MusicTrackItem[];
          alreadySaved?: boolean;
          tracks?: MusicTrackItem[];
          message?: string;
        }>(r)
      )
      .then((d) => ({
        downloaded: Array.isArray(d?.downloaded) ? d.downloaded : [],
        alreadySaved: Boolean(d?.alreadySaved),
        tracks: Array.isArray(d?.tracks) ? d.tracks : [],
        message: d?.message,
      }));
  },

  downloadMusicPreset: async (payload: {
    title: string;
    category?: string;
    presetId?: string;
  }) => {
    return fetch(apiUrl("/api/music/download-preset"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getCookieSessionHeaders(),
      },
      body: JSON.stringify(payload),
    })
      .then((r) =>
        parseJson<{
          track?: MusicTrackItem;
          downloaded?: MusicTrackItem[];
          alreadySaved?: boolean;
          tracks?: MusicTrackItem[];
          message?: string;
        }>(r)
      )
      .then((d) => ({
        track: d?.track || (Array.isArray(d?.downloaded) ? d.downloaded[0] : undefined),
        downloaded: Array.isArray(d?.downloaded) ? d.downloaded : [],
        alreadySaved: Boolean(d?.alreadySaved),
        tracks: Array.isArray(d?.tracks) ? d.tracks : [],
        message: d?.message,
      }));
  },

  deleteMusic: (filename: string) =>
    fetch(apiUrl(`/api/music/${encodeURIComponent(filename)}`), {
      method: "DELETE",
    })
      .then((r) => parseJson<{ ok?: boolean; tracks?: MusicTrackItem[] }>(r))
      .then((d) => ({
        ok: Boolean(d?.ok),
        tracks: Array.isArray(d?.tracks) ? d.tracks : [],
      })),

  uploadMusic: (file: File) =>
    fetch(apiUrl("/api/music/upload"), {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-ClipForge-Filename": encodeURIComponent(file.name),
      },
      body: file,
    })
      .then((r) =>
        parseJson<{ track?: MusicTrackItem; tracks?: MusicTrackItem[] }>(r)
      )
      .then((d) => ({
        track: d?.track,
        tracks: Array.isArray(d?.tracks) ? d.tracks : [],
      })),

  getCookiesStatus: () =>
    fetch(apiUrl("/api/cookies/status"), {
      cache: "no-store",
      headers: getCookieSessionHeaders(),
    })
      .then((r) =>
        parseJson<{
          exists?: boolean;
          sizeBytes?: number;
          updatedAt?: number | null;
          proxyConfigured?: boolean;
        }>(r)
      )
      .then((d) => ({
        exists: Boolean(d?.exists),
        sizeBytes: Number(d?.sizeBytes || 0),
        updatedAt: d?.updatedAt ?? null,
        proxyConfigured: Boolean(d?.proxyConfigured),
      })),

  uploadCookiesFile: async (file: File) => {
    const text = await file.text();
    const res = await fetch(apiUrl("/api/cookies/upload"), {
      method: "POST",
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...getCookieSessionHeaders(),
      },
      body: text,
    });
    const data = await parseJson<{
      ok: boolean;
      sessionId: string;
      exists: boolean;
      sizeBytes: number;
      updatedAt: number | null;
    }>(res);
    if (data.sessionId) {
      setStoredCookieSessionId(data.sessionId);
    }
    return data;
  },

  deleteCookies: async () => {
    const res = await fetch(apiUrl("/api/cookies"), {
      method: "DELETE",
      headers: getCookieSessionHeaders(),
    });
    const data = await parseJson<{ ok: boolean; exists: boolean }>(res);
    setStoredCookieSessionId("");
    return data;
  },

  listLibrary: () =>
    fetch(apiUrl("/api/library"))
      .then((r) => parseJson<{ exports?: ExportRecord[]; storageMode?: string }>(r))
      .then((d) => ({
        exports: Array.isArray(d?.exports) ? d.exports : [],
        storageMode: d?.storageMode || "disk",
      })),

  saveExportToLibrary: async (
    blob: Blob,
    meta: Partial<ExportRecord> & { filename?: string }
  ): Promise<ExportRecord> => {
    const filename =
      meta.filename ||
      `${(meta.title || "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${
        meta.mimeType?.includes("webm") ? "webm" : "mp4"
      }`;
    const res = await fetch(apiUrl("/api/library/save"), {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-ClipForge-Filename": encodeURIComponent(filename),
        "X-ClipForge-Meta": encodeURIComponent(JSON.stringify(meta)),
      },
      body: blob,
    });
    const data = await parseJson<{ record: ExportRecord }>(res);
    return data.record;
  },

  deleteLibraryExport: (filename: string) =>
    fetch(apiUrl(`/api/library/${encodeURIComponent(filename)}`), {
      method: "DELETE",
    }).then((r) => parseJson<{ ok: boolean }>(r)),

  clearLibraryExports: () =>
    fetch(apiUrl("/api/library"), { method: "DELETE" }).then((r) =>
      parseJson<{ ok: boolean }>(r)
    ),

  renderFfmpeg: async (payload: {
    mediaId: string;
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
    musicMediaId?: string;
    musicFilename?: string;
    musicVolume?: number;
    musicDucking?: boolean;
    musicVibe?: MusicVibeMode;
    colorGrade?: ColorGradeConfig;
    hookBanner?: HookBannerConfig;
    progressBar?: ProgressBarConfig;
    transition: TransitionType;
    transitionDuration: number;
    audioCrossfade: boolean;
    panOffset: number;
    watermark: string;
    watermarkPosition?: WatermarkPosition;
    logoMediaId?: string;
    saveToLibrary?: boolean;
    clipTitle?: string;
    projectId?: string;
    projectName?: string;
    clipId?: string;
    viralScore?: number;
  }): Promise<{
    blob: Blob;
    mimeType: string;
    seconds: number;
    exportFileUrl?: string;
    exportFilename?: string;
  }> => {
    const res = await fetch(apiUrl("/api/render-ffmpeg"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `FFmpeg render failed (${res.status})`);
    }
    const seconds = Number(res.headers.get("X-ClipForge-Duration") || 0);
    const exportFileUrl = res.headers.get("X-ClipForge-Export-Url") || undefined;
    const rawFn = res.headers.get("X-ClipForge-Filename");
    const exportFilename = rawFn ? decodeURIComponent(rawFn) : undefined;
    const blob = await res.blob();
    return {
      blob,
      mimeType: blob.type || "video/mp4",
      seconds,
      exportFileUrl,
      exportFilename,
    };
  },

  analyzeClips: (payload: {
    words: WordToken[];
    duration: number;
    maxClips: number;
    minLen: number;
    maxLen: number;
    frames?: Array<{ index: number; time: number; imageBase64: string }>;
  }) =>
    fetch(apiUrl("/api/analyze-clips"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<{ clips: ClipItem[] }>(r)),

  predictViral: (payload: {
    words: WordToken[];
    duration: number;
    minClips?: number;
    frames?: Array<{ index: number; time: number; imageBase64: string }>;
  }) =>
    fetch(apiUrl("/api/predict-viral"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<{ clips: ClipItem[]; overallInsight: string }>(r)),

  translateCaptions: (payload: { words: WordToken[]; targetLanguage: string }) =>
    fetch(apiUrl("/api/translate-captions"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<{ words: WordToken[]; transcript: string }>(r)),

  chapters: (payload: { words: WordToken[]; duration: number }) =>
    fetch(apiUrl("/api/chapters"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<{ summary: string; chapters: ChapterItem[] }>(r)),

  repurpose: (payload: { title: string; transcriptText: string }) =>
    fetch(apiUrl("/api/repurpose"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<RepurposeResult>(r)),

  aiThumbnails: (payload: {
    title: string;
    transcriptText: string;
    frames: Array<{ index: number; time: number; imageBase64: string }>;
  }) =>
    fetch(apiUrl("/api/ai-thumbnails"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      parseJson<{
        picks: Array<{
          index: number;
          time: number;
          ctrScore: number;
          reason: string;
          coverText: string;
          titleIdea: string;
        }>;
      }>(r)
    ),

  aiDirector: (payload: {
    title: string;
    transcriptText: string;
    duration: number;
    isVertical: boolean;
  }) =>
    fetch(apiUrl("/api/ai-director"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => parseJson<AiDirectorPlan>(r)),
};
