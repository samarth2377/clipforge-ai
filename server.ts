import "dotenv/config";
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import JSZip from "jszip";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === "production";
let SERVER_BUILD_VERSION = String(Date.now());
const SERVER_STARTED_AT = new Date().toISOString();
const PUBLIC_DIR = path.resolve(__dirname, "public");
const MEDIA_CACHE_DIR = path.join(PUBLIC_DIR, "media-cache");
const LEGACY_TMP_MEDIA_DIR = path.join(os.tmpdir(), "clipforge_media");
const PUBLIC_DOWNLOADS_DIR = path.join(PUBLIC_DIR, "downloads");
const PUBLIC_EXPORTS_DIR = path.join(PUBLIC_DIR, "exports");
const PUBLIC_CLIPS_DIR = path.join(PUBLIC_DIR, "clips");
const PUBLIC_MUSIC_DIR = path.join(PUBLIC_DIR, "music");
const PUBLIC_MUSIC_LIBRARY_FILE = path.join(PUBLIC_MUSIC_DIR, "library.json");
const PUBLIC_LIBRARY_FILE = path.join(PUBLIC_DIR, "library.json");
const PUBLIC_ASSETS_DIR = path.join(PUBLIC_DIR, "assets");
const PUBLIC_JOBS_DIR = path.join(process.cwd(), "public", "jobs");
fs.mkdirSync(MEDIA_CACHE_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DOWNLOADS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_EXPORTS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_CLIPS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_MUSIC_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_ASSETS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_JOBS_DIR, { recursive: true });

class SpawnProcessError extends Error {
  stdout: string;
  stderr: string;
  code: number | null;
  constructor(message: string, stdout: string, stderr: string, code: number | null) {
    super(message);
    this.stdout = stdout;
    this.stderr = stderr;
    this.code = code;
  }
}

function resolveFfmpegBin(): string {
  const configured = String(process.env.FFMPEG_PATH || "").trim();
  if (configured) return configured;
  if (process.platform === "win32") {
    const localWin = path.join(process.cwd(), "ffmpeg.exe");
    if (fs.existsSync(localWin)) return localWin;
  }
  return "ffmpeg";
}

function resolveFfprobeBin(): string {
  const configured = String(process.env.FFPROBE_PATH || "").trim();
  if (configured) return configured;
  if (process.platform === "win32") {
    const localWin = path.join(process.cwd(), "ffprobe.exe");
    if (fs.existsSync(localWin)) return localWin;
  }
  return "ffprobe";
}

function spawnPromise(
  cmd: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number; onStdoutLine?: (line: string) => void }
): Promise<{ stdout: string; stderr: string }> {
  const resolvedCmd =
    cmd === "ffmpeg" ? resolveFfmpegBin() : cmd === "ffprobe" ? resolveFfprobeBin() : cmd;
  return new Promise((resolve, reject) => {
    const child = spawn(resolvedCmd, args, {
      cwd: opts?.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const MAX_CAPTURE_CHARS = 256 * 1024;
    let stdout = "";
    let stderr = "";
    let stdoutLineBuf = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const appendTail = (current: string, chunk: string) => {
      const next = current + chunk;
      return next.length > MAX_CAPTURE_CHARS ? next.slice(-MAX_CAPTURE_CHARS) : next;
    };

    const clearTimers = () => {
      if (timer) clearTimeout(timer);
      if (forceKillTimer) clearTimeout(forceKillTimer);
    };

    const timeoutMs = opts?.timeoutMs ?? 0;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        forceKillTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }, 2000);
        reject(
          new SpawnProcessError(
            `${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`,
            stdout,
            stderr,
            null
          )
        );
      }, timeoutMs);
    }

    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = chunk.toString();
      stdout = appendTail(stdout, text);
      if (opts?.onStdoutLine) {
        stdoutLineBuf += text;
        const parts = stdoutLineBuf.split(/\r?\n|\r/);
        stdoutLineBuf = parts.pop() || "";
        for (const line of parts) {
          const trimmed = line.trim();
          if (trimmed) opts.onStdoutLine(trimmed);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr = appendTail(stderr, chunk.toString());
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimers();
      reject(new SpawnProcessError(err.message, stdout, stderr, null));
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = stderr.trim().slice(-2000) || `${cmd} exited with code ${code}`;
        reject(new SpawnProcessError(msg, stdout, stderr, code));
      }
    });
  });
}

let ffmpegAvailable = false;
const ffmpegCheckPromise = spawnPromise("ffmpeg", ["-version"], { timeoutMs: 5000 })
  .then(() => {
    ffmpegAvailable = true;
    return true;
  })
  .catch(() => {
    ffmpegAvailable = false;
    return false;
  });

async function ensureFfmpegAvailable(): Promise<boolean> {
  if (ffmpegAvailable) return true;
  return ffmpegCheckPromise;
}

function sanitizeFilenameSlug(raw: string, fallback = "clip"): string {
  const clean = String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function resolveConfinedPath(baseDir: string, rawFilename: string): string | null {
  const baseName = path.basename(String(rawFilename || "").trim());
  if (!baseName || baseName === "." || baseName === "..") return null;
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, baseName);
  if (!resolved.startsWith(resolvedBase + path.sep)) return null;
  return resolved;
}

async function findYtDlpBinary(): Promise<string> {
  const envConfigured = String(process.env.YTDLP_PATH || "").trim();
  if (envConfigured) return envConfigured;

  const localExe = path.join(process.cwd(), "yt-dlp.exe");
  if (fs.existsSync(localExe)) return localExe;

  const localBin = path.join(process.cwd(), "yt-dlp");
  if (fs.existsSync(localBin)) return localBin;

  // Prefer system PATH binary cleanly on Linux containers and Windows
  const pathCmd = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  try {
    await spawnPromise(pathCmd, ["--version"], { timeoutMs: 4000 });
    return pathCmd;
  } catch {
    if (process.platform === "win32") {
      try {
        await spawnPromise("yt-dlp", ["--version"], { timeoutMs: 4000 });
        return "yt-dlp";
      } catch {
        // continue to fallback checks
      }
    }
  }

  const ytCandidates = [
    path.join(__dirname, "yt-dlp.exe"),
    path.join(__dirname, "node_modules", "youtube-dl-exec", "bin", "yt-dlp.exe"),
    path.join(__dirname, "node_modules", "youtube-dl-exec", "bin", "yt-dlp"),
    "/usr/local/bin/yt-dlp",
    "/usr/bin/yt-dlp",
    path.join(MEDIA_CACHE_DIR, "yt-dlp"),
  ];
  const existing = ytCandidates.find((p) => fs.existsSync(p));
  if (existing) return existing;

  try {
    const dlBin = path.join(MEDIA_CACHE_DIR, "yt-dlp");
    const binRes = await fetch(
      "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    );
    if (binRes.ok) {
      const arrBuf = await binRes.arrayBuffer();
      fs.writeFileSync(dlBin, Buffer.from(arrBuf));
      fs.chmodSync(dlBin, 0o755);
      return dlBin;
    }
  } catch {
    // ignore download failure
  }
  return "";
}

function cleanLeftoverPartFilesInDir(dir: string): void {
  try {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      if (/\.part/i.test(f) || f.endsWith(".ytdl")) {
        fs.rmSync(path.join(dir, f), { force: true });
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

function prepareYtDlpTargetDirsAndCleanup(): void {
  const cwdDownloads = path.join(process.cwd(), "public", "downloads");
  const cwdMusic = path.join(process.cwd(), "public", "music");
  fs.mkdirSync(cwdDownloads, { recursive: true });
  fs.mkdirSync(cwdMusic, { recursive: true });
  fs.mkdirSync(PUBLIC_DOWNLOADS_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_MUSIC_DIR, { recursive: true });
  cleanLeftoverPartFilesInDir(cwdDownloads);
  cleanLeftoverPartFilesInDir(cwdMusic);
  if (path.resolve(PUBLIC_DOWNLOADS_DIR) !== path.resolve(cwdDownloads)) {
    cleanLeftoverPartFilesInDir(PUBLIC_DOWNLOADS_DIR);
  }
  if (path.resolve(PUBLIC_MUSIC_DIR) !== path.resolve(cwdMusic)) {
    cleanLeftoverPartFilesInDir(PUBLIC_MUSIC_DIR);
  }
}

const SESSION_COOKIES_DIR = path.join(os.tmpdir(), "clipforge_session_cookies");
fs.mkdirSync(SESSION_COOKIES_DIR, { recursive: true });

interface SessionCookieEntry {
  filePath: string;
  sizeBytes: number;
  updatedAt: number;
}

const sessionCookiesMap = new Map<string, SessionCookieEntry>();
const SESSION_COOKIE_TTL_MS = 2 * 60 * 60 * 1000;

function sanitizeCookieSessionId(raw?: unknown): string {
  const s = String(raw || "").trim();
  return /^[a-zA-Z0-9_-]{8,80}$/.test(s) ? s : "";
}

function pruneExpiredSessionCookies(): void {
  const cutoff = Date.now() - SESSION_COOKIE_TTL_MS;
  for (const [id, entry] of sessionCookiesMap.entries()) {
    if (entry.updatedAt < cutoff || !fs.existsSync(entry.filePath)) {
      try {
        if (fs.existsSync(entry.filePath)) fs.rmSync(entry.filePath, { force: true });
      } catch {
        // ignore
      }
      sessionCookiesMap.delete(id);
    }
  }
}

function getSessionCookieFilePath(sessionId?: unknown): string | null {
  pruneExpiredSessionCookies();
  const cleanId = sanitizeCookieSessionId(sessionId);
  if (!cleanId) return null;
  const entry = sessionCookiesMap.get(cleanId);
  if (!entry) return null;
  if (!fs.existsSync(entry.filePath) || fs.statSync(entry.filePath).size === 0) {
    sessionCookiesMap.delete(cleanId);
    return null;
  }
  return entry.filePath;
}

function formatCleanYtDlpError(
  err: unknown,
  opts: { usedCookies: boolean; usedProxy: boolean }
): string {
  let raw = err instanceof Error ? err.message : String(err || "Download failed.");
  const proxyUrl = String(process.env.PROXY_URL || "").trim();
  if (proxyUrl) {
    raw = raw.split(proxyUrl).join("[proxy]");
  }
  // Never leak stack traces or credential URLs
  raw = raw.replace(/https?:\/\/[^@\s]+@[^\s]+/gi, "[proxy-redacted]");
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\s*at\s+/i.test(l));

  const joined = lines.join("\n");
  if (
    /sign in to confirm|not a bot|cookies|http error 403|login required|unable to extract/i.test(
      joined
    )
  ) {
    if (opts.usedCookies) {
      return 'YouTube rejected the provided session cookies or blocked this link. Please export a fresh cookies.txt from an active logged-in YouTube tab using "Add YouTube Cookies (cookies.txt)", or upload a local .MP4 / .MOV video file below.';
    }
    return 'YouTube blocked this cloud server request and asked for verification. Click "Add YouTube Cookies (cookies.txt)" above to supply your own session cookies, or upload a local .MP4 / .MOV video file below.';
  }

  const errorLine =
    [...lines].reverse().find((l) => /^ERROR:/i.test(l)) ||
    lines[lines.length - 1] ||
    "Could not download video from this URL.";
  return errorLine.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/i, "").slice(0, 320);
}

interface RunYtDlpOptions {
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  cookieSessionId?: string;
}

async function runYtDlp(
  args: string[],
  timeoutOrOpts: number | RunYtDlpOptions = 600000,
  maybeOnStdoutLine?: (line: string) => void
): Promise<{ stdout: string; stderr: string }> {
  const ytDlpBin = await findYtDlpBinary();
  if (!ytDlpBin) {
    throw new Error("yt-dlp binary is not available on this server.");
  }

  const timeoutMs =
    typeof timeoutOrOpts === "number" ? timeoutOrOpts : timeoutOrOpts.timeoutMs ?? 600000;
  const onStdoutLine =
    typeof timeoutOrOpts === "number" ? maybeOnStdoutLine : timeoutOrOpts.onStdoutLine;
  const cookieSessionId =
    typeof timeoutOrOpts === "number" ? undefined : timeoutOrOpts.cookieSessionId;

  prepareYtDlpTargetDirsAndCleanup();

  const baseArgs = ["--no-check-certificates", "--geo-bypass", "--no-playlist"];
  if (!args.includes("--no-part")) baseArgs.push("--no-part");
  if (!args.includes("--concurrent-fragments")) baseArgs.push("--concurrent-fragments", "1");
  if (!args.includes("--no-cache-dir")) baseArgs.push("--no-cache-dir");

  const proxyUrl = String(process.env.PROXY_URL || "").trim();
  if (proxyUrl) {
    baseArgs.push("--proxy", proxyUrl);
  }

  const sessionCookiePath = getSessionCookieFilePath(cookieSessionId);
  if (sessionCookiePath) {
    const fullArgs = [...baseArgs, "--cookies", sessionCookiePath, ...args];
    try {
      return await spawnPromise(ytDlpBin, fullArgs, {
        cwd: process.cwd(),
        timeoutMs,
        onStdoutLine,
      });
    } catch (err) {
      throw new Error(
        formatCleanYtDlpError(err, { usedCookies: true, usedProxy: Boolean(proxyUrl) })
      );
    }
  }

  // Only attempt browser cookie extraction on Windows desktop; never on Linux/cloud containers
  if (process.platform === "win32") {
    const browsers = ["edge", "firefox", "chrome"];
    let lastErr: unknown = null;
    for (const browser of browsers) {
      const fullArgs = [...baseArgs, "--cookies-from-browser", browser, ...args];
      try {
        return await spawnPromise(ytDlpBin, fullArgs, {
          cwd: process.cwd(),
          timeoutMs,
          onStdoutLine,
        });
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(
      formatCleanYtDlpError(lastErr, { usedCookies: false, usedProxy: Boolean(proxyUrl) })
    );
  }

  const fullArgs = [...baseArgs, ...args];
  try {
    return await spawnPromise(ytDlpBin, fullArgs, {
      cwd: process.cwd(),
      timeoutMs,
      onStdoutLine,
    });
  } catch (err) {
    throw new Error(
      formatCleanYtDlpError(err, { usedCookies: false, usedProxy: Boolean(proxyUrl) })
    );
  }
}

interface DiskMusicTrack {
  id: string;
  filename: string;
  title: string;
  category?: string;
  presetId?: string;
  url: string;
  duration: number;
  sizeBytes: number;
  sourceUrl?: string;
  createdAt: number;
}

function extractYoutubeVideoId(raw: string): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const match = s.match(
    /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  return match ? match[1] : null;
}

const SERVER_COBALT_INSTANCES = [
  "https://api.cobalt.tools/",
  "https://cobalt-api.kwiatekmiki.com/",
  "https://cobalt.canine.tools/",
  "https://cobalt.api.timelessnesses.me/",
];

const SERVER_PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.leptons.xyz",
];

const SERVER_INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://yewtu.be",
  "https://invidious.jing.rocks",
];

async function serverFetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function downloadYoutubeViaPublicApisServer(
  targetOrQuery: string,
  kind: "video" | "audio",
  destDir: string,
  preferredBaseName?: string
): Promise<{ filePath: string; title: string } | null> {
  try {
    let videoId = extractYoutubeVideoId(targetOrQuery);
    let resolvedTitle = preferredBaseName || "";
    const cleanQuery = targetOrQuery.replace(/^ytsearch\d*:/i, "").trim();

    if (!videoId && cleanQuery && !/^https?:\/\//i.test(cleanQuery)) {
      for (const instance of SERVER_PIPED_INSTANCES) {
        try {
          const sr = await serverFetchWithTimeout(
            `${instance}/search?q=${encodeURIComponent(cleanQuery)}&filter=videos`,
            { headers: { Accept: "application/json" } },
            6000
          );
          if (!sr.ok) continue;
          const sd = (await sr.json()) as { items?: Array<{ url?: string; title?: string }> };
          const hit = (sd.items || []).find((i) => Boolean(i.url));
          const m = hit?.url?.match(/[?&]v=([A-Za-z0-9_-]{11})/);
          if (m?.[1]) {
            videoId = m[1];
            if (!resolvedTitle && hit?.title) resolvedTitle = hit.title;
            break;
          }
        } catch {
          // try next search instance
        }
      }
      if (!videoId) {
        for (const instance of SERVER_INVIDIOUS_INSTANCES) {
          try {
            const sr = await serverFetchWithTimeout(
              `${instance}/api/v1/search?q=${encodeURIComponent(cleanQuery)}&type=video`,
              { headers: { Accept: "application/json" } },
              6000
            );
            if (!sr.ok) continue;
            const sd = (await sr.json()) as Array<{ videoId?: string; title?: string }>;
            const hit = Array.isArray(sd) ? sd.find((i) => Boolean(i.videoId)) : undefined;
            if (hit?.videoId) {
              videoId = hit.videoId;
              if (!resolvedTitle && hit.title) resolvedTitle = hit.title;
              break;
            }
          } catch {
            // try next invidious search instance
          }
        }
      }
    }

    if (!videoId) return null;
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const candidateUrls: Array<{ url: string; title?: string }> = [];

    const resolverTasks = [
      ...SERVER_COBALT_INSTANCES.map(async (endpoint) => {
        try {
          const r = await serverFetchWithTimeout(
            endpoint,
            {
              method: "POST",
              headers: { Accept: "application/json", "Content-Type": "application/json" },
              body: JSON.stringify({
                url: canonicalUrl,
                downloadMode: kind === "audio" ? "audio" : "auto",
                audioFormat: "mp3",
                videoQuality: "720",
                filenameStyle: "basic",
              }),
            },
            6500
          );
          if (!r.ok) return;
          const d = (await r.json()) as {
            status?: string;
            url?: string;
            filename?: string;
            picker?: Array<{ type?: string; url?: string }>;
          };
          if ((d.status === "tunnel" || d.status === "redirect") && d.url) {
            candidateUrls.push({ url: d.url, title: d.filename?.replace(/\.[^.]+$/, "") });
          } else if (d.status === "picker" && Array.isArray(d.picker)) {
            const picked =
              d.picker.find((p) =>
                kind === "audio" ? p.type === "audio" : p.type === "video" || !p.type
              ) || d.picker[0];
            if (picked?.url) {
              candidateUrls.push({ url: picked.url, title: d.filename?.replace(/\.[^.]+$/, "") });
            }
          }
        } catch {
          // ignore instance error
        }
      }),
      ...SERVER_PIPED_INSTANCES.map(async (instance) => {
        try {
          const r = await serverFetchWithTimeout(
            `${instance}/streams/${videoId}`,
            { headers: { Accept: "application/json" } },
            6500
          );
          if (!r.ok) return;
          const d = (await r.json()) as {
            title?: string;
            audioStreams?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
            videoStreams?: Array<{ url?: string; mimeType?: string; videoOnly?: boolean; height?: number }>;
          };
          if (kind === "audio") {
            const list = (d.audioStreams || [])
              .filter((s) => Boolean(s.url))
              .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
            const picked = list.find((s) => (s.mimeType || "").includes("mp4")) || list[0];
            if (picked?.url) candidateUrls.push({ url: picked.url, title: d.title });
          } else {
            const muxed = (d.videoStreams || [])
              .filter((s) => Boolean(s.url) && !s.videoOnly)
              .sort((a, b) => (b.height || 0) - (a.height || 0));
            const picked =
              muxed.find((s) => (s.height || 0) <= 720 && (s.mimeType || "").includes("mp4")) ||
              muxed.find((s) => (s.mimeType || "").includes("mp4")) ||
              muxed[0];
            if (picked?.url) candidateUrls.push({ url: picked.url, title: d.title });
          }
        } catch {
          // ignore instance error
        }
      }),
      ...SERVER_INVIDIOUS_INSTANCES.map(async (instance) => {
        try {
          const r = await serverFetchWithTimeout(
            `${instance}/api/v1/videos/${videoId}?local=true`,
            { headers: { Accept: "application/json" } },
            6500
          );
          if (!r.ok) return;
          const d = (await r.json()) as {
            title?: string;
            formatStreams?: Array<{ url?: string; type?: string; container?: string; qualityLabel?: string }>;
            adaptiveFormats?: Array<{ url?: string; type?: string; bitrate?: string }>;
          };
          if (kind === "audio") {
            const list = (d.adaptiveFormats || [])
              .filter((f) => Boolean(f.url) && (f.type || "").startsWith("audio/"))
              .sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
            const picked = list.find((f) => (f.type || "").includes("mp4")) || list[0];
            if (picked?.url) {
              const u = picked.url.startsWith("/") ? `${instance}${picked.url}` : picked.url;
              candidateUrls.push({ url: u, title: d.title });
            }
          } else {
            const muxed = (d.formatStreams || []).filter((f) => Boolean(f.url));
            const picked =
              muxed.find((f) => (f.qualityLabel || "").includes("720") && (f.type || "").includes("mp4")) ||
              muxed.find((f) => (f.type || "").includes("mp4")) ||
              muxed[0];
            if (picked?.url) {
              const u = picked.url.startsWith("/") ? `${instance}${picked.url}` : picked.url;
              candidateUrls.push({ url: u, title: d.title });
            }
          }
        } catch {
          // ignore instance error
        }
      }),
    ];

    await Promise.allSettled(resolverTasks);

    for (const candidate of candidateUrls) {
      try {
        const dlRes = await serverFetchWithTimeout(candidate.url, {}, 90000);
        if (!dlRes.ok) continue;
        const ct = (dlRes.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("text/html") || ct.includes("application/json")) continue;
        const arrBuf = await dlRes.arrayBuffer();
        if (arrBuf.byteLength < 16 * 1024) continue;
        const buf = Buffer.from(arrBuf);
        const title = candidate.title || resolvedTitle || `youtube-${videoId}`;
        const slug = sanitizeFilenameSlug(preferredBaseName || title, videoId);
        if (kind === "audio") {
          const rawExt = ct.includes("mpeg") || ct.includes("mp3") ? ".mp3" : ct.includes("ogg") ? ".ogg" : ".m4a";
          const tmpRaw = path.join(os.tmpdir(), `${slug}-${crypto.randomUUID().slice(0, 6)}${rawExt}`);
          const finalMp3 = resolveConfinedPath(destDir, `${slug}-${videoId}.mp3`);
          if (!finalMp3) continue;
          fs.writeFileSync(tmpRaw, buf);
          try {
            if (rawExt === ".mp3") {
              fs.renameSync(tmpRaw, finalMp3);
            } else {
              await spawnPromise(
                "ffmpeg",
                ["-y", "-i", tmpRaw, "-vn", "-c:a", "libmp3lame", "-q:a", "2", finalMp3],
                { timeoutMs: 120000 }
              );
              if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
            }
            if (fs.existsSync(finalMp3) && fs.statSync(finalMp3).size > 8 * 1024) {
              return { filePath: finalMp3, title };
            }
          } catch {
            if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw);
          }
        } else {
          const vidExt = ct.includes("webm") ? ".webm" : ".mp4";
          const finalVid = resolveConfinedPath(destDir, `${videoId}${vidExt}`);
          if (!finalVid) continue;
          fs.writeFileSync(finalVid, buf);
          if (fs.statSync(finalVid).size > 16 * 1024) {
            return { filePath: finalVid, title };
          }
        }
      } catch {
        // try next stream URL
      }
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeTrackQueryText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^ytsearch\d*:/i, "")
    .replace(/\bofficial\s+audio\b/gi, "")
    .replace(/\bbrazilian\s+phonk\b/gi, "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function readMusicLibraryEntries(): DiskMusicTrack[] {
  try {
    if (!fs.existsSync(PUBLIC_MUSIC_LIBRARY_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(PUBLIC_MUSIC_LIBRARY_FILE, "utf8"));
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.tracks)
      ? parsed.tracks
      : [];
    return arr.filter(
      (item: unknown): item is DiskMusicTrack =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof (item as DiskMusicTrack).filename === "string" &&
            (item as DiskMusicTrack).filename.trim()
        )
    );
  } catch {
    return [];
  }
}

function writeMusicLibraryEntries(tracks: DiskMusicTrack[]): void {
  try {
    fs.mkdirSync(PUBLIC_MUSIC_DIR, { recursive: true });
    fs.writeFileSync(
      PUBLIC_MUSIC_LIBRARY_FILE,
      JSON.stringify({ tracks, updatedAt: Date.now() }, null, 2),
      "utf8"
    );
  } catch {
    // non-fatal library write error
  }
}

async function listMusicTracksOnDisk(): Promise<DiskMusicTrack[]> {
  try {
    fs.mkdirSync(PUBLIC_MUSIC_DIR, { recursive: true });
    const savedEntries = readMusicLibraryEntries();
    const savedByFilename = new Map<string, DiskMusicTrack>();
    for (const entry of savedEntries) {
      savedByFilename.set(path.basename(entry.filename), entry);
    }

    const files = fs.readdirSync(PUBLIC_MUSIC_DIR);
    const items: DiskMusicTrack[] = [];
    let dirty = !fs.existsSync(PUBLIC_MUSIC_LIBRARY_FILE);

    for (const file of files) {
      if (!/\.(mp3|wav|m4a|ogg|aac)$/i.test(file)) continue;
      const full = resolveConfinedPath(PUBLIC_MUSIC_DIR, file);
      if (!full || !fs.existsSync(full)) continue;
      const st = fs.statSync(full);
      if (!st.isFile() || st.size === 0) continue;

      const existing = savedByFilename.get(file);
      let duration = Number(existing?.duration || 0);
      if (duration <= 0 || existing?.sizeBytes !== st.size) {
        try {
          const probed = await probeMediaStreams(full);
          if (probed.duration > 0) {
            duration = Number(probed.duration.toFixed(2));
          }
        } catch {
          // keep 0 if probe unavailable
        }
        dirty = true;
      }

      const cleanTitle =
        existing?.title?.trim() ||
        file
          .replace(/-[0-9a-f]{6}\.[^.]+$/i, "")
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim();

      items.push({
        id: existing?.id || file,
        filename: file,
        title: cleanTitle || file,
        ...(existing?.category ? { category: existing.category } : {}),
        ...(existing?.presetId ? { presetId: existing.presetId } : {}),
        url: `/music/${encodeURIComponent(file)}`,
        duration: Number(duration || 0),
        sizeBytes: st.size,
        ...(existing?.sourceUrl ? { sourceUrl: existing.sourceUrl } : {}),
        createdAt: existing?.createdAt || Math.round(st.mtimeMs),
      });
    }

    const sorted = items.sort((a, b) => b.createdAt - a.createdAt);
    if (dirty || sorted.length !== savedEntries.length) {
      writeMusicLibraryEntries(sorted);
    }
    return sorted;
  } catch {
    return [];
  }
}

function findSavedMusicTrackForInput(
  queryOrUrl: string,
  tracks: DiskMusicTrack[],
  presetId?: string
): DiskMusicTrack | null {
  if (presetId) {
    for (const track of tracks) {
      const filePath = resolveConfinedPath(PUBLIC_MUSIC_DIR, track.filename);
      if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
        continue;
      }
      if (track.presetId === presetId || track.id === presetId) {
        return track;
      }
    }
  }

  const clean = String(queryOrUrl || "").trim();
  if (!clean) return null;
  const inputYtId = extractYoutubeVideoId(clean);
  const normQuery = normalizeTrackQueryText(clean);
  const normSongPart = normalizeTrackQueryText(clean.split(" - ")[0] || "");

  for (const track of tracks) {
    const filePath = resolveConfinedPath(PUBLIC_MUSIC_DIR, track.filename);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
      continue;
    }
    if (track.sourceUrl) {
      if (track.sourceUrl.trim().toLowerCase() === clean.toLowerCase()) {
        return track;
      }
      if (inputYtId && extractYoutubeVideoId(track.sourceUrl) === inputYtId) {
        return track;
      }
    }
    if (!/^https?:\/\//i.test(clean) && normQuery) {
      const normTitle = normalizeTrackQueryText(track.title);
      if (normTitle && (normTitle === normQuery || normTitle.includes(normQuery))) {
        return track;
      }
      if (
        normSongPart &&
        normSongPart.length >= 4 &&
        (normTitle === normSongPart || normTitle.includes(normSongPart))
      ) {
        return track;
      }
    }
  }
  return null;
}

function upsertMusicLibraryTrack(track: DiskMusicTrack): void {
  const existing = readMusicLibraryEntries().filter((t) => t.filename !== track.filename);
  writeMusicLibraryEntries([track, ...existing]);
}

function removeMusicFromLibrary(filename: string): void {
  const base = path.basename(filename);
  const existing = readMusicLibraryEntries().filter((t) => path.basename(t.filename) !== base);
  writeMusicLibraryEntries(existing);
}

interface DiskExportMetadata {
  id: string;
  projectId: string;
  projectName: string;
  clipId?: string;
  title: string;
  format: string;
  seconds: number;
  sizeBytes: number;
  mimeType: string;
  createdAt: number;
  start?: number;
  end?: number;
  viralScore?: number;
  filename: string;
  fileUrl: string;
}

function readLibraryJsonRecords(): DiskExportMetadata[] {
  try {
    if (!fs.existsSync(PUBLIC_LIBRARY_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(PUBLIC_LIBRARY_FILE, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as DiskExportMetadata[]) : [];
  } catch {
    return [];
  }
}

function writeLibraryJsonRecords(records: DiskExportMetadata[]): void {
  try {
    fs.mkdirSync(path.dirname(PUBLIC_LIBRARY_FILE), { recursive: true });
    fs.writeFileSync(PUBLIC_LIBRARY_FILE, JSON.stringify(records, null, 2), "utf8");
  } catch {
    // Non-fatal disk persistence warning
  }
}

function upsertLibraryJsonRecords(newRecords: DiskExportMetadata[]): void {
  if (!Array.isArray(newRecords) || newRecords.length === 0) return;
  const existing = readLibraryJsonRecords();
  const byFilename = new Map<string, DiskExportMetadata>();
  for (const r of existing) {
    if (r?.filename) byFilename.set(r.filename, r);
  }
  for (const r of newRecords) {
    if (r?.filename) byFilename.set(r.filename, r);
  }
  const merged = Array.from(byFilename.values()).sort((a, b) => b.createdAt - a.createdAt);
  writeLibraryJsonRecords(merged);
}

function removeLibraryJsonRecord(filename: string): void {
  const safe = path.basename(filename);
  const next = readLibraryJsonRecords().filter((r) => path.basename(r.filename || "") !== safe);
  writeLibraryJsonRecords(next);
}

async function listLibraryExportsOnDisk(): Promise<DiskExportMetadata[]> {
  try {
    const savedMap = new Map<string, DiskExportMetadata>();
    for (const entry of readLibraryJsonRecords()) {
      if (entry?.filename) savedMap.set(entry.filename, entry);
    }

    const out: DiskExportMetadata[] = [];
    const seen = new Set<string>();
    const dirs: Array<{ dir: string; prefix: string }> = [
      { dir: PUBLIC_CLIPS_DIR, prefix: "/clips" },
      { dir: PUBLIC_EXPORTS_DIR, prefix: "/exports" },
    ];
    for (const { dir, prefix } of dirs) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (!/\.(mp4|webm|mov)$/i.test(file) || seen.has(file)) continue;
        const full = resolveConfinedPath(dir, file);
        if (!full || !fs.existsSync(full)) continue;
        const st = fs.statSync(full);
        if (!st.isFile() || st.size === 0) continue;
        seen.add(file);
        const metaPath = `${full}.meta.json`;
        let meta: Partial<DiskExportMetadata> = savedMap.get(file) || {};
        if (fs.existsSync(metaPath)) {
          try {
            meta = {
              ...meta,
              ...(JSON.parse(fs.readFileSync(metaPath, "utf8")) as Partial<DiskExportMetadata>),
            };
          } catch {
            // keep existing meta fallback
          }
        }
        let seconds = Number(meta.seconds || 0);
        if (seconds <= 0 && ffmpegAvailable) {
          const probed = await probeMediaStreams(full);
          seconds = probed.duration || 0;
        }
        const fallbackTitle = file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
        out.push({
          id: String(meta.id || `disk_${file}`),
          projectId: String(meta.projectId || "disk"),
          projectName: String(meta.projectName || "Local Studio"),
          clipId: meta.clipId,
          title: String(meta.title || fallbackTitle || file),
          format: String(meta.format || "shorts"),
          seconds: Number((seconds || 0).toFixed(1)),
          sizeBytes: st.size,
          mimeType: file.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4",
          createdAt: Number(meta.createdAt || Math.round(st.mtimeMs)),
          start: meta.start,
          end: meta.end,
          viralScore: meta.viralScore,
          filename: file,
          fileUrl: String(meta.fileUrl || `${prefix}/${encodeURIComponent(file)}`),
        });
      }
    }
    const sorted = out.sort((a, b) => b.createdAt - a.createdAt);
    writeLibraryJsonRecords(sorted);
    return sorted;
  } catch {
    return readLibraryJsonRecords();
  }
}

function pruneOldMediaCache() {
  try {
    const mediaCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const partCutoff = Date.now() - 60 * 60 * 1000;
    for (const file of fs.readdirSync(MEDIA_CACHE_DIR)) {
      if (file === "yt-dlp" || file === "yt-dlp.exe") continue;
      const full = path.join(MEDIA_CACHE_DIR, file);
      const st = fs.statSync(full);
      const cutoff = file.endsWith(".part") ? partCutoff : mediaCutoff;
      if (st.mtimeMs < cutoff) {
        fs.unlinkSync(full);
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

const MEDIA_INDEX_FILE = path.join(PUBLIC_JOBS_DIR, "media-index.json");

function readMediaIndex(): Record<string, string> {
  try {
    if (!fs.existsSync(MEDIA_INDEX_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(MEDIA_INDEX_FILE, "utf8")) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === "string" && v.trim()) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function registerCachedMedia(mediaId: string, filePath: string) {
  if (!/^[0-9a-f-]{36}$/i.test(mediaId) || !filePath) return;
  try {
    fs.mkdirSync(PUBLIC_JOBS_DIR, { recursive: true });
    const index = readMediaIndex();
    index[mediaId] = path.resolve(filePath);
    const keys = Object.keys(index);
    if (keys.length > 200) {
      for (const oldKey of keys.slice(0, keys.length - 200)) {
        delete index[oldKey];
      }
    }
    fs.writeFileSync(MEDIA_INDEX_FILE, JSON.stringify(index, null, 2), "utf8");
  } catch {
    // ignore index write failures
  }
}

function isUsableMediaFile(filePath: string): boolean {
  try {
    if (!filePath || filePath.endsWith(".ytdl") || filePath.endsWith(".part")) return false;
    const st = fs.statSync(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function findCachedMedia(mediaId: string): string | null {
  if (!/^[0-9a-f-]{36}$/i.test(mediaId)) return null;
  for (const dir of [MEDIA_CACHE_DIR, LEGACY_TMP_MEDIA_DIR]) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir);
      const match = entries.find((f) => f.startsWith(`${mediaId}.`) && isUsableMediaFile(path.join(dir, f)));
      if (match) return path.join(dir, match);
    } catch {
      // ignore cache dir read failures
    }
  }
  const index = readMediaIndex();
  const mappedPath = index[mediaId];
  if (mappedPath && isUsableMediaFile(mappedPath)) {
    return mappedPath;
  }
  return null;
}

function parseYoutubeVideoId(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    const host = parsed.hostname.toLowerCase();
    if (!host.includes("youtube.com") && !host.includes("youtu.be") && !host.includes("youtube-nocookie.com")) {
      return "";
    }
    let id = "";
    if (host.includes("youtu.be")) {
      id = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    } else if (
      parsed.pathname.startsWith("/shorts/") ||
      parsed.pathname.startsWith("/live/") ||
      parsed.pathname.startsWith("/embed/")
    ) {
      id = parsed.pathname.split("/")[2] || "";
    } else {
      id = parsed.searchParams.get("v") || "";
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

function findExistingDownloadedVideo(videoId: string): string | null {
  if (!videoId) return null;
  try {
    const entries = fs.readdirSync(PUBLIC_DOWNLOADS_DIR);
    const match = entries.find((f) => {
      if (!f.startsWith(`${videoId}.`)) return false;
      if (!/\.(mp4|mkv|webm|mov|m4v)$/i.test(f)) return false;
      const full = path.join(PUBLIC_DOWNLOADS_DIR, f);
      try {
        const st = fs.statSync(full);
        return st.isFile() && st.size > 64 * 1024;
      } catch {
        return false;
      }
    });
    return match ? path.join(PUBLIC_DOWNLOADS_DIR, match) : null;
  } catch {
    return null;
  }
}

function cleanStaleDownloadArtifacts(videoId: string) {
  cleanLeftoverPartFilesInDir(PUBLIC_DOWNLOADS_DIR);
  cleanLeftoverPartFilesInDir(PUBLIC_MUSIC_DIR);
  if (!videoId) return;
  try {
    for (const f of fs.readdirSync(PUBLIC_DOWNLOADS_DIR)) {
      if (f.startsWith(`${videoId}.`) && (f.endsWith(".ytdl") || /\.part/i.test(f))) {
        fs.rmSync(path.join(PUBLIC_DOWNLOADS_DIR, f), { force: true });
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

async function probeDurationWithFfmpeg(inputPath: string): Promise<number> {
  let stderrText = "";
  try {
    const res = await spawnPromise("ffmpeg", ["-i", inputPath, "-f", "null", "-"], {
      timeoutMs: 25000,
    });
    stderrText = res.stderr;
  } catch (err) {
    if (err instanceof SpawnProcessError) {
      stderrText = err.stderr;
    }
  }
  const matches = [...String(stderrText || "").matchAll(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/g)];
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const sec = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
    if (Number.isFinite(sec) && sec > 0) {
      return sec;
    }
  }
  return 0;
}

async function probeMediaStreams(
  inputPath: string
): Promise<{ hasAudio: boolean; width: number; height: number; duration: number }> {
  try {
    const { stdout } = await spawnPromise(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,width,height,duration",
        "-of",
        "json",
        inputPath,
      ],
      { timeoutMs: 25000 }
    );
    const parsed = JSON.parse(stdout) as {
            format?: { duration?: string | number };
            streams?: Array<{
              codec_type?: string;
              width?: number;
              height?: number;
              duration?: string | number;
            }>;
          };
          const streams = parsed.streams || [];
          const vStream = streams.find((s) => s.codec_type === "video");
          const hasAudio = streams.some((s) => s.codec_type === "audio");
          const streamDur = Number(vStream?.duration || 0);
          const formatDur = Number(parsed.format?.duration || 0);
          let dur =
            Number.isFinite(formatDur) && formatDur > 0
              ? formatDur
              : Number.isFinite(streamDur) && streamDur > 0
              ? streamDur
              : 0;
    if (dur <= 0) {
      dur = await probeDurationWithFfmpeg(inputPath);
    }
    return {
      hasAudio,
      width: vStream?.width || 1280,
      height: vStream?.height || 720,
      duration: Number.isFinite(dur) && dur > 0 ? dur : 0,
    };
  } catch {
    const fallbackDur = await probeDurationWithFfmpeg(inputPath);
    return { hasAudio: false, width: 1280, height: 720, duration: fallbackDur };
  }
}

function fmtAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe * 100) % 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

function hexToAssColor(hex?: string, alphaHex = "00"): string {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `&H${alphaHex}FFFFFF`;
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H${alphaHex}${b}${g}${r}`.toUpperCase();
}

function escapeFfmpegFilterPath(filePath: string): string {
  return String(filePath || "")
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/,/g, "\\,")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

interface TimelineCaptionInput {
  id?: string;
  start: number;
  end: number;
  text: string;
}

interface TimelineTransitionInput {
  id?: string;
  type: "fade" | "flash" | "zoom" | "glitch" | "slide" | "crossfade" | string;
  time: number;
  duration?: number;
}

function buildAssSubtitlesFile(opts: {
  outW: number;
  outH: number;
  vertical: boolean;
  captionStyle: string;
  captionPosition: string;
  captionConfig?: {
    fontFamily?: string;
    fontSize?: string;
    textColor?: string;
    bgColor?: string;
    accentColor?: string;
  };
  events: Array<{
    phraseStart: number;
    phraseEnd: number;
    words: Array<{ text: string; start: number; end: number }>;
  }>;
}): string {
  const { outW, outH, vertical, captionStyle, captionPosition, captionConfig, events } = opts;
  const accentMap: Record<string, string> = {
    violet: "&H00FA8BA7",
    amber: "&H000B9EF5",
    mint: "&H0099D334",
    boxed: "&H00FFFFFF",
    bold_white: "&H00FFFFFF",
    yellow_viral: "&H0015CCFA",
    neon_purple: "&H00F65C8B",
  };
  const accent = captionConfig?.accentColor
    ? hexToAssColor(captionConfig.accentColor)
    : accentMap[captionStyle] || accentMap.violet;
  const defaultPrimaryByStyle: Record<string, string> = {
    yellow_viral: "&H0015CCFA",
    neon_purple: "&H00FFF5FF",
    bold_white: "&H00FFFFFF",
  };
  const primaryColor = captionConfig?.textColor
    ? hexToAssColor(captionConfig.textColor)
    : defaultPrimaryByStyle[captionStyle] || "&H00FFFFFF";

  const sizeScale =
    captionConfig?.fontSize === "sm"
      ? 0.78
      : captionConfig?.fontSize === "lg"
      ? 1.2
      : captionConfig?.fontSize === "xl"
      ? 1.4
      : 1.0;
  const baseFontSize = vertical ? Math.round(outW * 0.06) : Math.round(outH * 0.052);
  const fontSize = Math.max(20, Math.round(baseFontSize * sizeScale));

  const fontName =
    captionConfig?.fontFamily === "serif"
      ? "DejaVu Serif"
      : captionConfig?.fontFamily === "mono"
      ? "DejaVu Sans Mono"
      : "DejaVu Sans";

  const alignment = captionPosition === "top" ? 8 : captionPosition === "center" ? 5 : 2;
  const marginV =
    captionPosition === "center"
      ? 0
      : vertical
      ? Math.round(outH * 0.14)
      : Math.round(outH * 0.08);

  const hasCustomBg =
    captionConfig?.bgColor && captionConfig.bgColor !== "transparent";
  const borderStyle = hasCustomBg || captionStyle === "boxed" ? 3 : 1;
  const outlineColour =
    captionStyle === "neon_purple" ? "&H00EA3393" : "&H00000000";
  const backColour = hasCustomBg
    ? hexToAssColor(captionConfig?.bgColor, "28")
    : captionStyle === "boxed"
    ? "&H281C0E11"
    : captionStyle === "neon_purple"
    ? "&H902B094D"
    : "&H80000000";
  const outline =
    hasCustomBg || captionStyle === "boxed"
      ? 10
      : captionStyle === "bold_white" || captionStyle === "yellow_viral" || captionStyle === "neon_purple"
      ? Math.max(4, Math.round(fontSize * 0.13))
      : Math.max(3, Math.round(fontSize * 0.1));
  const shadow = captionStyle === "neon_purple" ? 3 : 1;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${outW}`,
    `PlayResY: ${outH}`,
    "WrapStyle: 2",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${fontName},${fontSize},${primaryColor},${primaryColor},${outlineColour},${backColour},-1,0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},${alignment},36,36,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const lines: string[] = [];
  for (const ev of events) {
    if (ev.words.length === 0 || ev.phraseEnd <= ev.phraseStart) continue;
    for (let wi = 0; wi < ev.words.length; wi++) {
      const w = ev.words[wi];
      const slotStart = wi === 0 ? ev.phraseStart : Math.max(ev.phraseStart, w.start);
      const nextWord = ev.words[wi + 1];
      const slotEnd = nextWord ? Math.max(slotStart + 0.05, nextWord.start) : Math.max(slotStart + 0.08, ev.phraseEnd);
      const styledLine = ev.words
        .map((tok, idx) => {
          const txt = escapeAssText(vertical ? tok.text.toUpperCase() : tok.text);
          return idx === wi ? `{\\c${accent}&}${txt}{\\c${primaryColor}&}` : txt;
        })
        .join(" ");
      lines.push(`Dialogue: 0,${fmtAssTime(slotStart)},${fmtAssTime(slotEnd)},Default,,0,0,0,,${styledLine}`);
    }
  }

  return [...header, ...lines, ""].join("\n");
}

function buildTimelineAssEvents(captions: TimelineCaptionInput[], segDur: number) {
  const events: Array<{
    phraseStart: number;
    phraseEnd: number;
    words: Array<{ text: string; start: number; end: number }>;
  }> = [];

  for (const c of captions) {
    const text = String(c?.text || "").trim();
    if (!text) continue;
    const s = Math.max(0, Math.min(segDur - 0.1, Number(c.start) || 0));
    const e = Math.max(s + 0.12, Math.min(segDur, Number(c.end) || s + 2));
    const rawWords = text.split(/\s+/).filter(Boolean);
    if (rawWords.length === 0) continue;
    const step = (e - s) / rawWords.length;
    events.push({
      phraseStart: s,
      phraseEnd: e,
      words: rawWords.map((w, idx) => ({
        text: w,
        start: Number((s + idx * step).toFixed(3)),
        end: Number((s + (idx + 1) * step).toFixed(3)),
      })),
    });
  }
  return events;
}

function buildTimelineVideoFilterStages(opts: {
  baseFilter: string;
  outW: number;
  outH: number;
  segDur: number;
  transitions?: TimelineTransitionInput[];
  assPath?: string | null;
  editStyle?: string;
}): string[] {
  const { baseFilter, outW, outH, segDur, transitions = [], assPath, editStyle = "none" } = opts;
  const stages: string[] = [];
  let prevLabel = "[vbase]";

  const baseNormalized = baseFilter.replace(/\[vout\]\s*$/, prevLabel);
  stages.push(baseNormalized);

  // Apply 1-click GTA 6 Edit Style FFmpeg color grading / vignette / sharpen look
  if (editStyle === "vice_city_neon") {
    stages.push(
      `${prevLabel}eq=saturation=1.45:contrast=1.18:brightness=0.03,colorbalance=rs=0.05:gs=-0.04:bs=0.09:rm=0.06:bm=0.09,format=yuv420p[vstyle]`
    );
    prevLabel = "[vstyle]";
  } else if (editStyle === "aggressive_montagem") {
    stages.push(
      `${prevLabel}eq=contrast=1.18:saturation=1.28:brightness=0.01,unsharp=5:5:0.75:5:5:0.0,format=yuv420p[vstyle]`
    );
    prevLabel = "[vstyle]";
  } else if (editStyle === "slowmo_drift") {
    stages.push(
      `${prevLabel}eq=contrast=1.08:saturation=1.14,format=yuv420p[vstyle]`
    );
    prevLabel = "[vstyle]";
  } else if (editStyle === "dark_aura") {
    stages.push(
      `${prevLabel}eq=contrast=1.22:saturation=0.85:brightness=-0.04,vignette=PI/4,format=yuv420p[vstyle]`
    );
    prevLabel = "[vstyle]";
  }

  const sortedTransitions = [...transitions]
    .filter((tr) => tr && typeof tr.type === "string" && Number.isFinite(Number(tr.time)))
    .sort((a, b) => Number(a.time) - Number(b.time));

  sortedTransitions.forEach((tr, idx) => {
    const dur = Math.max(0.2, Math.min(1.5, Number(tr.duration ?? 0.5)));
    const maxStart = Math.max(0, segDur - 0.12);
    const t0 = Math.max(0, Math.min(maxStart, Number(tr.time) || 0));
    const t1 = Math.min(segDur, t0 + dur);
    const actualDur = Math.max(0.15, t1 - t0);
    const nextLabel = `[vtr_${idx}]`;

    if (tr.type === "flash") {
      stages.push(
        `${prevLabel}eq=brightness='if(between(t,${t0.toFixed(3)},${t1.toFixed(3)}),0.78*(1-(t-${t0.toFixed(3)})/${actualDur.toFixed(3)}),0)':eval=frame${nextLabel}`
      );
      prevLabel = nextLabel;
    } else if (tr.type === "zoom") {
      stages.push(
        `${prevLabel}scale=w='trunc(iw*(1+0.28*between(t,${t0.toFixed(3)},${t1.toFixed(3)})*(1-(t-${t0.toFixed(3)})/${actualDur.toFixed(3)}))/2)*2':h='trunc(ih*(1+0.28*between(t,${t0.toFixed(3)},${t1.toFixed(3)})*(1-(t-${t0.toFixed(3)})/${actualDur.toFixed(3)}))/2)*2':eval=frame,crop=${outW}:${outH}:(iw-${outW})/2:(ih-${outH})/2,setsar=1${nextLabel}`
      );
      prevLabel = nextLabel;
    } else if (tr.type === "glitch") {
      stages.push(
        `${prevLabel}rgbashift=rh=14:bh=-14:gh=-4:enable='between(t,${t0.toFixed(3)},${t1.toFixed(3)})',eq=saturation=1.65:contrast=1.24:enable='between(t,${t0.toFixed(3)},${t1.toFixed(3)})'${nextLabel}`
      );
      prevLabel = nextLabel;
    } else if (tr.type === "slide" || tr.type === "crossfade") {
      const safeDur = Math.min(dur, Math.max(0.2, segDur * 0.4));
      const xOffset = Math.max(0.05, Math.min(Math.max(0.05, segDur - safeDur - 0.05), t0));
      if (segDur > safeDur + 0.15) {
        const s1 = `[vx1_${idx}]`;
        const s2 = `[vx2_${idx}]`;
        const sa = `[vxa_${idx}]`;
        const sb = `[vxb_${idx}]`;
        const xfadeType = tr.type === "slide" ? "slideleft" : "fade";
        stages.push(
          `${prevLabel}split=2${s1}${s2}`,
          `${s1}trim=0:${(xOffset + safeDur).toFixed(3)},setpts=PTS-STARTPTS${sa}`,
          `${s2}trim=${xOffset.toFixed(3)},setpts=PTS-STARTPTS${sb}`,
          `${sa}${sb}xfade=transition=${xfadeType}:duration=${safeDur.toFixed(3)}:offset=${xOffset.toFixed(3)},fps=30,format=yuv420p${nextLabel}`
        );
        prevLabel = nextLabel;
      } else {
        stages.push(`${prevLabel}fade=t=in:st=0:d=${Math.min(0.5, segDur * 0.4).toFixed(3)}${nextLabel}`);
        prevLabel = nextLabel;
      }
    } else if (tr.type === "fade") {
      if (t0 <= 0.25) {
        stages.push(`${prevLabel}fade=t=in:st=0:d=${actualDur.toFixed(3)}${nextLabel}`);
      } else if (t0 >= segDur - actualDur - 0.25) {
        const outStart = Math.max(0, segDur - actualDur);
        stages.push(`${prevLabel}fade=t=out:st=${outStart.toFixed(3)}:d=${actualDur.toFixed(3)}${nextLabel}`);
      } else {
        const half = Math.max(0.1, actualDur / 2);
        const outSt = Math.max(0, t0 - half);
        stages.push(
          `${prevLabel}fade=t=out:st=${outSt.toFixed(3)}:d=${half.toFixed(3)},fade=t=in:st=${t0.toFixed(3)}:d=${half.toFixed(3)}${nextLabel}`
        );
      }
      prevLabel = nextLabel;
    }
  });

  if (assPath && fs.existsSync(assPath)) {
    stages.push(`${prevLabel}ass='${escapeFfmpegFilterPath(assPath)}'[vout]`);
  } else {
    const lastIdx = stages.length - 1;
    stages[lastIdx] = stages[lastIdx].replace(
      new RegExp(`${prevLabel.replace(/[[\]]/g, "\\$&")}$`),
      "[vout]"
    );
  }

  return stages;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function formatError(err: unknown): { status: number; message: string } {
  let msg = err instanceof Error ? err.message : String(err);
  // Unwrap Google SDK JSON error message if present
  try {
    const parsed = JSON.parse(msg) as { error?: { code?: number; message?: string; status?: string } };
    if (parsed?.error?.message) {
      msg = parsed.error.message;
    }
  } catch {
    // keep raw message
  }

  if (msg.includes("GEMINI_API_KEY is not configured")) {
    return { status: 400, message: msg };
  }
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID")) {
    return {
      status: 403,
      message: "Gemini API key was rejected. Please verify your key in Settings > Secrets.",
    };
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message: "Gemini API rate limit or quota reached. Please wait a moment and try again.",
    };
  }
  if (msg.includes("503") || msg.includes("UNAVAILABLE") || msg.toLowerCase().includes("high demand")) {
    return {
      status: 503,
      message: "AI model is temporarily experiencing high demand. Please retry in a few seconds.",
    };
  }
  return { status: 500, message: msg || "Unexpected server error." };
}

function isRetryableGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("timeout") ||
    msg.includes("econnreset") ||
    msg.includes("500")
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timeout after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI["models"]["generateContent"]>[0]
) {
  const primaryModel = params.model;
  const fallbackModel =
    primaryModel === "gemini-4-hydrogen" || primaryModel === "gemini-3.5-transcribe"
      ? "gemini-3.1-flash-lite"
      : null;

  let lastErr: unknown;
  const primaryTimeoutMs = fallbackModel ? 35000 : 60000;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withTimeout(
        ai.models.generateContent(params),
        primaryTimeoutMs,
        String(primaryModel)
      );
    } catch (err) {
      lastErr = err;
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      // On 503 high demand or stall timeout, immediately fall back when a fallback model exists
      if (
        fallbackModel &&
        (msg.includes("503") ||
          msg.includes("unavailable") ||
          msg.includes("high demand") ||
          msg.includes("timeout"))
      ) {
        break;
      }
      if (!isRetryableGeminiError(err)) throw err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }

  if (fallbackModel) {
    const nextConfig = params.config ? { ...params.config } : undefined;
    if (
      nextConfig?.thinkingConfig &&
      (nextConfig.thinkingConfig as { thinkingLevel?: unknown }).thinkingLevel === ThinkingLevel.XHIGH
    ) {
      nextConfig.thinkingConfig = {
        ...nextConfig.thinkingConfig,
        thinkingLevel: ThinkingLevel.HIGH,
      };
    }
    return await ai.models.generateContent({
      ...params,
      model: fallbackModel,
      ...(nextConfig ? { config: nextConfig } : {}),
    });
  }

  throw lastErr;
}

function parseAiJson<T>(rawText: string | undefined, fallback: T): T {
  const cleaned = (rawText ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return fallback;
  return JSON.parse(cleaned) as T;
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  // Block private IPv4 ranges
  const ipv4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

async function runFfmpegRemux(inputUrl: string, outPath: string): Promise<void> {
  const args = [
    "-y",
    "-protocol_whitelist",
    "file,http,https,tcp,tls,crypto",
    "-i",
    inputUrl,
    "-t",
    "1800",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "24",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    outPath,
  ];
  await spawnPromise("ffmpeg", args, { timeoutMs: 300000 });
}

interface SpeechWindow {
  start: number;
  end: number;
}

interface WordToken {
  id: string;
  text: string;
  start: number;
  end: number;
  deleted?: boolean;
  filler?: boolean;
}

const FILLER_WORDS = new Set([
  "um",
  "uh",
  "erm",
  "ah",
  "like",
  "basically",
  "actually",
  "literally",
  "honestly",
  "so",
  "right",
]);

function alignWordsToWindows(
  rawText: string,
  windows: SpeechWindow[],
  totalDuration: number
): WordToken[] {
  const tokens = rawText
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

  if (tokens.length === 0) return [];

  const activeWindows =
    windows.length > 0
      ? windows.filter((w) => w.end > w.start + 0.04)
      : [{ start: 0.1, end: Math.max(1, totalDuration - 0.1) }];

  const totalSpeakSec = activeWindows.reduce((acc, w) => acc + (w.end - w.start), 0);
  const weights = tokens.map((t) => Math.max(2, t.replace(/[^a-zA-Z0-9]/g, "").length + 1.5));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const result: WordToken[] = [];
  let winIdx = 0;
  let winCursor = activeWindows[0].start;

  for (let i = 0; i < tokens.length; i++) {
    const wordDur = (weights[i] / totalWeight) * totalSpeakSec;
    while (
      winIdx < activeWindows.length - 1 &&
      winCursor >= activeWindows[winIdx].end - 0.01
    ) {
      winIdx++;
      winCursor = activeWindows[winIdx].start;
    }

    const w = activeWindows[winIdx];
    const start = Number(winCursor.toFixed(3));
    const end = Number(Math.min(w.end, Math.max(start + 0.08, start + wordDur)).toFixed(3));
    winCursor = end;

    const cleanLower = tokens[i].toLowerCase().replace(/[^a-z']/g, "");
    result.push({
      id: `w_${i}`,
      text: tokens[i],
      start,
      end,
      deleted: false,
      filler: FILLER_WORDS.has(cleanLower),
    });
  }

  return result;
}

async function createServer() {
  fs.mkdirSync(path.join(process.cwd(), "public", "jobs"), { recursive: true });
  const app = express();
  app.set("trust proxy", true);

  const allowedOrigins = (process.env.CORS_ORIGINS ?? "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes("*") || allowedOrigins.includes(origin))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    } else if (allowedOrigins.includes("*")) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With, X-ClipForge-Filename, X-ClipForge-Meta, X-ClipForge-Upload-Id, X-ClipForge-Chunk-Index, X-ClipForge-Total-Chunks, X-ClipForge-Cookie-Id"
    );
    res.setHeader(
      "Access-Control-Expose-Headers",
      "X-ClipForge-Title, X-ClipForge-Duration, X-ClipForge-Export-Url, X-ClipForge-Filename"
    );

    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }

    const isHtmlRequest =
      req.method === "GET" &&
      (req.path === "/" ||
        req.path.endsWith(".html") ||
        String(req.headers.accept || "").includes("text/html"));
    if (req.path.startsWith("/api/") || isHtmlRequest) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    }

    if (req.path.startsWith("/api/")) {
      const startMs = Date.now();
      res.on("finish", () => {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            method: req.method,
            path: req.path,
            status: res.statusCode,
            ms: Date.now() - startMs,
          })
        );
      });
    }
    next();
  });

  app.use(
    "/downloads",
    express.static(PUBLIC_DOWNLOADS_DIR, {
      fallthrough: false,
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader("Accept-Ranges", "bytes");
      },
    })
  );
  app.use(
    "/downloads",
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (!res.headersSent) res.status(404).json({ error: "Download file not found." });
    }
  );
  app.use(
    "/exports",
    express.static(PUBLIC_EXPORTS_DIR, {
      fallthrough: false,
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader("Accept-Ranges", "bytes");
      },
    })
  );
  app.use(
    "/exports",
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (!res.headersSent) res.status(404).json({ error: "Exported clip not found." });
    }
  );
  app.use(
    "/clips",
    express.static(PUBLIC_CLIPS_DIR, {
      fallthrough: false,
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader("Accept-Ranges", "bytes");
      },
    })
  );
  app.use(
    "/clips",
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (!res.headersSent) res.status(404).json({ error: "Clip file not found." });
    }
  );
  app.use(
    "/assets",
    express.static(PUBLIC_ASSETS_DIR, {
      fallthrough: false,
    })
  );
  app.use(
    "/music",
    express.static(PUBLIC_MUSIC_DIR, {
      fallthrough: false,
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader("Accept-Ranges", "bytes");
      },
    })
  );
  app.use(
    "/music",
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (!res.headersSent) res.status(404).json({ error: "Audio track not found." });
    }
  );

  // Upload/cache raw source media (supports chunked streaming for 10 GB+ videos)
  app.post(
    "/api/media/cache",
    express.raw({ type: "*/*", limit: "500mb" }),
    (req, res) => {
      req.setTimeout(0);
      res.setTimeout(0);
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: "Empty media upload." });
          return;
        }
        const rawName = String(req.headers["x-clipforge-filename"] || "source.mp4");
        const decodedName = decodeURIComponent(rawName);
        const extMatch = decodedName
          .toLowerCase()
          .match(/\.(mp4|webm|mov|m4v|mkv|mp3|wav|m4a|ogg|aac|png|jpg|jpeg|webp)$/);
        const ext = extMatch ? `.${extMatch[1]}` : ".mp4";

        const uploadId = String(req.headers["x-clipforge-upload-id"] || "").trim();
        const totalChunks = Number(req.headers["x-clipforge-total-chunks"] || 0);
        const chunkIndex = Number(req.headers["x-clipforge-chunk-index"] || 0);

        if (!uploadId || chunkIndex === 0) {
          pruneOldMediaCache();
        }

        if (uploadId && totalChunks > 1) {
          if (!/^[0-9a-zA-Z_-]{8,64}$/.test(uploadId)) {
            res.status(400).json({ error: "Invalid upload ID." });
            return;
          }
          const partPath = path.join(MEDIA_CACHE_DIR, `upload_${uploadId}.part`);
          if (chunkIndex === 0) {
            fs.writeFileSync(partPath, req.body);
          } else {
            fs.appendFileSync(partPath, req.body);
          }
          if (chunkIndex + 1 < totalChunks) {
            res.json({ received: chunkIndex + 1 });
            return;
          }
          const mediaId = crypto.randomUUID();
          const finalPath = path.join(MEDIA_CACHE_DIR, `${mediaId}${ext}`);
          fs.renameSync(partPath, finalPath);
          registerCachedMedia(mediaId, finalPath);
          res.json({ mediaId });
          return;
        }

        const mediaId = crypto.randomUUID();
        const targetPath = path.join(MEDIA_CACHE_DIR, `${mediaId}${ext}`);
        fs.writeFileSync(targetPath, req.body);
        registerCachedMedia(mediaId, targetPath);
        res.json({ mediaId });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Could not cache media on server.",
        });
      }
    }
  );

  // Direct local video or Brazilian Phonk audio upload endpoint (strict extension allowlist + path confinement)
  app.post(
    "/api/upload-media",
    express.raw({ type: "*/*", limit: "500mb" }),
    async (req, res) => {
      req.setTimeout(0);
      res.setTimeout(0);
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: "Empty media file uploaded." });
          return;
        }
        const targetRaw = String(
          req.headers["x-clipforge-target"] || req.query.target || ""
        )
          .trim()
          .toLowerCase();
        const rawName = decodeURIComponent(
          String(req.headers["x-clipforge-filename"] || "uploaded-media")
        );
        const lowerName = rawName.toLowerCase();
        const isAudioTarget =
          targetRaw === "music" ||
          (!targetRaw && /\.(mp3|wav|m4a|ogg|aac)$/i.test(lowerName));

        if (isAudioTarget) {
          const extMatch = lowerName.match(/\.(mp3|wav|m4a|ogg|aac)$/);
          if (!extMatch) {
            res.status(400).json({
              error: "Unsupported audio extension. Upload .mp3, .wav, .m4a, .ogg, or .aac.",
            });
            return;
          }
          const ext = `.${extMatch[1]}`;
          const slug = sanitizeFilenameSlug(rawName.replace(/\.[^.]+$/, ""), "phonk-track");
          const finalName = `${slug}-${crypto.randomUUID().slice(0, 6)}${ext}`;
          const destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, finalName);
          if (!destPath) {
            res.status(400).json({ error: "Invalid audio filename." });
            return;
          }
          fs.writeFileSync(destPath, req.body);
          const st = fs.statSync(destPath);
          let duration = 0;
          try {
            const probed = await probeMediaStreams(destPath);
            if (probed.duration > 0) duration = Number(probed.duration.toFixed(2));
          } catch {
            duration = 0;
          }
          const track: DiskMusicTrack = {
            id: finalName,
            filename: finalName,
            title: finalName.replace(/-[0-9a-f]{6}\.[^.]+$/i, "").replace(/[-_]+/g, " ").trim(),
            url: `/music/${encodeURIComponent(finalName)}`,
            duration,
            sizeBytes: st.size,
            createdAt: Math.round(st.mtimeMs),
          };
          upsertMusicLibraryTrack(track);
          res.json({
            ok: true,
            target: "music",
            track,
            tracks: await listMusicTracksOnDisk(),
          });
          return;
        }

        const extMatch = lowerName.match(/\.(mp4|mov|webm|m4v|mkv)$/);
        if (!extMatch) {
          res.status(400).json({
            error: "Unsupported video extension. Upload .mp4, .mov, .webm, .m4v, or .mkv.",
          });
          return;
        }
        const ext = `.${extMatch[1]}`;
        pruneOldMediaCache();
        const mediaId = crypto.randomUUID();
        const destPath = resolveConfinedPath(MEDIA_CACHE_DIR, `${mediaId}${ext}`);
        if (!destPath) {
          res.status(400).json({ error: "Invalid video filename." });
          return;
        }
        fs.writeFileSync(destPath, req.body);
        registerCachedMedia(mediaId, destPath);
        const st = fs.statSync(destPath);
        let duration = 0;
        let width = 1280;
        let height = 720;
        try {
          const probed = await probeMediaStreams(destPath);
          if (probed.duration > 0) duration = Number(probed.duration.toFixed(2));
          if (probed.width > 0) width = probed.width;
          if (probed.height > 0) height = probed.height;
        } catch {
          // non-fatal probe fallback
        }
        res.json({
          ok: true,
          target: "video",
          mediaId,
          filename: rawName,
          sizeBytes: st.size,
          duration,
          width,
          height,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Failed to upload media.",
        });
      }
    }
  );

  // Per-session temporary YouTube cookies.txt storage (never shared across users or bundled in repo)
  app.get("/api/cookies/status", (req, res) => {
    try {
      const sessionId =
        req.headers["x-clipforge-cookie-id"] ||
        (typeof req.query.sessionId === "string" ? req.query.sessionId : "");
      const cookiePath = getSessionCookieFilePath(sessionId);
      const cleanId = sanitizeCookieSessionId(sessionId);
      const entry = cleanId ? sessionCookiesMap.get(cleanId) : undefined;
      res.json({
        exists: Boolean(cookiePath),
        sizeBytes: cookiePath && entry ? entry.sizeBytes : 0,
        updatedAt: cookiePath && entry ? entry.updatedAt : null,
        proxyConfigured: Boolean(String(process.env.PROXY_URL || "").trim()),
      });
    } catch {
      res.status(500).json({ error: "Could not check session cookies status." });
    }
  });

  app.post(
    "/api/cookies/upload",
    express.raw({ type: "*/*", limit: "2mb" }),
    (req, res) => {
      try {
        pruneExpiredSessionCookies();
        let cookieText = "";
        if (Buffer.isBuffer(req.body)) {
          if (req.body.includes(0)) {
            res.status(400).json({ error: "Invalid cookies.txt file (binary content detected)." });
            return;
          }
          cookieText = req.body.toString("utf8");
        } else if (req.body && typeof req.body === "object" && "content" in req.body) {
          cookieText = String((req.body as { content?: unknown }).content ?? "");
        }

        const trimmed = cookieText.trim();
        if (!trimmed) {
          res.status(400).json({ error: "Uploaded cookies.txt file is empty." });
          return;
        }
        if (trimmed.length > 2 * 1024 * 1024) {
          res.status(400).json({ error: "cookies.txt file exceeds 2 MB limit." });
          return;
        }

        const requestedId = sanitizeCookieSessionId(
          req.headers["x-clipforge-cookie-id"] ||
            (typeof req.query.sessionId === "string" ? req.query.sessionId : "")
        );
        const sessionId = requestedId || `cs_${crypto.randomUUID().replace(/-/g, "")}`;
        const filePath = path.join(SESSION_COOKIES_DIR, `${sessionId}.txt`);

        fs.writeFileSync(filePath, `${cookieText.replace(/\r\n/g, "\n").trimEnd()}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        const st = fs.statSync(filePath);
        const updatedAt = Date.now();
        sessionCookiesMap.set(sessionId, {
          filePath,
          sizeBytes: st.size,
          updatedAt,
        });

        res.json({
          ok: true,
          sessionId,
          exists: true,
          sizeBytes: st.size,
          updatedAt,
        });
      } catch {
        res.status(500).json({ error: "Could not store session cookies.txt." });
      }
    }
  );

  app.delete("/api/cookies", (req, res) => {
    try {
      const sessionId = sanitizeCookieSessionId(
        req.headers["x-clipforge-cookie-id"] ||
          (typeof req.query.sessionId === "string" ? req.query.sessionId : "")
      );
      if (sessionId) {
        const entry = sessionCookiesMap.get(sessionId);
        if (entry?.filePath && fs.existsSync(entry.filePath)) {
          fs.rmSync(entry.filePath, { force: true });
        }
        sessionCookiesMap.delete(sessionId);
      }
      res.json({ ok: true, exists: false });
    } catch {
      res.status(500).json({ error: "Could not clear session cookies." });
    }
  });

  // Direct browser-downloaded video upload -> FFprobe + Gemini AI + FFmpeg 9:16 highlight clipping + Phonk mixing
  app.post(
    "/api/upload-and-clip",
    express.raw({ type: "*/*", limit: "500mb" }),
    async (req, res) => {
      req.setTimeout(0);
      res.setTimeout(0);

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");

      const emit = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify(payload)}\n`);
        }
      };
      const emitProgress = (step: string, percent: number) => {
        emit({ type: "progress", step, percent });
      };
      const pingTimer = setInterval(() => emit({ type: "ping" }), 12000);

      const jobId =
        String(req.query.jobId || "").trim() ||
        `up_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          throw new Error("Empty video file uploaded.");
        }

        const rawName = decodeURIComponent(
          String(
            req.headers["x-clipforge-filename"] ||
              req.query.filename ||
              "youtube-video.mp4"
          )
        );
        const extMatch = rawName.toLowerCase().match(/\.(mp4|mov|webm|m4v|mkv)$/);
        if (!extMatch) {
          throw new Error(
            "Unsupported video extension. Upload .mp4, .mov, .webm, .m4v, or .mkv."
          );
        }
        const ext = `.${extMatch[1]}`;

        pruneOldMediaCache();
        const mediaId = crypto.randomUUID();
        const destPath = resolveConfinedPath(MEDIA_CACHE_DIR, `${mediaId}${ext}`);
        if (!destPath) {
          throw new Error("Invalid video filename.");
        }
        fs.writeFileSync(destPath, req.body);
        registerCachedMedia(mediaId, destPath);

        const projectName = String(
          req.query.projectName || rawName.replace(/\.[^.]+$/, "") || "Studio Video"
        ).trim();
        const aspectRatio = String(req.query.aspectRatio || "9:16").trim();
        const format = String(
          req.query.format || mapAspectRatioToFormat(aspectRatio).format
        ).trim();
        const suggestion = String(req.query.suggestion || "").trim();
        const effectiveMusic = String(
          req.query.musicTrack || req.query.musicFilename || ""
        ).trim();
        const musicVolume = Number.isFinite(Number(req.query.musicVolume))
          ? Number(req.query.musicVolume)
          : 0.75;
        const originalVolume = Number.isFinite(Number(req.query.originalVolume))
          ? Number(req.query.originalVolume)
          : 0.35;
        const muteOriginal = String(req.query.muteOriginal || "") === "true";
        const loopSyncFade = String(req.query.loopSyncFade || "true") !== "false";
        const musicVibe = String(req.query.musicVibe || "normal").trim();

        emitProgress(
          suggestion
            ? "2/3 Applying your Clip Suggestion..."
            : "2/3 Detecting viral highlights with Gemini...",
          56
        );
        updateBackgroundJob(jobId, {
          status: "analyzing",
          progress: "2/3 Detecting viral highlights with Gemini...",
        });

        const result = await autoGenerateClipsFromMedia({
          inputPath: destPath,
          mediaId,
          projectName,
          platform: "YouTube",
          aspectRatio,
          format,
          suggestion,
          musicFilename: effectiveMusic,
          musicVolume,
          originalVolume,
          muteOriginal,
          loopSyncFade,
          musicVibe,
          jobId,
          onProgress: emitProgress,
        });

        const finalPayload = {
          mode: result.mode,
          platform: result.platform,
          title: result.title,
          mediaId: result.mediaId,
          duration: result.duration,
          width: result.width,
          height: result.height,
          aspectRatio: result.aspectRatio,
          clips: result.clips,
          exports: result.exports,
          clipUrls: result.clipUrls,
        };
        updateBackgroundJob(jobId, {
          status: "done",
          progress: `Completed ${result.clips.length} highlight clips`,
          clips: result.clips,
          result: finalPayload,
        });
        emit({ type: "done", ...finalPayload });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to clip uploaded video.";
        setYoutubeJobStep(jobId, msg, true, msg);
        updateBackgroundJob(jobId, { status: "error", progress: msg, error: msg });
        emit({ type: "error", message: msg });
      } finally {
        clearInterval(pingTimer);
        if (!res.writableEnded) res.end();
      }
    }
  );

  app.use(express.json({ limit: "500mb" }));
  app.use(express.urlencoded({ limit: "500mb", extended: true }));

  function buildWavBuffer(pcmBuffer: Buffer, sampleRate = 16000): Buffer {
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + pcmBuffer.length, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(pcmBuffer.length, 40);
    return Buffer.concat([header, pcmBuffer]);
  }

  // Server-side FFmpeg audio & waveform extractor for large multi-GB videos (10 GB+)
  app.post("/api/media/extract-audio", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const mediaId = String((req.body as { mediaId?: string })?.mediaId || "").trim();
    const inputPath = findCachedMedia(mediaId);
    if (!inputPath) {
      res.status(404).json({ error: "Cached media not found or expired." });
      return;
    }

    const meta = await probeMediaStreams(inputPath);
    if (!ffmpegAvailable || !meta.hasAudio) {
      res.json({
        duration: meta.duration || 1,
        width: meta.width,
        height: meta.height,
        waveform: Array.from({ length: 120 }, () => 0.14),
        speechWindows: [],
        audioChunks: [],
      });
      return;
    }

    const pcmPath = path.join(os.tmpdir(), `clipforge_pcm_${crypto.randomUUID()}.pcm`);
    try {
      await spawnPromise(
        "ffmpeg",
        [
          "-y",
          "-i",
          inputPath,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-f",
          "s16le",
          pcmPath,
        ],
        { timeoutMs: 600000 }
      );

      const stat = fs.statSync(pcmPath);
      const totalSamples = Math.floor(stat.size / 2);
      const sr = 16000;
      const duration = meta.duration > 0 ? meta.duration : Math.max(1, totalSamples / sr);

      // Compute 120-bar waveform & 50ms RMS energy frames in bounded RAM
      const barsCount = 120;
      const samplesPerBar = Math.max(1, Math.floor(totalSamples / barsCount));
      const frameSamples = 800; // 50ms @ 16kHz
      const frameCount = Math.floor(totalSamples / frameSamples);

      const barSums = new Float64Array(barsCount);
      const barCounts = new Uint32Array(barsCount);
      const rmsList: number[] = new Array(frameCount).fill(0);
      let peakRms = 0;

      const fd = fs.openSync(pcmPath, "r");
      try {
        const readBuf = Buffer.allocUnsafe(frameSamples * 2 * 100); // 100 frames (5s) per read
        let sampleOffset = 0;
        let frameIdx = 0;
        let leftover = Buffer.alloc(0);

        while (true) {
          const bytesRead = fs.readSync(fd, readBuf, 0, readBuf.length, null);
          if (bytesRead <= 0) break;
          const combined =
            leftover.length > 0
              ? Buffer.concat([leftover, readBuf.subarray(0, bytesRead)])
              : readBuf.subarray(0, bytesRead);

          const usableFrames = Math.floor(combined.length / (frameSamples * 2));
          const usedBytes = usableFrames * frameSamples * 2;
          leftover = Buffer.from(combined.subarray(usedBytes));

          for (let f = 0; f < usableFrames && frameIdx < frameCount; f++) {
            const base = f * frameSamples * 2;
            let sq = 0;
            for (let i = 0; i < frameSamples; i++) {
              const s = combined.readInt16LE(base + i * 2) / 32768;
              sq += s * s;
              const barIdx = Math.min(barsCount - 1, Math.floor(sampleOffset / samplesPerBar));
              barSums[barIdx] += Math.abs(s);
              barCounts[barIdx]++;
              sampleOffset++;
            }
            const rms = Math.sqrt(sq / frameSamples);
            rmsList[frameIdx++] = rms;
            if (rms > peakRms) peakRms = rms;
          }
        }

        const waveformRaw = Array.from({ length: barsCount }, (_, i) =>
          barCounts[i] > 0 ? barSums[i] / barCounts[i] : 0
        );
        const maxBar = Math.max(0.001, ...waveformRaw);
        const waveform = waveformRaw.map((v) => Math.max(0.06, Math.min(1, v / maxBar)));

        const frameSec = 0.05;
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

        // Slice into 180-second (3-min) 16kHz mono WAV chunks (max 40 chunks = 2 hours)
        // Return inline base64 only for <=2 chunks; for longer videos return chunkSchedule so JSON stays <20KB
        const CHUNK_SEC = 180;
        const maxChunks = 40;
        const scheduleAll: Array<{
          startOffset: number;
          duration: number;
          byteStart: number;
          byteLen: number;
          speechWindows: SpeechWindow[];
        }> = [];

        const bytesPerSec = sr * 2;
        for (
          let offsetSec = 0;
          offsetSec < duration && scheduleAll.length < maxChunks;
          offsetSec += CHUNK_SEC
        ) {
          const endSec = Math.min(duration, offsetSec + CHUNK_SEC);
          const byteStart = Math.floor(offsetSec * bytesPerSec);
          const byteLen = Math.min(stat.size - byteStart, Math.floor((endSec - offsetSec) * bytesPerSec));
          if (byteLen < sr * 0.4) continue;

          const localWindows = rawWindows
            .filter((w) => w.end > offsetSec && w.start < endSec)
            .map((w) => ({
              start: Math.max(0, w.start - offsetSec),
              end: Math.min(endSec - offsetSec, w.end - offsetSec),
            }));

          scheduleAll.push({
            startOffset: offsetSec,
            duration: endSec - offsetSec,
            byteStart,
            byteLen,
            speechWindows: localWindows,
          });
        }

        const audioChunks: Array<{
          startOffset: number;
          duration: number;
          audioBase64: string;
          mimeType: string;
          speechWindows: SpeechWindow[];
        }> = [];
        const chunkSchedule: Array<{
          startOffset: number;
          duration: number;
          speechWindows: SpeechWindow[];
        }> = [];

        if (scheduleAll.length <= 2) {
          for (const item of scheduleAll) {
            const pcmChunk = Buffer.allocUnsafe(item.byteLen);
            const actual = fs.readSync(fd, pcmChunk, 0, item.byteLen, item.byteStart);
            if (actual < sr * 0.4) continue;
            const wavBuf = buildWavBuffer(pcmChunk.subarray(0, actual), sr);
            audioChunks.push({
              startOffset: item.startOffset,
              duration: item.duration,
              audioBase64: wavBuf.toString("base64"),
              mimeType: "audio/wav",
              speechWindows: item.speechWindows,
            });
          }
        } else {
          for (const item of scheduleAll) {
            chunkSchedule.push({
              startOffset: item.startOffset,
              duration: item.duration,
              speechWindows: item.speechWindows,
            });
          }
        }

        res.json({
          duration,
          width: meta.width,
          height: meta.height,
          waveform,
          speechWindows: rawWindows,
          audioChunks,
          chunkSchedule,
        });
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      res.json({
        duration: meta.duration || 1,
        width: meta.width,
        height: meta.height,
        waveform: Array.from({ length: 120 }, () => 0.14),
        speechWindows: [],
        audioChunks: [],
        chunkSchedule: [],
      });
    } finally {
      fs.unlink(pcmPath, () => {});
    }
  });

  // Persistent Phonk / Funk MP3 library backed by public/music/library.json + disk verification
  app.get("/api/music", async (_req, res) => {
    const tracks = await listMusicTracksOnDisk();
    res.json({ tracks });
  });

  // Download real Brazilian Funk / Phonk MP3 tracks from YouTube URL or search query via yt-dlp + FFmpeg
  app.post("/api/music/download", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    try {
      const {
        queryOrUrl = "",
        fetchTrending = false,
        cookieSessionId: bodyCookieId = "",
      } = (req.body ?? {}) as {
        queryOrUrl?: string;
        fetchTrending?: boolean;
        cookieSessionId?: string;
      };
      const reqCookieSessionId = sanitizeCookieSessionId(
        req.headers["x-clipforge-cookie-id"] || bodyCookieId
      );

      const existingTracks = await listMusicTracksOnDisk();
      if (!fetchTrending && queryOrUrl.trim()) {
        const alreadySavedTrack = findSavedMusicTrackForInput(queryOrUrl, existingTracks);
        if (alreadySavedTrack) {
          res.json({
            downloaded: [alreadySavedTrack],
            alreadySaved: true,
            message: "Saved in Library (Ready)",
            tracks: existingTracks,
          });
          return;
        }
      }

    const downloadSingleMp3 = async (
      target: string
    ): Promise<{ track: DiskMusicTrack; alreadySaved: boolean }> => {
      const cleanTarget = target.trim();
      const latestTracks = await listMusicTracksOnDisk();
      const preMatched = findSavedMusicTrackForInput(cleanTarget, latestTracks);
      if (preMatched) {
        return { track: preMatched, alreadySaved: true };
      }

      let finalTarget = cleanTarget;
      let storedSourceUrl: string | undefined;
      if (/^https?:\/\//i.test(cleanTarget)) {
        const parsed = new URL(cleanTarget);
        if (isBlockedHostname(parsed.hostname)) {
          throw new Error("Private or local network URLs are not allowed.");
        }
        const host = parsed.hostname.toLowerCase();
        if (!host.includes("youtube.com") && !host.includes("youtu.be")) {
          throw new Error("Only YouTube URLs or song search queries are supported.");
        }
        storedSourceUrl = cleanTarget;
      } else if (/^ytsearch\d*:/i.test(cleanTarget)) {
        finalTarget = cleanTarget;
        storedSourceUrl = cleanTarget;
      } else {
        const safeQuery = cleanTarget.replace(/[^\p{L}\p{N}\s\-_+&]/gu, " ").trim().slice(0, 100);
        if (!safeQuery) throw new Error("Please enter a track name or YouTube URL.");
        finalTarget = `ytsearch1:${safeQuery} brazilian phonk`;
        storedSourceUrl = finalTarget;
      }

      prepareYtDlpTargetDirsAndCleanup();
      const beforeFiles = new Set(fs.readdirSync(PUBLIC_MUSIC_DIR));
      const outTmpl = path.join(PUBLIC_MUSIC_DIR, "%(title).80B.%(ext)s");
      const { stdout } = await runYtDlp(
        [
          "--no-part",
          "--concurrent-fragments",
          "1",
          "--no-cache-dir",
          "--js-runtimes",
          `node:${process.execPath}`,
          "--no-warnings",
          "--restrict-filenames",
          "-x",
          "--audio-format",
          "mp3",
          "--audio-quality",
          "0",
          "--max-filesize",
          "60M",
          "--print",
          "after_move:filepath",
          "-o",
          outTmpl,
          "--",
          finalTarget,
        ],
        { timeoutMs: 180000, cookieSessionId: reqCookieSessionId }
      );

      const printedPath = stdout
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();

      let destPath: string | null = null;
      if (printedPath && fs.existsSync(printedPath)) {
        destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, path.basename(printedPath));
      }
      if (!destPath || !fs.existsSync(destPath)) {
        const newFiles = fs
          .readdirSync(PUBLIC_MUSIC_DIR)
          .filter((f) => !beforeFiles.has(f) && /\.(mp3|m4a|wav|ogg|aac)$/i.test(f));
        if (newFiles.length > 0) {
          destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, newFiles[0]);
        }
      }
      if (!destPath || !fs.existsSync(destPath)) {
        const fallbackList = await listMusicTracksOnDisk();
        if (fallbackList[0]) return { track: fallbackList[0], alreadySaved: false };
        throw new Error("yt-dlp completed without writing an MP3 file to public/music/.");
      }

      const destName = path.basename(destPath);
      const st = fs.statSync(destPath);
      let duration = 0;
      try {
        const probed = await probeMediaStreams(destPath);
        if (probed.duration > 0) duration = Number(probed.duration.toFixed(2));
      } catch {
        duration = 0;
      }

      const track: DiskMusicTrack = {
        id: destName,
        filename: destName,
        title: destName.replace(/\.[^.]+$/i, "").replace(/[-_]+/g, " ").trim(),
        url: `/music/${encodeURIComponent(destName)}`,
        duration,
        sizeBytes: st.size,
        ...(storedSourceUrl ? { sourceUrl: storedSourceUrl } : {}),
        createdAt: Math.round(st.mtimeMs),
      };
      upsertMusicLibraryTrack(track);
      return { track, alreadySaved: false };
    };

      const downloaded: DiskMusicTrack[] = [];
      if (fetchTrending) {
        if (existingTracks.length >= 3) {
          res.json({
            downloaded: [],
            alreadySaved: true,
            tracks: existingTracks,
            message: "Saved in Library (Ready)",
          });
          return;
        }
        const queries = [
          "ytsearch1:Montagem Mysterious Game brazilian phonk",
          "ytsearch1:Automotivo Bibi Fogosa brazilian phonk",
          "ytsearch1:Montagem Coral brazilian phonk",
        ];
        let lastError = "";
        for (const q of queries) {
          try {
            const { track } = await downloadSingleMp3(q);
            downloaded.push(track);
          } catch (e) {
            lastError = e instanceof Error ? e.message : String(e);
          }
        }
        if (downloaded.length === 0) {
          res.status(502).json({
            error: lastError || "Could not download trending Phonk tracks.",
            stderr: lastError,
          });
          return;
        }
        res.json({ downloaded, alreadySaved: false, tracks: await listMusicTracksOnDisk() });
        return;
      }

      const { track, alreadySaved } = await downloadSingleMp3(queryOrUrl);
      downloaded.push(track);
      res.json({
        downloaded,
        alreadySaved,
        message: alreadySaved ? "Saved in Library (Ready)" : undefined,
        tracks: await listMusicTracksOnDisk(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to download Phonk MP3 track.";
      res.status(422).json({
        error: msg,
        stderr: msg,
      });
    }
  });

  // 1-Click Preset / GTA 6 Trending Phonk Pack MP3 Auto-Search & Permanent Disk Save
  app.post("/api/music/download-preset", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const body = (req.body ?? {}) as {
      title?: unknown;
      category?: unknown;
      presetId?: unknown;
    };

    const rawTitle = typeof body.title === "string" ? body.title : "";
    const cleanTitle = rawTitle.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160);
    if (!cleanTitle) {
      res.status(400).json({ error: "Preset track title is required." });
      return;
    }

    const cleanCategory =
      typeof body.category === "string"
        ? body.category.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80)
        : "";
    const cleanPresetId =
      typeof body.presetId === "string"
        ? sanitizeFilenameSlug(body.presetId, "").slice(0, 80)
        : "";

    try {
      const existingTracks = await listMusicTracksOnDisk();
      const alreadySavedTrack = findSavedMusicTrackForInput(
        cleanTitle,
        existingTracks,
        cleanPresetId || undefined
      );
      if (alreadySavedTrack) {
        let resolvedTrack = alreadySavedTrack;
        if (
          (cleanCategory && alreadySavedTrack.category !== cleanCategory) ||
          (cleanPresetId && alreadySavedTrack.presetId !== cleanPresetId)
        ) {
          resolvedTrack = {
            ...alreadySavedTrack,
            ...(cleanCategory ? { category: cleanCategory } : {}),
            ...(cleanPresetId ? { presetId: cleanPresetId } : {}),
          };
          upsertMusicLibraryTrack(resolvedTrack);
        }
        res.json({
          track: resolvedTrack,
          downloaded: [resolvedTrack],
          alreadySaved: true,
          message: "Saved (Ready)",
          tracks: await listMusicTracksOnDisk(),
        });
        return;
      }

      prepareYtDlpTargetDirsAndCleanup();
      const searchTarget = `ytsearch1:${cleanTitle} official audio`;
      const beforeFiles = new Set(fs.readdirSync(PUBLIC_MUSIC_DIR));
      const outTmpl = path.join(PUBLIC_MUSIC_DIR, "%(title).80B.%(ext)s");

      const { stdout } = await runYtDlp(
        [
          "--no-part",
          "--concurrent-fragments",
          "1",
          "--no-cache-dir",
          "--js-runtimes",
          `node:${process.execPath}`,
          "--no-warnings",
          "--restrict-filenames",
          "-x",
          "--audio-format",
          "mp3",
          "--audio-quality",
          "0",
          "--max-filesize",
          "60M",
          "--print",
          "after_move:filepath",
          "-o",
          outTmpl,
          "--",
          searchTarget,
        ],
        {
          timeoutMs: 180000,
          cookieSessionId: sanitizeCookieSessionId(req.headers["x-clipforge-cookie-id"]),
        }
      );

      const printedPath = stdout
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();

      let destPath: string | null = null;
      if (printedPath && fs.existsSync(printedPath)) {
        destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, path.basename(printedPath));
      }
      if (!destPath || !fs.existsSync(destPath)) {
        const newFiles = fs
          .readdirSync(PUBLIC_MUSIC_DIR)
          .filter((f) => !beforeFiles.has(f) && /\.(mp3|m4a|wav|ogg|aac)$/i.test(f));
        if (newFiles.length > 0) {
          destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, newFiles[0]);
        }
      }
      if (!destPath || !fs.existsSync(destPath)) {
        throw new Error("yt-dlp completed without writing a preset MP3 file to public/music/.");
      }

      const destName = path.basename(destPath);
      const st = fs.statSync(destPath);
      let duration = 0;
      try {
        const probed = await probeMediaStreams(destPath);
        if (probed.duration > 0) duration = Number(probed.duration.toFixed(2));
      } catch {
        duration = 0;
      }

      const track: DiskMusicTrack = {
        id: cleanPresetId || destName,
        ...(cleanPresetId ? { presetId: cleanPresetId } : {}),
        filename: destName,
        title: cleanTitle,
        ...(cleanCategory ? { category: cleanCategory } : {}),
        url: `/music/${encodeURIComponent(destName)}`,
        duration,
        sizeBytes: st.size,
        sourceUrl: searchTarget,
        createdAt: Math.round(st.mtimeMs),
      };
      upsertMusicLibraryTrack(track);

      res.json({
        track,
        downloaded: [track],
        alreadySaved: false,
        tracks: await listMusicTracksOnDisk(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to download preset Phonk MP3.";
      res.status(422).json({
        error: msg,
        stderr: msg,
      });
    }
  });

  app.post(
    "/api/music/upload",
    express.raw({ type: "*/*", limit: "80mb" }),
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: "Empty audio file." });
          return;
        }
        const rawName = decodeURIComponent(
          String(req.headers["x-clipforge-filename"] || `phonk-track-${Date.now()}.mp3`)
        );
        const extMatch = rawName.toLowerCase().match(/\.(mp3|wav|m4a|ogg)$/);
        const ext = extMatch ? `.${extMatch[1]}` : ".mp3";
        const slug = sanitizeFilenameSlug(rawName.replace(/\.[^.]+$/, ""), "phonk-track");
        const finalName = `${slug}-${crypto.randomUUID().slice(0, 6)}${ext}`;
        const destPath = resolveConfinedPath(PUBLIC_MUSIC_DIR, finalName);
        if (!destPath) {
          res.status(400).json({ error: "Invalid audio filename." });
          return;
        }
        fs.writeFileSync(destPath, req.body);
        const st = fs.statSync(destPath);
        let duration = 0;
        try {
          const probed = await probeMediaStreams(destPath);
          if (probed.duration > 0) duration = Number(probed.duration.toFixed(2));
        } catch {
          duration = 0;
        }
        const track: DiskMusicTrack = {
          id: finalName,
          filename: finalName,
          title: finalName.replace(/-[0-9a-f]{6}\.[^.]+$/i, "").replace(/[-_]+/g, " ").trim(),
          url: `/music/${encodeURIComponent(finalName)}`,
          duration,
          sizeBytes: st.size,
          createdAt: Math.round(st.mtimeMs),
        };
        upsertMusicLibraryTrack(track);
        res.json({ track, tracks: await listMusicTracksOnDisk() });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Failed to save uploaded MP3 track.",
        });
      }
    }
  );

  app.delete("/api/music/:filename", async (req, res) => {
    const resolved = resolveConfinedPath(PUBLIC_MUSIC_DIR, req.params.filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: "Track not found." });
      return;
    }
    fs.unlinkSync(resolved);
    removeMusicFromLibrary(req.params.filename);
    res.json({ ok: true, tracks: await listMusicTracksOnDisk() });
  });

  app.post("/api/music/detect-beat", async (req, res) => {
    try {
      const filename = path.basename(String((req.body as { filename?: string })?.filename || "").trim());
      if (!filename) {
        res.status(400).json({ error: "Music filename is required." });
        return;
      }
      const resolved = resolveConfinedPath(PUBLIC_MUSIC_DIR, filename);
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(404).json({ error: "Music track not found on disk." });
        return;
      }
      const meta = await probeMediaStreams(resolved).catch(() => ({ duration: 30, hasAudio: true, width: 0, height: 0 }));
      const duration = Math.max(1, Number(meta.duration || 30));

      let dropTime = 0;
      if (ffmpegAvailable) {
        try {
          const { stdout } = await spawnPromise(
            "ffmpeg",
            [
              "-t",
              "45",
              "-i",
              resolved,
              "-af",
              "lowpass=f=150,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-",
              "-f",
              "null",
              "-",
            ],
            { timeoutMs: 20000 }
          );
          const buckets = new Map<number, { sumDb: number; count: number }>();
          let curTime = 0;
          for (const line of stdout.split(/\r?\n/)) {
            const tm = line.match(/pts_time:(\d+(?:\.\d+)?)/);
            if (tm) {
              curTime = Number(tm[1]);
              continue;
            }
            const rm = line.match(/RMS_level=([-\d.]+)/);
            if (rm) {
              const db = Number(rm[1]);
              if (Number.isFinite(db)) {
                const bIdx = Math.floor(curTime / 0.25);
                const prev = buckets.get(bIdx) || { sumDb: 0, count: 0 };
                prev.sumDb += db;
                prev.count += 1;
                buckets.set(bIdx, prev);
              }
            }
          }

          const entries = Array.from(buckets.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([idx, v]) => ({
              t: Number((idx * 0.25).toFixed(2)),
              avgDb: v.sumDb / Math.max(1, v.count),
            }));

          let bestScore = -999;
          for (let i = 3; i < entries.length; i++) {
            const e = entries[i];
            if (e.t < 0.8 || e.t > Math.max(2, duration - 1.5)) continue;
            const prevWindow = entries.slice(Math.max(0, i - 4), i);
            const prevAvg =
              prevWindow.reduce((acc, x) => acc + x.avgDb, 0) / Math.max(1, prevWindow.length);
            const jump = Math.max(0, e.avgDb - prevAvg);
            const score = e.avgDb + jump * 0.65;
            if (score > bestScore) {
              bestScore = score;
              dropTime = e.t;
            }
          }
        } catch {
          dropTime = 0;
        }
      }

      res.json({
        ok: true,
        filename,
        dropTime: Number(Math.max(0, Math.min(duration - 0.5, dropTime)).toFixed(1)),
        duration,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to analyze beat drop.",
      });
    }
  });

  // Unlimited disk-backed Library read directly from public/exports/ + public/library.json
  app.get("/api/library", async (_req, res) => {
    const exportsList = await listLibraryExportsOnDisk();
    res.json({ exports: exportsList, storageMode: "disk" });
  });

  // Save rendered export directly into public/exports/ on disk (no browser storage cap)
  app.post(
    "/api/library/save",
    express.raw({ type: "*/*", limit: "500mb" }),
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: "Empty export file." });
          return;
        }
        const rawFilename = decodeURIComponent(
          String(req.headers["x-clipforge-filename"] || `clip-${Date.now()}.mp4`)
        );
        const extMatch = rawFilename.toLowerCase().match(/\.(mp4|webm|mov)$/);
        const ext = extMatch ? `.${extMatch[1]}` : ".mp4";
        const baseSlug = sanitizeFilenameSlug(rawFilename.replace(/\.[^.]+$/, ""), "clip");
        const finalFilename = `${baseSlug}-${crypto.randomUUID().slice(0, 6)}${ext}`;
        const targetPath = resolveConfinedPath(PUBLIC_EXPORTS_DIR, finalFilename);
        if (!targetPath) {
          res.status(400).json({ error: "Invalid export filename." });
          return;
        }

        let metaInput: Partial<DiskExportMetadata> = {};
        const metaHeader = req.headers["x-clipforge-meta"];
        if (typeof metaHeader === "string" && metaHeader.trim()) {
          try {
            metaInput = JSON.parse(decodeURIComponent(metaHeader)) as Partial<DiskExportMetadata>;
          } catch {
            metaInput = {};
          }
        }

        fs.writeFileSync(targetPath, req.body);
        const st = fs.statSync(targetPath);
        let seconds = Number(metaInput.seconds || 0);
        if (seconds <= 0 && ffmpegAvailable) {
          const probed = await probeMediaStreams(targetPath);
          seconds = probed.duration || 0;
        }

        const record: DiskExportMetadata = {
          id: String(metaInput.id || `exp_${Date.now()}`),
          projectId: String(metaInput.projectId || "disk"),
          projectName: String(metaInput.projectName || "Local Studio"),
          clipId: metaInput.clipId,
          title: String(metaInput.title || baseSlug),
          format: String(metaInput.format || "shorts"),
          seconds: Number((seconds || 0).toFixed(1)),
          sizeBytes: st.size,
          mimeType: ext === ".webm" ? "video/webm" : "video/mp4",
          createdAt: Number(metaInput.createdAt || Date.now()),
          start: metaInput.start,
          end: metaInput.end,
          viralScore: metaInput.viralScore,
          filename: finalFilename,
          fileUrl: `/exports/${encodeURIComponent(finalFilename)}`,
        };
        fs.writeFileSync(`${targetPath}.meta.json`, JSON.stringify(record, null, 2));
        upsertLibraryJsonRecords([record]);
        res.json({ record });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Failed to save export to disk.",
        });
      }
    }
  );

  app.get("/api/download-clip/:filename", (req, res) => {
    const rawParam = String(req.params.filename || "").trim();
    const safeFilename = path.basename(rawParam);
    if (!safeFilename || safeFilename.endsWith(".meta.json")) {
      res.status(400).json({ error: "Invalid clip filename." });
      return;
    }
    const candidates = [
      resolveConfinedPath(PUBLIC_CLIPS_DIR, safeFilename),
      resolveConfinedPath(PUBLIC_EXPORTS_DIR, safeFilename),
    ].filter((p): p is string => Boolean(p));
    const resolved = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
    if (candidates.length === 0) {
      res.status(400).json({ error: "Invalid clip filename." });
      return;
    }
    if (!resolved) {
      res.status(404).json({ error: "Clip file not found." });
      return;
    }
    const ext = path.extname(safeFilename).toLowerCase();
    const contentType = ext === ".webm" ? "video/webm" : "video/mp4";
    const cleanDownloadName = safeFilename.replace(/[^a-zA-Z0-9._-]/g, "_");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${cleanDownloadName}"`);
    res.download(resolved, cleanDownloadName, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: "Failed to download clip." });
      }
    });
  });

  app.get("/api/download-app-zip", async (_req, res) => {
    try {
      const rootDir = process.cwd();
      const zip = new JSZip();
      const EXCLUDED_DIRS = new Set([
        "node_modules",
        "dist",
        ".git",
        ".aistudio",
        "public/clips",
        "public/downloads",
        "public/exports",
        "public/media-cache",
        "public/jobs",
        "public/music",
      ]);
      const EXCLUDED_FILES = new Set([
        ".env",
        ".env.local",
        ".env.production",
        ".env.development",
        "cookies.txt",
        "public/library.json",
      ]);
      const EXCLUDED_EXTS = new Set([
        ".exe",
        ".zip",
        ".mp4",
        ".webm",
        ".mov",
        ".mkv",
        ".mp3",
        ".wav",
        ".log",
        ".tmp",
      ]);

      const addDirToZip = (absDir: string, relDir: string) => {
        const entries = fs.readdirSync(absDir, { withFileTypes: true });
        for (const entry of entries) {
          const absPath = path.join(absDir, entry.name);
          const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
          const normalizedRel = relPath.replace(/\\/g, "/");

          if (entry.isDirectory()) {
            if (EXCLUDED_DIRS.has(entry.name) || EXCLUDED_DIRS.has(normalizedRel)) {
              continue;
            }
            addDirToZip(absPath, normalizedRel);
            continue;
          }

          if (!entry.isFile()) continue;
          const lowerName = entry.name.toLowerCase();
          const ext = path.extname(lowerName);
          if (
            EXCLUDED_FILES.has(entry.name) ||
            EXCLUDED_FILES.has(normalizedRel) ||
            lowerName.startsWith(".env.") && lowerName !== ".env.example" ||
            EXCLUDED_EXTS.has(ext)
          ) {
            continue;
          }

          zip.file(normalizedRel, fs.readFileSync(absPath));
        }
      };

      addDirToZip(rootDir, "");
      const zipBuffer = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="ClipForgeAI-App.zip"');
      res.setHeader("Content-Length", String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to build app zip archive.",
      });
    }
  });

  app.delete("/api/library/:filename", (req, res) => {
    const candidates = [
      resolveConfinedPath(PUBLIC_EXPORTS_DIR, req.params.filename),
      resolveConfinedPath(PUBLIC_CLIPS_DIR, req.params.filename),
    ].filter((p): p is string => Boolean(p));
    if (candidates.length === 0) {
      res.status(400).json({ error: "Invalid export filename." });
      return;
    }
    for (const resolved of candidates) {
      if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
      if (fs.existsSync(`${resolved}.meta.json`)) fs.unlinkSync(`${resolved}.meta.json`);
    }
    removeLibraryJsonRecord(req.params.filename);
    res.json({ ok: true });
  });

  app.delete("/api/library", (_req, res) => {
    try {
      for (const dir of [PUBLIC_EXPORTS_DIR, PUBLIC_CLIPS_DIR]) {
        if (!fs.existsSync(dir)) continue;
        for (const file of fs.readdirSync(dir)) {
          const full = resolveConfinedPath(dir, file);
          if (full && fs.existsSync(full)) fs.unlinkSync(full);
        }
      }
      writeLibraryJsonRecords([]);
    } catch {
      // ignore cleanup failures
    }
    res.json({ ok: true });
  });

  app.get("/api/media/stream/:mediaId", (req, res) => {
    const inputPath = findCachedMedia(String(req.params.mediaId || "").trim());
    if (!inputPath) {
      res.status(404).end("Media not found");
      return;
    }

    const stat = fs.statSync(inputPath);
    const total = stat.size;
    const ext = path.extname(inputPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      ".mp4": "video/mp4",
      ".m4v": "video/mp4",
      ".mov": "video/quicktime",
      ".webm": "video/webm",
      ".mkv": "video/x-matroska",
    };
    const contentType = mimeMap[ext] || "video/mp4";
    const range = req.headers.range;

    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      if (!match) {
        res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1);
      if (start >= total || start > end) {
        res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Length", String(end - start + 1));
      res.setHeader("Content-Type", contentType);
      fs.createReadStream(inputPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Length", String(total));
    res.setHeader("Content-Type", contentType);
    fs.createReadStream(inputPath).pipe(res);
  });

  app.get("/api/media/resolve-source", (req, res) => {
    const requestedMediaId = String(req.query.mediaId || "").trim();
    const sourceUrl = String(req.query.sourceUrl || "").trim();

    if (requestedMediaId) {
      const found = findCachedMedia(requestedMediaId);
      if (found) {
        const inDownloads = path.resolve(found).startsWith(path.resolve(PUBLIC_DOWNLOADS_DIR) + path.sep);
        res.json({
          available: true,
          mediaId: requestedMediaId,
          streamUrl: `/api/media/stream/${requestedMediaId}`,
          downloadedFileUrl: inDownloads
            ? `/downloads/${encodeURIComponent(path.basename(found))}`
            : undefined,
        });
        return;
      }
    }

    const videoId = parseYoutubeVideoId(sourceUrl);
    if (videoId) {
      const existingDownload = findExistingDownloadedVideo(videoId);
      if (existingDownload) {
        const assignedMediaId = /^[0-9a-f-]{36}$/i.test(requestedMediaId)
          ? requestedMediaId
          : crypto.randomUUID();
        registerCachedMedia(assignedMediaId, existingDownload);
        res.json({
          available: true,
          mediaId: assignedMediaId,
          streamUrl: `/api/media/stream/${assignedMediaId}`,
          downloadedFileUrl: `/downloads/${encodeURIComponent(path.basename(existingDownload))}`,
        });
        return;
      }
    }

    res.json({
      available: false,
      canRestoreYoutube: Boolean(videoId),
      videoId: videoId || undefined,
    });
  });

  app.post("/api/media/restore-youtube", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const {
      url = "",
      mediaId: requestedMediaId = "",
      stream = false,
    } = (req.body ?? {}) as {
      url?: string;
      mediaId?: string;
      stream?: boolean;
    };

    const cleanUrl = String(url || "").trim();
    const videoId = parseYoutubeVideoId(cleanUrl);
    if (!videoId) {
      res.status(400).json({ error: "A valid YouTube URL is required to restore the video stream." });
      return;
    }

    const jobId = `restore_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    updateBackgroundJob(jobId, {
      status: "downloading",
      progress: "Restoring YouTube video stream...",
    });

    const runRestore = async (emitProgress: (msg: string, pct: number) => void) => {
      let downloadedPath = findExistingDownloadedVideo(videoId) || "";
      if (!downloadedPath) {
        prepareYtDlpTargetDirsAndCleanup();
        cleanStaleDownloadArtifacts(videoId);
        const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const outTemplate = path.join(PUBLIC_DOWNLOADS_DIR, "%(id)s.%(ext)s");
        const ytArgs = [
          "--no-part",
          "--concurrent-fragments",
          "1",
          "--no-cache-dir",
          "--js-runtimes",
          `node:${process.execPath}`,
          "--newline",
          "--retries",
          "10",
          "--fragment-retries",
          "10",
          "--socket-timeout",
          "30",
          "-f",
          "bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080]/bv*[height<=1080]+ba/b[height<=1080]/best",
          "--merge-output-format",
          "mp4",
          "--print",
          "after_move:filepath",
          "-o",
          outTemplate,
          "--",
          canonicalUrl,
        ];
        const { stdout } = await runYtDlp(ytArgs, {
          timeoutMs: 1200000,
          cookieSessionId: sanitizeCookieSessionId(req.headers["x-clipforge-cookie-id"]),
          onStdoutLine: (line) => {
            const dlMatch = line.match(
              /\[download\]\s+(\d+(?:\.\d+)?%)(?:\s+of\s+(\S+))?(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i
            );
            if (dlMatch) {
              const pctStr = dlMatch[1];
              const pctNum = Math.round(Number.parseFloat(pctStr) || 25);
              const eta = dlMatch[4] ? ` · ETA ${dlMatch[4]}` : "";
              const stepMsg = `Restoring video stream... (${pctStr}${eta})`;
              emitProgress(stepMsg, Math.max(10, Math.min(90, pctNum)));
              updateBackgroundJob(jobId, {
                status: "downloading",
                progress: stepMsg,
              });
            }
          },
        });
        const printed = stdout
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .pop();
        if (printed && isUsableMediaFile(printed)) {
          downloadedPath = printed;
        } else {
          downloadedPath = findExistingDownloadedVideo(videoId) || "";
        }
      }

      if (!downloadedPath || !fs.existsSync(downloadedPath)) {
        throw new Error("Could not restore YouTube video file onto server storage.");
      }

      const targetMediaId = /^[0-9a-f-]{36}$/i.test(requestedMediaId.trim())
        ? requestedMediaId.trim()
        : crypto.randomUUID();
      registerCachedMedia(targetMediaId, downloadedPath);
      const meta = await probeMediaStreams(downloadedPath);
      const downloadedFileUrl = `/downloads/${encodeURIComponent(path.basename(downloadedPath))}`;

      const resultPayload = {
        mediaId: targetMediaId,
        downloadedFileUrl,
        streamUrl: `/api/media/stream/${targetMediaId}`,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
      };
      updateBackgroundJob(jobId, {
        status: "done",
        progress: "Video stream restored",
        result: resultPayload,
      });
      return resultPayload;
    };

    if (stream) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      const writeNdjson = (obj: Record<string, unknown>) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`);
      };
      const pingTimer = setInterval(() => writeNdjson({ type: "ping" }), 12000);
      writeNdjson({ type: "progress", step: "Restoring YouTube video stream...", percent: 12 });
      try {
        const resultPayload = await runRestore((step, percent) =>
          writeNdjson({ type: "progress", step, percent })
        );
        writeNdjson({ type: "done", ...resultPayload });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not restore YouTube video stream.";
        updateBackgroundJob(jobId, { status: "error", progress: msg, error: msg });
        writeNdjson({ type: "error", message: msg });
      } finally {
        clearInterval(pingTimer);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    res.status(202).json({ jobId });
    void runRestore(() => {}).catch((err) => {
      const msg = err instanceof Error ? err.message : "Could not restore YouTube video stream.";
      updateBackgroundJob(jobId, {
        status: "error",
        progress: msg,
        error: msg,
      });
    });
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      ffmpegAvailable,
      version: SERVER_BUILD_VERSION,
    });
  });

  app.get("/api/version", (_req, res) => {
    res.json({
      version: SERVER_BUILD_VERSION,
      startedAt: SERVER_STARTED_AT,
    });
  });

  const SYNC_ROOT_ALLOWLIST = new Set([
    "server.ts",
    "index.html",
    "package.json",
    "vite.config.ts",
    "tsconfig.json",
  ]);
  const SYNC_FORBIDDEN_NAMES = new Set([
    ".env",
    "yt-dlp.exe",
    "yt-dlp.conf",
    "yt-dlp",
  ]);
  const SYNC_FORBIDDEN_DIRS = new Set(["public", "node_modules", "dist", ".git"]);
  const SYNC_SRC_EXTENSIONS = new Set([".ts", ".tsx", ".css", ".json"]);

  function isSafeSyncSourceRelPath(rawPath: string): string | null {
    const norm = String(rawPath || "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .trim();
    if (!norm || norm.includes("\0") || norm.includes("..") || /^[a-zA-Z]:/.test(norm)) {
      return null;
    }
    const parts = norm.split("/").filter(Boolean);
    if (parts.length === 0) return null;
    const baseLower = parts[parts.length - 1].toLowerCase();
    if (baseLower.startsWith(".env") || SYNC_FORBIDDEN_NAMES.has(baseLower)) {
      return null;
    }
    if (parts.some((p) => SYNC_FORBIDDEN_DIRS.has(p.toLowerCase()))) {
      return null;
    }
    if (parts.length === 1) {
      return SYNC_ROOT_ALLOWLIST.has(norm) ? norm : null;
    }
    if (parts[0] !== "src") return null;
    const ext = path.extname(norm).toLowerCase();
    if (!SYNC_SRC_EXTENSIONS.has(ext)) return null;
    const rootDir = path.resolve(process.cwd());
    const resolved = path.resolve(rootDir, norm);
    if (!resolved.startsWith(rootDir + path.sep)) return null;
    return norm;
  }

  function collectSyncBundleFiles(): Record<string, string> {
    const rootDir = path.resolve(process.cwd());
    const out: Record<string, string> = {};
    for (const rootFile of SYNC_ROOT_ALLOWLIST) {
      const full = path.join(rootDir, rootFile);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        out[rootFile] = fs.readFileSync(full, "utf8");
      }
    }
    const walkSrc = (dir: string, relPrefix: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = `${relPrefix}/${entry.name}`;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkSrc(full, rel);
        } else if (entry.isFile() && isSafeSyncSourceRelPath(rel)) {
          out[rel] = fs.readFileSync(full, "utf8");
        }
      }
    };
    walkSrc(path.join(rootDir, "src"), "src");
    return out;
  }

  app.get("/api/bundle-source", (_req, res) => {
    try {
      const files = collectSyncBundleFiles();
      res.json({
        ok: true,
        version: SERVER_BUILD_VERSION,
        fileCount: Object.keys(files).length,
        files,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to bundle project source files.",
      });
    }
  });

  app.post("/api/sync-update", (req, res) => {
    try {
      const body = req.body as { files?: unknown } | undefined;
      if (!body || !body.files || typeof body.files !== "object" || Array.isArray(body.files)) {
        res.status(400).json({ error: "Expected payload { files: Record<string, string> }." });
        return;
      }

      const entries = Object.entries(body.files as Record<string, unknown>);
      if (entries.length === 0 || entries.length > 250) {
        res.status(400).json({ error: "Sync payload must include between 1 and 250 source files." });
        return;
      }

      const rootDir = path.resolve(process.cwd());
      const validated: Array<{ rel: string; abs: string; content: string }> = [];
      let totalBytes = 0;

      for (const [rawKey, rawVal] of entries) {
        const safeRel = isSafeSyncSourceRelPath(rawKey);
        if (!safeRel) {
          res.status(400).json({
            error: `Blocked unsafe or non-source file path in sync payload: ${rawKey}`,
          });
          return;
        }
        if (typeof rawVal !== "string") {
          res.status(400).json({ error: `Invalid content type for ${safeRel}.` });
          return;
        }
        totalBytes += Buffer.byteLength(rawVal, "utf8");
        if (totalBytes > 4 * 1024 * 1024) {
          res.status(413).json({ error: "Sync payload exceeds 4 MB safety limit." });
          return;
        }
        const absPath = path.resolve(rootDir, safeRel);
        if (!absPath.startsWith(rootDir + path.sep)) {
          res.status(400).json({ error: `Path escaped workspace root: ${safeRel}` });
          return;
        }
        validated.push({ rel: safeRel, abs: absPath, content: rawVal });
      }

      for (const item of validated) {
        fs.mkdirSync(path.dirname(item.abs), { recursive: true });
        fs.writeFileSync(item.abs, item.content, "utf8");
      }

      SERVER_BUILD_VERSION = String(Date.now());
      res.json({
        ok: true,
        updatedCount: validated.length,
        updatedFiles: validated.map((v) => v.rel),
        preserved: [".env", "yt-dlp.exe", "yt-dlp.conf", "public/"],
        version: SERVER_BUILD_VERSION,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to apply sync update.",
      });
    }
  });

  // Server-side FFmpeg timeline & clip renderer with transitions, pro audio, color grade, brand kit, hook banner, progress bar & captions
  app.post("/api/render-ffmpeg", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);

    if (!ffmpegAvailable) {
      res.status(503).json({ error: "FFmpeg is not available on this server." });
      return;
    }

    const body = (req.body ?? {}) as {
      mediaId?: string;
      segments?: Array<{ start: number; end: number; speed?: number; volume?: number }>;
      words?: WordToken[];
      customCaptions?: Array<{ id?: string; start: number; end: number; text: string }>;
      format?: string;
      verticalMode?: string;
      burnSubtitles?: boolean;
      captionStyle?: string;
      captionPosition?: string;
      captionConfig?: {
        fontFamily?: string;
        fontSize?: string;
        textColor?: string;
        bgColor?: string;
        accentColor?: string;
      };
      fade?: boolean;
      normalizeAudio?: boolean;
      denoise?: boolean;
      voiceBoost?: boolean;
      musicMediaId?: string;
      musicFilename?: string;
      musicVibe?: string;
      musicVolume?: number;
      musicDucking?: boolean;
      saveToLibrary?: boolean;
      clipTitle?: string;
      projectId?: string;
      projectName?: string;
      clipId?: string;
      viralScore?: number;
      colorGrade?: {
        preset?: string;
        brightness?: number;
        contrast?: number;
        saturation?: number;
        sharpen?: boolean;
      };
      hookBanner?: {
        enabled?: boolean;
        text?: string;
        durationSec?: number;
        style?: string;
      };
      progressBar?: {
        enabled?: boolean;
        position?: string;
        colorHex?: string;
      };
      transition?: string;
      transitionDuration?: number;
      audioCrossfade?: boolean;
      panOffset?: number;
      watermark?: string;
      watermarkPosition?: string;
      logoMediaId?: string;
    };

    const mediaId = String(body.mediaId || "").trim();
    const inputPath = findCachedMedia(mediaId);
    if (!inputPath) {
      res.status(404).json({ error: "Cached media not found or expired." });
      return;
    }

    const musicFromPublic = body.musicFilename
      ? resolveConfinedPath(PUBLIC_MUSIC_DIR, String(body.musicFilename))
      : null;
    const musicPath =
      (musicFromPublic && fs.existsSync(musicFromPublic) ? musicFromPublic : null) ||
      (body.musicMediaId ? findCachedMedia(String(body.musicMediaId).trim()) : null);
    const musicVibe = String(body.musicVibe || "normal");
    const logoPath = body.logoMediaId ? findCachedMedia(String(body.logoMediaId).trim()) : null;

    const rawSegments = Array.isArray(body.segments) ? body.segments : [];
    const segments = rawSegments
      .map((s) => ({
        start: Math.max(0, Number(s.start) || 0),
        end: Math.max(0, Number(s.end) || 0),
        speed: Math.max(0.5, Math.min(2.0, Number(s.speed) || 1)),
        volume: Math.max(0, Math.min(2.0, s.volume !== undefined ? Number(s.volume) : 1)),
      }))
      .filter((s) => s.end - s.start >= 0.15);

    if (segments.length === 0) {
      res.status(400).json({ error: "No valid clip segments supplied." });
      return;
    }

    const allowedFormats = new Set(["1440p", "1080p", "shorts_1440", "shorts", "square", "720p"]);
    const format = allowedFormats.has(String(body.format)) ? String(body.format) : "1080p";
    const vertical = format === "shorts" || format === "shorts_1440";
    const isSquare = format === "square";
    const dims: Record<string, [number, number]> = {
      "1440p": [2560, 1440],
      "1080p": [1920, 1080],
      shorts_1440: [1440, 2560],
      shorts: [1080, 1920],
      square: [1080, 1080],
      "720p": [1280, 720],
    };
    const [outW, outH] = dims[format] || [1920, 1080];
    const verticalMode = body.verticalMode === "crop" ? "crop" : "blur";
    const panOffset = Math.max(-1, Math.min(1, Number(body.panOffset) || 0));
    const transition = String(body.transition || "cut");
    const requestedTd = Math.max(0.15, Math.min(1.2, Number(body.transitionDuration) || 0.45));
    const audioCrossfade = body.audioCrossfade !== false;
    const burnSubtitles = Boolean(body.burnSubtitles);
    const captionStyle = String(body.captionStyle || "violet");
    const captionPosition = String(body.captionPosition || "bottom");
    const fade = Boolean(body.fade);
    const normalizeAudio = Boolean(body.normalizeAudio);
    const denoise = Boolean(body.denoise);
    const voiceBoost = Boolean(body.voiceBoost);
    const musicVolume = Math.max(0.02, Math.min(0.8, Number(body.musicVolume) || 0.22));
    const musicDucking = body.musicDucking !== false;
    const watermark = String(body.watermark || "").trim().slice(0, 60);
    const wmPos = String(body.watermarkPosition || "top-right");

    const colorGrade = body.colorGrade ?? {};
    const gradePreset = String(colorGrade.preset || "none");
    const gradeBrightness = Math.max(-0.25, Math.min(0.25, Number(colorGrade.brightness) || 0));
    const gradeContrast = Math.max(0.75, Math.min(1.45, Number(colorGrade.contrast ?? 1) || 1));
    const gradeSaturation = Math.max(0, Math.min(1.6, Number(colorGrade.saturation ?? 1) || 1));
    const gradeSharpen = Boolean(colorGrade.sharpen);

    const hookBanner = body.hookBanner ?? {};
    const hookEnabled = Boolean(hookBanner.enabled && String(hookBanner.text || "").trim());
    const hookText = String(hookBanner.text || "").trim().slice(0, 80);
    const hookDur = Math.max(1.0, Math.min(6.0, Number(hookBanner.durationSec) || 3.0));
    const hookStyle = String(hookBanner.style || "violet");

    const progressBar = body.progressBar ?? {};
    const barEnabled = Boolean(progressBar.enabled);
    const barPosition = progressBar.position === "top" ? "top" : "bottom";
    const barHexRaw = String(progressBar.colorHex || "#8B5CF6").trim();
    const barHex = /^#[0-9a-fA-F]{6}$/.test(barHexRaw) ? barHexRaw : "#8B5CF6";

    const XFADE_MAP: Record<string, string> = {
      crossfade: "fade",
      dip: "fadeblack",
      slide: "slideleft",
      wipe: "wiperight",
      zoom: "circleopen",
      blur: "hblur",
      flash: "fadewhite",
    };

    const escapeDrawtext = (txt: string) =>
      txt
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
        .replace(/:/g, "\\:")
        .replace(/%/g, "\\%");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipforge_render_"));
    const outPath = path.join(tmpDir, "output.mp4");

    try {
      const { hasAudio } = await probeMediaStreams(inputPath);
      const filterParts: string[] = [];

      const extraInputs: string[] = [];
      let musicInputIdx = -1;
      let logoInputIdx = -1;
      if (musicPath) {
        musicInputIdx = 1 + extraInputs.length / 2; // track index (2 args or 4 args)
        // Compute exact input index cleanly
      }

      const cliInputs: string[] = ["-fflags", "+genpts", "-i", inputPath];
      let nextInputIdx = 1;
      if (musicPath) {
        musicInputIdx = nextInputIdx++;
        cliInputs.push("-stream_loop", "-1", "-i", musicPath);
      }
      if (logoPath) {
        logoInputIdx = nextInputIdx++;
        cliInputs.push("-i", logoPath);
      }

      const segDurs = segments.map((s) => (s.end - s.start) / s.speed);

      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        const baseTrim = `[0:v]trim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},setpts=(PTS-STARTPTS)/${s.speed.toFixed(3)},fps=30`;
        if ((vertical || isSquare) && verticalMode === "blur") {
          filterParts.push(
            `${baseTrim},split=2[vbg_in_${i}][vfg_in_${i}]`,
            `[vbg_in_${i}]scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${outW}:${outH},boxblur=24:6,eq=brightness=-0.16[vbg_${i}]`,
            `[vfg_in_${i}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease:flags=lanczos[vfg_${i}]`,
            `[vbg_${i}][vfg_${i}]overlay=(W-w)/2:(H-h)/2,format=yuv420p,setsar=1,settb=AVTB[v${i}]`
          );
        } else {
          const panRatio = (0.5 + panOffset * 0.5).toFixed(3);
          filterParts.push(
            `${baseTrim},scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${outW}:${outH}:'(in_w-out_w)*${panRatio}':'(in_h-out_h)/2',format=yuv420p,setsar=1,settb=AVTB[v${i}]`
          );
        }

        if (hasAudio) {
          filterParts.push(
            `[0:a]atrim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},asetpts=PTS-STARTPTS,atempo=${s.speed.toFixed(3)},volume=${s.volume.toFixed(2)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
          );
        }
      }

      let vCur = "v0";
      let aCur = "a0";
      const segOutStarts: number[] = [0];
      let timelineDur = segDurs[0];
      const useXfade = segments.length > 1 && Boolean(XFADE_MAP[transition]);

      if (segments.length > 1 && !useXfade) {
        for (let i = 1; i < segments.length; i++) {
          segOutStarts.push(timelineDur);
          timelineDur += segDurs[i];
        }
        if (hasAudio) {
          const pairs = segments.map((_, i) => `[v${i}][a${i}]`).join("");
          filterParts.push(`${pairs}concat=n=${segments.length}:v=1:a=1[vc][ac]`);
          aCur = "ac";
        } else {
          const vInputs = segments.map((_, i) => `[v${i}]`).join("");
          filterParts.push(`${vInputs}concat=n=${segments.length}:v=1:a=0[vc]`);
        }
        vCur = "vc";
      } else if (useXfade) {
        const xfadeName = XFADE_MAP[transition];
        for (let i = 1; i < segments.length; i++) {
          const td = Math.max(0.08, Math.min(requestedTd, segDurs[i - 1] * 0.42, segDurs[i] * 0.42));
          const offset = Math.max(0.05, timelineDur - td);
          segOutStarts.push(offset);
          timelineDur = offset + segDurs[i];

          const nextV = `vx${i}`;
          filterParts.push(
            `[${vCur}][v${i}]xfade=transition=${xfadeName}:duration=${td.toFixed(3)}:offset=${offset.toFixed(3)}[${nextV}]`
          );
          vCur = nextV;

          if (hasAudio) {
            const nextA = `ax${i}`;
            const curves = audioCrossfade ? "c1=tri:c2=tri" : "c1=nofade:c2=nofade";
            filterParts.push(
              `[${aCur}][a${i}]acrossfade=d=${td.toFixed(3)}:${curves}[${nextA}]`
            );
            aCur = nextA;
          }
        }
      }

      // Color grading & Cinema LUT simulation (eq + colorbalance + unsharp)
      const gradeChain: string[] = [];
      let eqB = gradeBrightness;
      let eqC = gradeContrast;
      let eqS = gradeSaturation;
      if (gradePreset === "studio") {
        eqC = Math.min(1.5, eqC * 1.07);
        eqS = Math.min(1.7, eqS * 1.1);
        gradeChain.push("colorbalance=rm=0.02:rh=0.02");
      } else if (gradePreset === "neon_purple") {
        eqC = Math.min(1.5, eqC * 1.12);
        eqS = Math.min(1.7, eqS * 1.18);
        gradeChain.push("colorbalance=bs=0.08:rs=0.04:bm=0.07:rm=0.04:bh=0.04");
      } else if (gradePreset === "cinema") {
        eqC = Math.min(1.5, eqC * 1.1);
        eqS = Math.min(1.7, eqS * 0.94);
        gradeChain.push("colorbalance=bs=0.06:gs=0.02:rs=-0.04:rh=0.05:gh=0.02");
      } else if (gradePreset === "noir") {
        eqC = Math.min(1.55, eqC * 1.2);
        eqS = 0;
      }
      if (
        Math.abs(eqB) > 0.005 ||
        Math.abs(eqC - 1) > 0.005 ||
        Math.abs(eqS - 1) > 0.005
      ) {
        gradeChain.unshift(
          `eq=brightness=${eqB.toFixed(3)}:contrast=${eqC.toFixed(3)}:saturation=${eqS.toFixed(3)}`
        );
      }
      if (gradeSharpen || gradePreset === "studio") {
        gradeChain.push("unsharp=5:5:0.65:5:5:0.0");
      }
      if (gradeChain.length > 0) {
        filterParts.push(`[${vCur}]${gradeChain.join(",")},format=yuv420p[vgrade]`);
        vCur = "vgrade";
      }

      // Post-processing video overlays (subtitles, hook banner, watermark, transitions & fade)
      const postV: string[] = [];
      if (burnSubtitles) {
        const events: Array<{
          phraseStart: number;
          phraseEnd: number;
          words: Array<{ text: string; start: number; end: number }>;
        }> = [];

        if (Array.isArray(body.customCaptions) && body.customCaptions.length > 0) {
          for (const line of body.customCaptions) {
            const cleanText = String(line.text || "").trim();
            if (!cleanText) continue;
            for (let i = 0; i < segments.length; i++) {
              const s = segments[i];
              if (line.end <= s.start || line.start >= s.end) continue;
              const locS = segOutStarts[i] + (Math.max(s.start, Number(line.start) || 0) - s.start) / s.speed;
              const locE =
                segOutStarts[i] +
                Math.max(0.2, (Math.min(s.end, Number(line.end) || s.end) - s.start) / s.speed);
              const toks = cleanText.split(/\s+/).filter(Boolean);
              const step = Math.max(0.05, (locE - locS) / Math.max(1, toks.length));
              events.push({
                phraseStart: locS,
                phraseEnd: locE,
                words: toks.map((txt, idx) => ({
                  text: txt,
                  start: locS + idx * step,
                  end: locS + (idx + 1) * step,
                })),
              });
            }
          }
        } else if (Array.isArray(body.words) && body.words.length > 0) {
          const activeWords = body.words.filter((w) => !w.deleted);
          const remapped: Array<{ text: string; start: number; end: number }> = [];
          for (let i = 0; i < segments.length; i++) {
            const s = segments[i];
            const outStartOffset = segOutStarts[i];
            for (const w of activeWords) {
              if (w.end <= s.start || w.start >= s.end) continue;
              const locS = (Math.max(s.start, w.start) - s.start) / s.speed;
              const locE = (Math.min(s.end, w.end) - s.start) / s.speed;
              remapped.push({
                text: w.text,
                start: outStartOffset + locS,
                end: outStartOffset + Math.max(locS + 0.05, locE),
              });
            }
          }
          remapped.sort((a, b) => a.start - b.start);

          const maxWords = vertical ? 3 : 6;
          let cur: Array<{ text: string; start: number; end: number }> = [];
          for (const w of remapped) {
            const prev = cur[cur.length - 1];
            if (
              cur.length > 0 &&
              (cur.length >= maxWords || w.start - prev.end > 0.7 || /[.!?]$/.test(prev.text))
            ) {
              events.push({ phraseStart: cur[0].start, phraseEnd: prev.end + 0.12, words: cur });
              cur = [];
            }
            cur.push(w);
          }
          if (cur.length > 0) {
            events.push({
              phraseStart: cur[0].start,
              phraseEnd: cur[cur.length - 1].end + 0.12,
              words: cur,
            });
          }
        }

        if (events.length > 0) {
          const assContent = buildAssSubtitlesFile({
            outW,
            outH,
            vertical,
            captionStyle,
            captionPosition,
            captionConfig: body.captionConfig,
            events,
          });
          fs.writeFileSync(path.join(tmpDir, "subs.ass"), assContent, "utf-8");
          postV.push("ass=subs.ass");
        }
      }

      if (hookEnabled) {
        const activeHookDur = Math.min(hookDur, Math.max(0.8, timelineDur - 0.1));
        const bannerColors: Record<string, string> = {
          violet: "0x6D28D9@0.92",
          amber: "0xD97706@0.94",
          crimson: "0xDC2626@0.92",
          dark: "0x110E1C@0.92",
        };
        const boxColor = bannerColors[hookStyle] || bannerColors.violet;
        const boxX = Math.round(outW * 0.07);
        const boxW = Math.round(outW * 0.86);
        const boxY = Math.round(outH * (vertical ? 0.08 : 0.05));
        const fsSize = vertical ? Math.round(outW * 0.046) : Math.round(outH * 0.044);
        const boxH = Math.round(fsSize * 2.0);
        const textY = boxY + Math.round((boxH - fsSize) / 2);
        postV.push(
          `drawbox=x=${boxX}:y=${boxY}:w=${boxW}:h=${boxH}:color=${boxColor}:t=fill:enable='between(t,0,${activeHookDur.toFixed(2)})'`,
          `drawtext=text='${escapeDrawtext(hookText)}':x=(w-tw)/2:y=${textY}:fontsize=${fsSize}:fontcolor=white:shadowcolor=black@0.7:shadowx=1:shadowy=1:enable='between(t,0,${activeHookDur.toFixed(2)})'`
        );
      }

      if (watermark) {
        const wmSize = Math.max(16, Math.round(outW * 0.024));
        const pad = 26;
        const wmX = wmPos.includes("left") ? `${pad}` : `w-tw-${pad}`;
        const wmY = wmPos.includes("bottom") ? `h-th-${pad + (barEnabled ? 12 : 0)}` : `${pad}`;
        postV.push(
          `drawtext=text='${escapeDrawtext(watermark)}':x=${wmX}:y=${wmY}:fontsize=${wmSize}:fontcolor=white@0.8:shadowcolor=black@0.85:shadowx=1:shadowy=1`
        );
      }

      // Single-clip intro/outro smooth transition effects (slide, zoom, crossfade/fade)
      if (segments.length === 1 && transition !== "cut" && timelineDur > 0.6) {
        const tDur = Math.min(requestedTd, timelineDur * 0.25);
        const fadeOutSt = Math.max(0, timelineDur - tDur);
        if (transition === "slide") {
          filterParts.push(
            `color=c=black:s=${outW}x${outH}:r=30:d=${timelineDur.toFixed(3)}[vslidebg]`,
            `[vslidebg][${vCur}]overlay=x='if(lt(t,${tDur.toFixed(3)}),W*(1-(t/${tDur.toFixed(3)})),0)':y=0:shortest=1,format=yuv420p[vslide]`,
          );
          vCur = "vslide";
          postV.push(`fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${tDur.toFixed(3)}`);
        } else if (transition === "zoom") {
          postV.push(
            `fade=t=in:st=0:d=${(tDur * 0.55).toFixed(3)},fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${tDur.toFixed(3)}`
          );
        } else {
          postV.push(
            `fade=t=in:st=0:d=${tDur.toFixed(3)},fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${tDur.toFixed(3)}`
          );
        }
      } else if (fade && timelineDur > 0.4) {
        const fDur = Math.min(0.35, timelineDur / 4);
        const fadeOutStart = Math.max(0, timelineDur - fDur);
        postV.push(
          `fade=t=in:st=0:d=${fDur.toFixed(3)},fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fDur.toFixed(3)}`
        );
      }

      if (postV.length > 0) {
        filterParts.push(`[${vCur}]${postV.join(",")}[vpost]`);
        vCur = "vpost";
      }

      // Optional Brand Logo PNG overlay
      if (logoPath && logoInputIdx >= 0) {
        const logoW = Math.max(48, Math.round(outW * 0.085));
        const pad = 26;
        const ox = wmPos.includes("left") ? `${pad}` : `W-w-${pad}`;
        const oy = wmPos.includes("bottom")
          ? `H-h-${pad + (watermark ? 28 : 0) + (barEnabled ? 12 : 0)}`
          : `${pad + (watermark ? 28 : 0)}`;
        filterParts.push(
          `[${logoInputIdx}:v]scale=${logoW}:-1:flags=lanczos[vlogo]`,
          `[${vCur}][vlogo]overlay=x=${ox}:y=${oy}:format=auto,format=yuv420p[vlogov]`
        );
        vCur = "vlogov";
      }

      // Optional Retention Progress Bar overlay
      if (barEnabled && timelineDur > 0.2) {
        const barH = Math.max(6, Math.round(outH * 0.008));
        const barY = barPosition === "top" ? "0" : `H-${barH}`;
        const ffHex = `0x${barHex.slice(1)}`;
        filterParts.push(
          `color=c=${ffHex}:s=${outW}x${barH}:r=30:d=${timelineDur.toFixed(3)}[pbar]`,
          `[${vCur}][pbar]overlay=x='-w+(w*min(1,t/${timelineDur.toFixed(3)}))':y=${barY}:shortest=1,format=yuv420p[vbar]`
        );
        vCur = "vbar";
      }

      // Pro Audio Studio (Denoise + Voice Boost + Loudnorm + Sidechain Music Ducking)
      let outputHasAudio = hasAudio || Boolean(musicPath && musicInputIdx >= 0);
      if (hasAudio) {
        const postA: string[] = [];
        if (denoise) {
          postA.push("highpass=f=85", "afftdn=nf=-25");
        }
        if (voiceBoost) {
          postA.push("acompressor=threshold=-20dB:ratio=3.5:attack=5:release=120");
        }
        if (normalizeAudio || voiceBoost) {
          postA.push(
            timelineDur >= 2
              ? "loudnorm=I=-14:TP=-1.2:LRA=9"
              : "acompressor=threshold=-18dB:ratio=4:attack=5:release=150,volume=1.35"
          );
        }
        if (fade && timelineDur > 0.4) {
          const fDur = Math.min(0.35, timelineDur / 4);
          const fadeOutStart = Math.max(0, timelineDur - fDur);
          postA.push(
            `afade=t=in:st=0:d=${fDur.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fDur.toFixed(3)}`
          );
        }
        if (postA.length > 0) {
          filterParts.push(
            `[${aCur}]${postA.join(",")},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aproc]`
          );
          aCur = "aproc";
        }
      }

      if (musicPath && musicInputIdx >= 0) {
        const vibeFilter =
          musicVibe === "slowed_reverb"
            ? ",asetrate=44100*0.85,aresample=48000,aecho=0.8:0.85:55:0.35"
            : musicVibe === "sped_up"
            ? ",asetrate=44100*1.15,aresample=48000"
            : "";
        filterParts.push(
          `[${musicInputIdx}:a]aresample=44100${vibeFilter},atrim=start=0:end=${timelineDur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${musicVolume.toFixed(2)}[amusic]`
        );
        if (hasAudio && musicDucking) {
          filterParts.push(
            `[${aCur}]asplit=2[avoice][asc]`,
            `[amusic][asc]sidechaincompress=threshold=0.02:ratio=6:attack=35:release=350[aduck]`,
            `[avoice][aduck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[afinal]`
          );
          aCur = "afinal";
        } else if (hasAudio) {
          filterParts.push(
            `[${aCur}][amusic]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[afinal]`
          );
          aCur = "afinal";
        } else {
          aCur = "amusic";
        }
      }

      const crfVal =
        format === "1440p" || format === "shorts_1440"
          ? "17"
          : format === "1080p" || format === "shorts"
          ? "18"
          : "21";

      const ffArgs = [
        "-y",
        ...cliInputs,
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        `[${vCur}]`,
        ...(outputHasAudio ? ["-map", `[${aCur}]`, "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        crfVal,
        "-pix_fmt",
        "yuv420p",
        "-t",
        timelineDur.toFixed(3),
        "-movflags",
        "+faststart",
        outPath,
      ];

      await spawnPromise("ffmpeg", ffArgs, { cwd: tmpDir, timeoutMs: 360000 });

      const stat = fs.statSync(outPath);
      if (body.saveToLibrary !== false) {
        const s0 = segments[0]?.start ?? 0;
        const s1 = segments[segments.length - 1]?.end ?? s0 + timelineDur;
        const titleSlug = sanitizeFilenameSlug(body.clipTitle || "clip", "clip");
        const diskName = `${titleSlug}_${s0.toFixed(1)}-${s1.toFixed(1)}_${crypto.randomUUID().slice(0, 6)}.mp4`;
        const diskPath = resolveConfinedPath(PUBLIC_EXPORTS_DIR, diskName);
        if (diskPath) {
          fs.copyFileSync(outPath, diskPath);
          const metaRecord: DiskExportMetadata = {
            id: `exp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
            projectId: String(body.projectId || mediaId),
            projectName: String(body.projectName || "ClipForge Export"),
            clipId: body.clipId,
            title: String(body.clipTitle || "Studio Clip"),
            format,
            seconds: Number(timelineDur.toFixed(1)),
            sizeBytes: stat.size,
            mimeType: "video/mp4",
            createdAt: Date.now(),
            start: s0,
            end: s1,
            viralScore: body.viralScore,
            filename: diskName,
            fileUrl: `/exports/${encodeURIComponent(diskName)}`,
          };
          fs.writeFileSync(`${diskPath}.meta.json`, JSON.stringify(metaRecord, null, 2));
          upsertLibraryJsonRecords([metaRecord]);
          res.setHeader("X-ClipForge-Export-Url", metaRecord.fileUrl);
          res.setHeader("X-ClipForge-Filename", encodeURIComponent(diskName));
        }
      }

      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Content-Length", String(stat.size));
      res.setHeader("X-ClipForge-Duration", timelineDur.toFixed(1));

      const stream = fs.createReadStream(outPath);
      const cleanup = () => {
        fs.rm(tmpDir, { recursive: true, force: true }, () => {});
      };
      stream.on("close", cleanup);
      stream.on("error", cleanup);
      res.on("close", cleanup);
      stream.pipe(res);
    } catch (err) {
      fs.rm(tmpDir, { recursive: true, force: true }, () => {});
      res.status(500).json({
        error: err instanceof Error ? err.message : "FFmpeg render failed.",
      });
    }
  });

  // Extract keyframes from a video file using FFmpeg for Gemini highlight detection
  async function extractKeyframesForAi(
    inputPath: string,
    duration: number,
    count = 6
  ): Promise<Array<{ index: number; time: number; imageBase64: string }>> {
    if (!ffmpegAvailable || duration <= 0) return [];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipforge_frames_"));
    const frames: Array<{ index: number; time: number; imageBase64: string }> = [];
    try {
      const safeCount = Math.max(2, Math.min(8, count));
      for (let i = 0; i < safeCount; i++) {
        const t = Math.min(Math.max(0.2, duration - 0.5), (duration * (i + 0.5)) / safeCount);
        const outImg = path.join(tmpDir, `frame_${i}.jpg`);
        await spawnPromise(
          "ffmpeg",
          [
            "-y",
            "-ss",
            t.toFixed(2),
            "-i",
            inputPath,
            "-frames:v",
            "1",
            "-vf",
            "scale=480:-2",
            "-q:v",
            "5",
            outImg,
          ],
          { timeoutMs: 15000 }
        ).catch(() => {});
        if (fs.existsSync(outImg)) {
          const buf = fs.readFileSync(outImg);
          if (buf.length > 0) {
            frames.push({ index: i, time: Number(t.toFixed(2)), imageBase64: buf.toString("base64") });
          }
        }
      }
      return frames;
    } finally {
      fs.rm(tmpDir, { recursive: true, force: true }, () => {});
    }
  }

  // Render a single trimmed highlight segment directly to public/exports/ or public/clips/ as MP4
  async function renderAutoHighlightClip(opts: {
    inputPath: string;
    hasAudio: boolean;
    mediaId: string;
    projectName: string;
    clip: {
      id: string;
      title: string;
      summary: string;
      socialCaption: string;
      start: number;
      end: number;
      duration: number;
      rank: number;
      viralScore: number;
    };
    format?: string;
    musicPath?: string | null;
    musicVolume?: number;
    originalVolume?: number;
    muteOriginal?: boolean;
    loopSyncFade?: boolean;
    loopTrack?: boolean;
    fadeOut?: boolean;
    phonkOffset?: number;
    phonkStart?: number;
    phonkEnd?: number;
    phonkDuration?: number;
    musicVibe?: string;
    batchTimestamp?: number;
    clipIndex?: number;
    outputDir?: string;
    urlPrefix?: string;
    preserveSourceFraming?: boolean;
    sourceWidth?: number;
    sourceHeight?: number;
    captions?: TimelineCaptionInput[];
    captionStyle?: string;
    captionPosition?: string;
    captionFontSize?: string;
    transitions?: TimelineTransitionInput[];
    editStyle?: string;
    framingPreset?: string;
    smartCrop?: boolean;
  }): Promise<DiskExportMetadata> {
    const {
      inputPath,
      hasAudio,
      mediaId,
      projectName,
      clip,
      format = "shorts",
      musicPath = null,
      musicVolume = 0.75,
      originalVolume = 0.35,
      muteOriginal = false,
      loopSyncFade = true,
      loopTrack,
      fadeOut,
      phonkOffset = 0,
      phonkStart = 0,
      phonkEnd = 0,
      phonkDuration = 0,
      musicVibe = "normal",
      batchTimestamp,
      clipIndex,
      outputDir = PUBLIC_EXPORTS_DIR,
      urlPrefix = "/exports",
      preserveSourceFraming = false,
      sourceWidth = 0,
      sourceHeight = 0,
      captions = [],
      captionStyle = "bold_white",
      captionPosition = "bottom",
      captionFontSize = "md",
      transitions = [],
      editStyle = "none",
      framingPreset = "",
      smartCrop = false,
    } = opts;
    const effectiveFormatFromPreset =
      framingPreset === "1920x1080"
        ? "1080p"
        : framingPreset === "1080x1080"
        ? "square"
        : framingPreset === "1080x1920"
        ? "shorts"
        : format;
    const isVert = effectiveFormatFromPreset === "shorts" || effectiveFormatFromPreset === "shorts_1440";
    const isSq = effectiveFormatFromPreset === "square";
    const outW = isVert ? 1080 : isSq ? 1080 : 1920;
    const outH = isVert ? 1920 : isSq ? 1080 : 1080;
    const evenDim = (val: number, fallback: number) => {
      const n = Math.round(val || fallback);
      return Math.max(2, n % 2 === 0 ? n : n - 1);
    };
    const useExplicitFraming = Boolean(framingPreset) || smartCrop;
    const effW = !useExplicitFraming && preserveSourceFraming && sourceWidth > 0 ? evenDim(sourceWidth, outW) : outW;
    const effH = !useExplicitFraming && preserveSourceFraming && sourceHeight > 0 ? evenDim(sourceHeight, outH) : outH;
    const segDur = Math.max(0.6, clip.end - clip.start);
    const isSlowMoDrift = editStyle === "slowmo_drift";
    const safePhonkVol = Math.max(0, Math.min(1, Number(musicVolume ?? 0.75)));
    const safeOrigVol = muteOriginal
      ? 0
      : Math.max(0, Math.min(1, Number(originalVolume ?? (musicPath ? 0.35 : 1))));

    const shouldLoop = loopTrack !== undefined ? Boolean(loopTrack) : Boolean(loopSyncFade);
    const shouldFadeOut = fadeOut !== undefined ? Boolean(fadeOut) : Boolean(loopSyncFade);

    let probedMusicDur = Number(phonkDuration || 0);
    if (musicPath && probedMusicDur <= 0) {
      try {
        const mp = await probeMediaStreams(musicPath);
        if (mp.duration > 0) probedMusicDur = mp.duration;
      } catch {
        probedMusicDur = 0;
      }
    }

    const safePhonkStart = Math.max(
      0,
      probedMusicDur > 0.6
        ? Math.min(probedMusicDur - 0.5, Number(phonkStart || 0))
        : Number(phonkStart || 0)
    );
    const safePhonkEnd =
      Number(phonkEnd || 0) > safePhonkStart + 0.3
        ? probedMusicDur > 0
          ? Math.min(probedMusicDur, Number(phonkEnd))
          : Number(phonkEnd)
        : probedMusicDur;
    const safePhonkOffset = Math.max(
      safePhonkStart,
      safePhonkEnd > safePhonkStart + 0.2
        ? Math.min(safePhonkEnd - 0.1, Number(phonkOffset ?? safePhonkStart))
        : Number(phonkOffset ?? safePhonkStart)
    );

    const slug = sanitizeFilenameSlug(clip.title || `clip-${clip.rank}`, "clip");
    const filename =
      batchTimestamp && clipIndex
        ? `clip_${batchTimestamp}_${clipIndex}.mp4`
        : `${slug}_${clip.start.toFixed(0)}-${clip.end.toFixed(0)}_${crypto.randomUUID().slice(0, 6)}.mp4`;
    const outPath = resolveConfinedPath(outputDir, filename);
    if (!outPath) throw new Error("Could not create export filename.");

    const ptsExpr = isSlowMoDrift ? "1.18*(PTS-STARTPTS)" : "PTS-STARTPTS";
    const baseVFilter = smartCrop || framingPreset
      ? `[0:v]setpts=${ptsExpr},scale=${effW}:${effH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${effW}:${effH}:(in_w-out_w)/2:(in_h-out_h)/2,setsar=1,fps=30,format=yuv420p[vout]`
      : preserveSourceFraming
      ? `[0:v]setpts=${ptsExpr},scale=${effW}:${effH}:force_original_aspect_ratio=decrease,pad=${effW}:${effH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[vout]`
      : isVert || isSq
      ? `[0:v]setpts=${ptsExpr},setsar=1,split=2[vfg_in][vbg_in];[vbg_in]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=10:2,scale=${outW}:${outH}:flags=bilinear,setsar=1,eq=brightness=-0.10[vbg];[vfg_in]scale=${outW}:${outH}:force_original_aspect_ratio=decrease,setsar=1[vfg];[vbg][vfg]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p[vout]`
      : `[0:v]setpts=${ptsExpr},scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[vout]`;

    let tempAssPath: string | null = null;
    try {
      const captionEvents = buildTimelineAssEvents(captions, segDur);
      if (captionEvents.length > 0) {
        const assText = buildAssSubtitlesFile({
          outW: effW,
          outH: effH,
          vertical: effH >= effW,
          captionStyle,
          captionPosition,
          captionConfig: { fontSize: captionFontSize },
          events: captionEvents,
        });
        tempAssPath = path.join(
          os.tmpdir(),
          `clipforge_subs_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.ass`
        );
        fs.writeFileSync(tempAssPath, assText, "utf8");
      }

      const vFilterStages = buildTimelineVideoFilterStages({
        baseFilter: baseVFilter,
        outW: effW,
        outH: effH,
        segDur,
        transitions,
        assPath: tempAssPath,
        editStyle,
      });

      const buildArgsForAudioMode = (includeSourceAudio: boolean): string[] => {
        const inputs: string[] = ["-y", "-fflags", "+genpts"];
        if (clip.start > 0.01) {
          inputs.push("-ss", clip.start.toFixed(3));
        }
        inputs.push("-i", inputPath);

        let anullIdx = -1;
        let musicIdx = -1;
        let nextIdx = 1;

        const useSourceAudio = includeSourceAudio && !muteOriginal && safeOrigVol > 0;
        if (!useSourceAudio && musicPath) {
          anullIdx = nextIdx++;
          inputs.push(
            "-f",
            "lavfi",
            "-t",
            segDur.toFixed(3),
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000"
          );
        }

        const hasSubWindow =
          safePhonkStart > 0.15 ||
          (safePhonkEnd > 0.5 && probedMusicDur > 0.5 && safePhonkEnd < probedMusicDur - 0.25);

        if (musicPath) {
          musicIdx = nextIdx++;
          if (hasSubWindow) {
            if (safePhonkStart > 0.01) {
              inputs.push("-ss", safePhonkStart.toFixed(3));
            }
            inputs.push("-i", musicPath);
          } else {
            if (shouldLoop) {
              inputs.push("-stream_loop", "-1");
            }
            if (safePhonkOffset > 0.01) {
              inputs.push("-ss", safePhonkOffset.toFixed(3));
            }
            inputs.push("-i", musicPath);
          }
        }

        const filters = [...vFilterStages];
        let aMap: string | null = null;
        const vibeFx =
          musicVibe === "slowed_reverb"
            ? ",asetrate=44100*0.85,aresample=48000,aecho=0.8:0.85:55:0.35"
            : musicVibe === "sped_up"
            ? ",asetrate=44100*1.15,aresample=48000"
            : "";
        const bassBoostFx = isSlowMoDrift ? ",bass=g=6:f=110:w=0.6" : "";
        const sourceSlowMoFx = isSlowMoDrift ? ",atempo=0.85" : "";
        const fadeDur = Math.min(0.5, Math.max(0.15, segDur * 0.25));
        const fadeStart = Math.max(0, segDur - fadeDur);
        const endFadeFilter =
          shouldFadeOut && segDur > 0.5
            ? `,afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeDur.toFixed(3)}`
            : "";

        if (musicPath && musicIdx >= 0) {
          if (useSourceAudio) {
            filters.push(
              `[0:a]atrim=start=0:end=${segDur.toFixed(3)},asetpts=PTS-STARTPTS${sourceSlowMoFx},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeOrigVol.toFixed(2)}[va]`
            );
          } else if (anullIdx >= 0) {
            filters.push(
              `[${anullIdx}:a]atrim=start=0:end=${segDur.toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[va]`
            );
          }

          if (hasSubWindow) {
            const windowDur = Math.max(0.4, safePhonkEnd - safePhonkStart);
            const relOffset = Math.max(0, Math.min(windowDur - 0.1, safePhonkOffset - safePhonkStart));
            const loopSamples = Math.max(4800, Math.ceil(windowDur * 48000) + 2400);
            const padOrLoop = shouldLoop
              ? `,aloop=loop=-1:size=${loopSamples},atrim=start=${relOffset.toFixed(3)}:end=${(
                  relOffset + segDur * 1.35 + 1
                ).toFixed(3)},asetpts=PTS-STARTPTS`
              : `,atrim=start=${relOffset.toFixed(3)}:end=${Math.min(
                  windowDur,
                  relOffset + segDur * 1.35 + 1
                ).toFixed(3)},asetpts=PTS-STARTPTS,apad=whole_dur=${(segDur * 1.35 + 1).toFixed(3)}`;
            filters.push(
              `[${musicIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0:end=${windowDur.toFixed(3)},asetpts=PTS-STARTPTS${padOrLoop},aresample=44100${vibeFx},atrim=start=0:end=${segDur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${bassBoostFx},volume=${safePhonkVol.toFixed(2)}${endFadeFilter}[ma]`,
              `[va][ma]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`
            );
          } else {
            const nonLoopPad = shouldLoop
              ? ""
              : `,apad=whole_dur=${(segDur * 1.35 + 1).toFixed(3)}`;
            filters.push(
              `[${musicIdx}:a]aresample=44100${vibeFx}${nonLoopPad},atrim=start=0:end=${segDur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${bassBoostFx},volume=${safePhonkVol.toFixed(2)}${endFadeFilter}[ma]`,
              `[va][ma]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`
            );
          }
          aMap = "[aout]";
        } else if (useSourceAudio) {
          filters.push(
            `[0:a]atrim=start=0:end=${segDur.toFixed(3)},asetpts=PTS-STARTPTS${sourceSlowMoFx},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${safeOrigVol.toFixed(2)}[aout]`
          );
          aMap = "[aout]";
        }

        return [
          ...inputs,
          "-filter_complex",
          filters.join(";"),
          "-map",
          "[vout]",
          ...(aMap ? ["-map", aMap, "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "24",
          "-threads",
          "2",
          "-pix_fmt",
          "yuv420p",
          "-t",
          segDur.toFixed(3),
          "-shortest",
          "-movflags",
          "+faststart",
          outPath,
        ];
      };

      const runFfmpegOnce = (args: string[]) =>
        spawnPromise("ffmpeg", args, { timeoutMs: 240000 });

      try {
        await runFfmpegOnce(buildArgsForAudioMode(hasAudio));
      } catch (err) {
        if (hasAudio) {
          await runFfmpegOnce(buildArgsForAudioMode(false));
        } else {
          throw err;
        }
      }
    } finally {
      if (tempAssPath && fs.existsSync(tempAssPath)) {
        try {
          fs.unlinkSync(tempAssPath);
        } catch {
          // ignore temp cleanup failure
        }
      }
    }

    const stat = fs.statSync(outPath);
    const meta: DiskExportMetadata = {
      id: `exp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
      projectId: mediaId,
      projectName,
      clipId: clip.id,
      title: clip.title,
      format: effectiveFormatFromPreset,
      seconds: Number(segDur.toFixed(1)),
      sizeBytes: stat.size,
      mimeType: "video/mp4",
      createdAt: Date.now(),
      start: clip.start,
      end: clip.end,
      viralScore: clip.viralScore,
      filename,
      fileUrl: `${urlPrefix}/${encodeURIComponent(filename)}`,
    };
    fs.writeFileSync(`${outPath}.meta.json`, JSON.stringify(meta, null, 2));
    upsertLibraryJsonRecords([meta]);
    return meta;
  }

  function parseFlexibleTimestampToSec(raw: string): number | null {
    const cleaned = String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/\s*(?:seconds?|secs?|s)\s*$/i, "")
      .trim();
    if (!cleaned) return null;
    if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
      const val = Number(cleaned);
      return Number.isFinite(val) && val >= 0 ? val : null;
    }
    const parts = cleaned.split(":").map((p) => Number(p.trim()));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    return null;
  }

  function parseSuggestionTimestampRanges(
    suggestion: string,
    totalDuration: number
  ): Array<{ start: number; end: number }> {
    const text = String(suggestion || "").trim();
    if (!text) return [];
    const safeTotal = Math.max(4, Number(totalDuration) || 30);
    const rangeRegex =
      /(?:\bfrom\s+|\bbetween\s+)?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:seconds?|secs?|s)?)\s*(?:to|until|till|and|[-–—~])\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:seconds?|secs?|s)?)\b/gi;

    const ranges: Array<{ start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = rangeRegex.exec(text)) !== null) {
      const rawA = match[1] || "";
      const rawB = match[2] || "";
      const hasTimeUnit =
        rawA.includes(":") ||
        rawB.includes(":") ||
        /[a-z]/i.test(rawA) ||
        /[a-z]/i.test(rawB);
      if (!hasTimeUnit) continue;

      const sVal = parseFlexibleTimestampToSec(rawA);
      const eVal = parseFlexibleTimestampToSec(rawB);
      if (sVal === null || eVal === null) continue;
      if (sVal >= safeTotal - 0.5) continue;

      const start = Number(Math.max(0, Math.min(safeTotal - 0.8, sVal)).toFixed(2));
      const end = Number(Math.min(safeTotal, Math.max(start + 0.8, eVal)).toFixed(2));
      if (end <= start + 0.8) continue;

      const dup = ranges.some(
        (r) => Math.abs(r.start - start) < 0.5 && Math.abs(r.end - end) < 0.5
      );
      if (!dup) {
        ranges.push({ start, end });
      }
      if (ranges.length >= 6) break;
    }
    return ranges;
  }

  function buildFourGuaranteedSegments(
    rawAi: Array<{
      start?: number;
      end?: number;
      startTime?: number;
      endTime?: number;
      title?: string;
      hookTitle?: string;
      score?: number;
      viralScore?: number;
      summary?: string;
      socialCaption?: string;
      captions?: Array<{ start?: number; end?: number; text?: string }>;
    }>,
    duration: number,
    suggestion?: string
  ) {
    const safeTotal = Math.max(4, Number(duration) || 30);
    const hasSuggestion = Boolean(String(suggestion || "").trim());
    const defaultSegLen =
      safeTotal >= 22
        ? 20
        : Math.max(2, Number((safeTotal * 0.55).toFixed(2)));
    const batchTs = Date.now();
    const out: Array<{
      id: string;
      title: string;
      summary: string;
      socialCaption: string;
      start: number;
      end: number;
      duration: number;
      rank: number;
      source: "ai";
      captions: Array<{ id: string; start: number; end: number; text: string }>;
      viralScore: number;
      viralTier: "Breakout" | "High" | "Steady";
      hookScore: number;
      pacingScore: number;
      shareabilityScore: number;
      bestPlatform: string;
      viralTip: string;
      createdAt: number;
    }> = [];

    const targetClips =
      safeTotal >= 75 ? 5 : safeTotal >= 45 ? 4 : safeTotal >= 20 ? 3 : safeTotal >= 10 ? 2 : 1;
    for (let i = 0; i < rawAi.length && out.length < targetClips; i++) {
      const item = rawAi[i];
      const rawStart = Number(item.start ?? item.startTime);
      const rawEnd = Number(item.end ?? item.endTime);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
      const start = Math.max(0, Math.min(safeTotal - 2, rawStart));
      const maxSpan = hasSuggestion ? Math.min(safeTotal, 45) : safeTotal >= 22 ? 25 : defaultSegLen;
      let end = Math.min(safeTotal, Math.max(start + 2, rawEnd), start + maxSpan);
      if (!hasSuggestion && safeTotal > 8 && end - start >= safeTotal * 0.85) {
        end = Math.min(safeTotal, start + defaultSegLen);
      }
      if (end <= start + 1) continue;
      const duplicate = out.some(
        (existing) => Math.abs(existing.start - start) < 2 && Math.abs(existing.end - end) < 2
      );
      if (duplicate) continue;

      const score = Math.max(55, Math.min(99, Math.round(Number(item.score ?? item.viralScore) || 86)));
      const cleanStart = Number(start.toFixed(2));
      const cleanEnd = Number(end.toFixed(2));
      const segDur = Number((cleanEnd - cleanStart).toFixed(2));
      const cleanCaptions = Array.isArray(item.captions)
        ? item.captions
            .map((c, cIdx) => {
              const cs = Math.max(0, Math.min(segDur - 0.3, Number(c.start ?? 0)));
              const ce = Math.min(segDur, Math.max(cs + 0.3, Number(c.end ?? cs + 2)));
              const txt = String(c.text || "").trim();
              if (!txt) return null;
              return {
                id: `cap_${batchTs}_${out.length + 1}_${cIdx}`,
                start: Number(cs.toFixed(1)),
                end: Number(ce.toFixed(1)),
                text: txt,
              };
            })
            .filter((x): x is { id: string; start: number; end: number; text: string } => Boolean(x))
        : [];

      out.push({
        id: `clip_${batchTs}_${out.length + 1}`,
        title: String(item.title || item.hookTitle || `Viral Highlight #${out.length + 1}`).trim(),
        summary: String(
          item.summary ||
            (hasSuggestion
              ? `Matched to suggestion: "${String(suggestion).trim()}"`
              : "Auto-trimmed 9:16 highlight segment ready for release.")
        ),
        socialCaption: String(item.socialCaption || "").trim(),
        start: cleanStart,
        end: cleanEnd,
        duration: segDur,
        rank: out.length + 1,
        source: "ai",
        captions: cleanCaptions,
        viralScore: score,
        viralTier: score >= 85 ? "Breakout" : score >= 70 ? "High" : "Steady",
        hookScore: score,
        pacingScore: Math.max(50, score - 3),
        shareabilityScore: Math.max(50, score - 5),
        bestPlatform: "YouTube Shorts / Reels",
        viralTip: "Ready to preview or share with burned framing & Phonk audio.",
        createdAt: batchTs,
      });
    }

    // If user gave a specific scene/topic suggestion and Gemini found matching clips, keep only matched clips
    if (!(hasSuggestion && out.length > 0)) {
      const maxStartOffset = Math.max(0.5, safeTotal - defaultSegLen);
      for (let slot = 0; out.length < targetClips && slot < targetClips; slot++) {
        const candidateStart =
          safeTotal <= defaultSegLen + 1
            ? Math.min(Math.max(0, safeTotal - 2), (slot * safeTotal) / targetClips)
            : (slot * maxStartOffset) / Math.max(1, targetClips - 1);
        const start = Number(Math.max(0, Math.min(safeTotal - 2, candidateStart)).toFixed(2));
        const end = Number(
          Math.min(safeTotal, Math.max(start + 2, start + defaultSegLen)).toFixed(2)
        );
        const idx = out.length + 1;
        const fallbackScore = Math.max(68, 91 - idx * 3);
        out.push({
          id: `clip_${batchTs}_${idx}`,
          title: `Highlight Clip #${idx}`,
          summary: `Auto-cut ${Math.round(end - start)}s highlight window (${start.toFixed(0)}s–${end.toFixed(0)}s).`,
          socialCaption: "",
          start,
          end,
          duration: Number((end - start).toFixed(2)),
          rank: idx,
          source: "ai",
          captions: [],
          viralScore: fallbackScore,
          viralTier: fallbackScore >= 85 ? "Breakout" : "High",
          hookScore: fallbackScore,
          pacingScore: fallbackScore - 2,
          shareabilityScore: fallbackScore - 4,
          bestPlatform: "YouTube Shorts / Reels",
          viralTip: "Evenly spaced viral window trimmed with FFmpeg.",
          createdAt: batchTs,
        });
      }
    }

    return {
      batchTs,
      clips: out.slice(0, targetClips).map((c, idx) => ({ ...c, rank: idx + 1 })),
    };
  }

  async function autoGenerateClipsFromMedia(opts: {
    inputPath: string;
    mediaId: string;
    projectName: string;
    platform?: string;
    downloadedFileUrl?: string;
    format?: string;
    aspectRatio?: string;
    suggestion?: string;
    musicFilename?: string;
    musicVolume?: number;
    originalVolume?: number;
    muteOriginal?: boolean;
    loopSyncFade?: boolean;
    musicVibe?: string;
    durationHint?: number;
    jobId?: string;
    onProgress?: (step: string, percent: number) => void;
  }) {
    const jobId = String(opts.jobId || "").trim();
    const cleanSuggestion = String(opts.suggestion || "").trim();
    const emit = (step: string, percent: number) => {
      opts.onProgress?.(step, percent);
    };

    const hasFfmpeg = await ensureFfmpegAvailable();
    if (!hasFfmpeg) {
      throw new Error("ffmpeg binary is not available on this server.");
    }

    const detectMsg = cleanSuggestion
      ? `2/3 Matching your suggestion: "${cleanSuggestion.slice(0, 48)}${cleanSuggestion.length > 48 ? "…" : ""}"`
      : "2/3 Detecting viral moments with Gemini...";
    emit(detectMsg, 60);
    setYoutubeJobStep(jobId, detectMsg);
    updateBackgroundJob(jobId, {
      status: "analyzing",
      progress: detectMsg,
    });
    const meta = await probeMediaStreams(opts.inputPath);
    const hint = Number(opts.durationHint || 0);
    const duration = Math.max(
      4,
      meta.duration > 0 ? meta.duration : Number.isFinite(hint) && hint > 0 ? hint : 30
    );
    meta.duration = duration;

    const explicitRanges = cleanSuggestion
      ? parseSuggestionTimestampRanges(cleanSuggestion, duration)
      : [];
    const frames = await extractKeyframesForAi(
      opts.inputPath,
      duration,
      cleanSuggestion && explicitRanges.length === 0 ? 10 : 6
    ).catch(() => []);

    let batchTs = Date.now();
    let clips: Array<{
      id: string;
      title: string;
      summary: string;
      socialCaption: string;
      start: number;
      end: number;
      duration: number;
      rank: number;
      source: "ai";
      captions: Array<{ id: string; start: number; end: number; text: string }>;
      viralScore: number;
      viralTier: "Breakout" | "High" | "Steady";
      hookScore: number;
      pacingScore: number;
      shareabilityScore: number;
      bestPlatform: string;
      viralTip: string;
      createdAt: number;
    }> = [];

    if (explicitRanges.length > 0) {
      // Exact timestamp range(s) requested by user: cut exact ranges & ask Gemini for matching title, hook, and captions
      let aiMetaList: Array<{
        title?: string;
        summary?: string;
        socialCaption?: string;
        score?: number;
        captions?: Array<{ start?: number; end?: number; text?: string }>;
      }> = [];

      if (process.env.GEMINI_API_KEY) {
        try {
          const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
          frames.forEach((f, idx) => {
            parts.push({ text: `Keyframe #${idx + 1} at ${f.time.toFixed(1)}s:` });
            parts.push({ inlineData: { mimeType: "image/jpeg", data: f.imageBase64 } });
          });
          const rangeDesc = explicitRanges
            .map(
              (r, i) =>
                `Segment #${i + 1}: start=${r.start.toFixed(1)}s, end=${r.end.toFixed(1)}s (clip length=${(r.end - r.start).toFixed(1)}s)`
            )
            .join("\n");
          parts.push({
            text: `Video title: "${opts.projectName}" (${duration.toFixed(1)}s total).
User's Clip Suggestion: "${cleanSuggestion}"
Exact requested segment(s):
${rangeDesc}

For EACH requested segment in order, generate:
- title: short punchy viral title (under 60 chars) tailored to the suggestion and video context
- summary: concise 1-sentence hook/description
- socialCaption: engaging caption with 2-3 relevant hashtags
- score: integer 75-99
- captions: 2 to 4 short punchy on-screen caption blocks { start, end, text } using clip-relative timestamps starting at 0.0 within the segment duration.`,
          });

          const ai = getAiClient();
          const response = await withTimeout(
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: { parts },
              config: {
                systemInstruction:
                  "You are a viral short-form video editor. The user provided exact clip timestamps and a suggestion. Generate a matching viral title, hook summary, socialCaption, score, and short clip-relative captions array for each segment.",
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      socialCaption: { type: Type.STRING },
                      score: { type: Type.INTEGER },
                      captions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            start: { type: Type.NUMBER },
                            end: { type: Type.NUMBER },
                            text: { type: Type.STRING },
                          },
                          required: ["start", "end", "text"],
                        },
                      },
                    },
                    required: ["title", "summary", "score"],
                  },
                },
              },
            }),
            20000,
            "Gemini exact-range packaging"
          );
          aiMetaList = parseAiJson(response.text, []);
        } catch {
          aiMetaList = [];
        }
      }

      clips = explicitRanges.map((rng, idx) => {
        const segDur = Number((rng.end - rng.start).toFixed(2));
        const metaItem = aiMetaList[idx] || {};
        const score = Math.max(70, Math.min(99, Math.round(Number(metaItem.score) || 92)));
        const fmtSec = (sec: number) => {
          const m = Math.floor(sec / 60);
          const s = Math.floor(sec % 60);
          return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
        };
        const cleanCaps = Array.isArray(metaItem.captions)
          ? metaItem.captions
              .map((c, cIdx) => {
                const cs = Math.max(0, Math.min(segDur - 0.3, Number(c.start ?? 0)));
                const ce = Math.min(segDur, Math.max(cs + 0.3, Number(c.end ?? cs + 2)));
                const txt = String(c.text || "").trim();
                if (!txt) return null;
                return {
                  id: `cap_sug_${batchTs}_${idx}_${cIdx}`,
                  start: Number(cs.toFixed(1)),
                  end: Number(ce.toFixed(1)),
                  text: txt,
                };
              })
              .filter((x): x is { id: string; start: number; end: number; text: string } => Boolean(x))
          : [];

        return {
          id: `clip_${batchTs}_${idx + 1}`,
          title:
            String(metaItem.title || "").trim() ||
            `Custom Clip (${fmtSec(rng.start)}–${fmtSec(rng.end)})`,
          summary:
            String(metaItem.summary || "").trim() ||
            `Cut directly from ${fmtSec(rng.start)} to ${fmtSec(rng.end)} per your suggestion.`,
          socialCaption: String(metaItem.socialCaption || "").trim(),
          start: rng.start,
          end: rng.end,
          duration: segDur,
          rank: idx + 1,
          source: "ai",
          captions: cleanCaps,
          viralScore: score,
          viralTier: score >= 85 ? "Breakout" : "High",
          hookScore: score,
          pacingScore: Math.max(65, score - 2),
          shareabilityScore: Math.max(65, score - 3),
          bestPlatform: "YouTube Shorts / Reels",
          viralTip: `Trimmed exact range ${fmtSec(rng.start)}–${fmtSec(rng.end)} from suggestion.`,
          createdAt: batchTs,
        };
      });
    } else {
      let rawAi: Array<{
        start?: number;
        end?: number;
        startTime?: number;
        endTime?: number;
        title?: string;
        hookTitle?: string;
        score?: number;
        viralScore?: number;
        summary?: string;
        socialCaption?: string;
        captions?: Array<{ start?: number; end?: number; text?: string }>;
      }> = [];

      if (process.env.GEMINI_API_KEY) {
        try {
          const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
          frames.forEach((f, idx) => {
            parts.push({ text: `Keyframe #${idx + 1} at ${f.time.toFixed(1)}s:` });
            parts.push({ inlineData: { mimeType: "image/jpeg", data: f.imageBase64 } });
          });

          const suggestionPromptBlock = cleanSuggestion
            ? `HIGHEST-PRIORITY RULE — User's Clip Suggestion: "${cleanSuggestion}"
You MUST strictly prioritize selecting and tightly trimming the exact moments from [0, ${duration.toFixed(1)}] that match what the user wrote in their Clip Suggestion above. Generate matching punchy titles, summaries, socialCaption, scores, and 2-3 short clip-relative caption lines { start, end, text } for each clip.`
            : `Select up to 6 distinct 15-25 second viral segments within [0, ${duration.toFixed(1)}].`;

          parts.push({
            text: `Analyze this ${duration.toFixed(1)}s video ("${opts.projectName}").
${suggestionPromptBlock}
Return JSON array of objects with { start, end, title, summary, socialCaption, score, captions } where 0 <= start < end <= ${duration.toFixed(1)}.`,
          });

          const ai = getAiClient();
          const response = await withTimeout(
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: { parts },
              config: {
                systemInstruction: cleanSuggestion
                  ? `You are a viral short-form video editor. HIGHEST-PRIORITY RULE — User's Clip Suggestion: "${cleanSuggestion}". Always follow the user's suggestion first when choosing timestamps, titles, summaries, and captions.`
                  : "You are a viral short-form video editor. Return up to 6 distinct 15-25 second viral highlight segments with start, end, title, and score (1-100).",
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      start: { type: Type.NUMBER },
                      end: { type: Type.NUMBER },
                      title: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      socialCaption: { type: Type.STRING },
                      score: { type: Type.INTEGER },
                      captions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            start: { type: Type.NUMBER },
                            end: { type: Type.NUMBER },
                            text: { type: Type.STRING },
                          },
                          required: ["start", "end", "text"],
                        },
                      },
                    },
                    required: ["start", "end", "title", "score"],
                  },
                },
              },
            }),
            25000,
            "Gemini highlight detection"
          );
          rawAi = parseAiJson(response.text, []);
        } catch {
          rawAi = [];
        }
      }

      const built = buildFourGuaranteedSegments(rawAi, duration, cleanSuggestion);
      batchTs = built.batchTs;
      clips = built.clips;
    }

    const { format, label: aspectLabel } = opts.aspectRatio
      ? mapAspectRatioToFormat(opts.aspectRatio)
      : {
          format: opts.format || "shorts",
          label: opts.format === "1080p" ? "16:9" : opts.format === "square" ? "1:1" : "9:16",
        };

    const renderMsg = `3/3 Rendering clips with FFmpeg...`;
    emit(renderMsg, 75);
    setYoutubeJobStep(jobId, renderMsg);
    updateBackgroundJob(jobId, {
      status: "rendering",
      progress: renderMsg,
    });
    const musicPath = opts.musicFilename
      ? resolveConfinedPath(PUBLIC_MUSIC_DIR, opts.musicFilename)
      : null;
    const validMusicPath = musicPath && fs.existsSync(musicPath) ? musicPath : null;

    const exportsOut: DiskExportMetadata[] = [];
    let completedCount = 0;
    let lastFfmpegError = "";
    const CONCURRENCY = 2;
    for (let i = 0; i < clips.length; i += CONCURRENCY) {
      const batch = clips.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (clip, bIdx) => {
          const clipIndex = i + bIdx + 1;
          try {
            const rendered = await renderAutoHighlightClip({
              inputPath: opts.inputPath,
              hasAudio: meta.hasAudio,
              mediaId: opts.mediaId,
              projectName: opts.projectName,
              clip,
              format,
              musicPath: validMusicPath,
              musicVolume: opts.musicVolume ?? 0.75,
              originalVolume: opts.originalVolume ?? 0.35,
              muteOriginal: opts.muteOriginal ?? false,
              loopSyncFade: opts.loopSyncFade ?? true,
              musicVibe: opts.musicVibe || "normal",
              captions: clip.captions || [],
              batchTimestamp: batchTs,
              clipIndex,
            });
            exportsOut.push(rendered);
            completedCount += 1;
            Object.assign(clip, {
              aspectRatio: aspectLabel,
              exportFileUrl: rendered.fileUrl,
              exportFilename: rendered.filename,
              exportSizeBytes: rendered.sizeBytes,
            });
            const pct = Math.min(
              98,
              76 + Math.round((completedCount / Math.max(1, clips.length)) * 22)
            );
            const progMsg = validMusicPath
              ? `3/3 Cutting & mixing Phonk audio (${completedCount}/${clips.length} clips ready)...`
              : `3/3 Rendering clips with FFmpeg (${completedCount}/${clips.length} clips ready)...`;
            emit(progMsg, pct);
            updateBackgroundJob(jobId, {
              status: "rendering",
              progress: progMsg,
            });
          } catch (err) {
            lastFfmpegError = err instanceof Error ? err.message : String(err);
          }
        })
      );
    }

    if (exportsOut.length === 0) {
      throw new Error(lastFfmpegError || "FFmpeg failed to cut any highlight clips.");
    }

    exportsOut.sort((a, b) => (a.filename > b.filename ? 1 : -1));
    upsertLibraryJsonRecords(exportsOut);
    setYoutubeJobStep(jobId, `Completed ${exportsOut.length} clips`, true);

    return {
      mode: "auto_clips" as const,
      platform: opts.platform || "Local",
      title: opts.projectName,
      mediaId: opts.mediaId,
      downloadedFileUrl: opts.downloadedFileUrl,
      duration: meta.duration,
      width: meta.width,
      height: meta.height,
      aspectRatio: aspectLabel,
      meta,
      clips,
      exports: exportsOut,
      clipUrls: exportsOut.map((e) => e.fileUrl),
    };
  }

  // Unified local file highlight pipeline (accepts JSON { mediaId, ... } or raw video bytes)
  app.post(
    "/api/process-file",
    (req, res, next) => {
      const ct = String(req.headers["content-type"] || "").toLowerCase();
      if (ct.includes("application/json")) {
        next();
        return;
      }
      express.raw({ type: "*/*", limit: "500mb" })(req, res, next);
    },
    async (req, res) => {
      req.setTimeout(0);
      res.setTimeout(0);
      let jobId = "";
      try {
        let mediaId = "";
        let projectName = "Uploaded Video";
        let aspectRatio = "9:16";
        let format = "shorts";
        let musicTrack = "";
        let musicVolume = 0.75;
        let originalVolume = 0.35;
        let muteOriginal = false;
        let loopSyncFade = true;
        let musicVibe = "normal";
        let durationHint = 0;
        let suggestion = "";

        if (Buffer.isBuffer(req.body)) {
          if (req.body.length === 0) {
            res.status(400).json({ error: "Empty video file uploaded." });
            return;
          }
          const rawName = decodeURIComponent(
            String(req.headers["x-clipforge-filename"] || "uploaded-video.mp4")
          );
          const extMatch = rawName.toLowerCase().match(/\.(mp4|webm|mov|m4v|mkv)$/);
          const ext = extMatch ? `.${extMatch[1]}` : ".mp4";
          mediaId = crypto.randomUUID();
          const savedPath = path.join(MEDIA_CACHE_DIR, `${mediaId}${ext}`);
          fs.writeFileSync(savedPath, req.body);
          projectName = rawName;
          aspectRatio = String(req.query.aspectRatio || "9:16");
          musicTrack = String(req.query.musicTrack || "");
          jobId = String(req.query.jobId || "");
          suggestion = String(req.query.suggestion || "");
        } else {
          const body = (req.body ?? {}) as {
            mediaId?: string;
            projectName?: string;
            aspectRatio?: string;
            format?: string;
            suggestion?: string;
            musicTrack?: string;
            musicFilename?: string;
            musicVolume?: number;
            originalVolume?: number;
            muteOriginal?: boolean;
            loopSyncFade?: boolean;
            musicVibe?: string;
            durationHint?: number;
            jobId?: string;
          };
          mediaId = String(body.mediaId || "").trim();
          projectName = body.projectName || "Uploaded Video";
          aspectRatio = body.aspectRatio || (body.format === "1080p" ? "16:9" : body.format === "square" ? "1:1" : "9:16");
          format = body.format || "shorts";
          suggestion = String(body.suggestion || "").trim();
          musicTrack = body.musicTrack || body.musicFilename || "";
          musicVolume = body.musicVolume ?? 0.75;
          originalVolume = body.originalVolume ?? 0.35;
          muteOriginal = Boolean(body.muteOriginal);
          loopSyncFade = body.loopSyncFade !== false;
          musicVibe = body.musicVibe || "normal";
          durationHint = Number(body.durationHint || 0);
          jobId = String(body.jobId || "").trim();
        }

        const inputPath = findCachedMedia(mediaId);
        if (!inputPath) {
          res.status(404).json({ error: "Uploaded media not found or expired." });
          return;
        }

        const effectiveJobId =
          jobId || `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
        updateBackgroundJob(effectiveJobId, {
          status: "analyzing",
          progress: "2/3 Finding best highlight moments...",
        });

        res.status(202).json({ jobId: effectiveJobId });

        void (async () => {
          try {
            const result = await autoGenerateClipsFromMedia({
              inputPath,
              mediaId,
              projectName,
              platform: "Upload",
              aspectRatio,
              format,
              suggestion,
              musicFilename: musicTrack,
              musicVolume,
              originalVolume,
              muteOriginal,
              loopSyncFade,
              musicVibe,
              durationHint,
              jobId: effectiveJobId,
            });

            const payload = {
              mode: result.mode,
              platform: result.platform,
              title: result.title,
              mediaId: result.mediaId,
              duration: result.duration,
              width: result.width,
              height: result.height,
              aspectRatio: result.aspectRatio,
              clips: result.clips,
              exports: result.exports,
              clipUrls: result.clipUrls,
            };

            updateBackgroundJob(effectiveJobId, {
              status: "done",
              progress: `Completed ${result.clips.length} highlight clips`,
              clips: result.clips,
              result: payload,
            });
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : "Failed to process uploaded video file.";
            setYoutubeJobStep(effectiveJobId, msg, true, msg);
            updateBackgroundJob(effectiveJobId, {
              status: "error",
              progress: msg,
              error: msg,
            });
          }
        })();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to process uploaded video file.";
        if (jobId) setYoutubeJobStep(jobId, msg, true, msg);
        res.status(422).json({ error: msg, stderr: msg });
      }
    }
  );

  // Trigger automatic Gemini + FFmpeg clip generation for an uploaded/cached video
  app.post("/api/media/auto-clip", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    try {
      const {
        mediaId = "",
        projectName = "Studio Video",
        format = "shorts",
        aspectRatio,
        musicFilename = "",
        musicVolume = 0.75,
        originalVolume = 0.35,
        muteOriginal = false,
        loopSyncFade = true,
        musicVibe = "normal",
        durationHint = 0,
        jobId = "",
      } = (req.body ?? {}) as {
        mediaId?: string;
        projectName?: string;
        format?: string;
        aspectRatio?: string;
        musicFilename?: string;
        musicVolume?: number;
        originalVolume?: number;
        muteOriginal?: boolean;
        loopSyncFade?: boolean;
        musicVibe?: string;
        durationHint?: number;
        jobId?: string;
      };
      const inputPath = findCachedMedia(mediaId.trim());
      if (!inputPath) {
        res.status(404).json({ error: "Cached media not found." });
        return;
      }
      const result = await autoGenerateClipsFromMedia({
        inputPath,
        mediaId: mediaId.trim(),
        projectName,
        format,
        aspectRatio,
        musicFilename,
        musicVolume,
        originalVolume,
        muteOriginal,
        loopSyncFade,
        musicVibe,
        durationHint,
        jobId,
      });
      res.json({
        mediaId: mediaId.trim(),
        duration: result.meta.duration,
        width: result.meta.width,
        height: result.meta.height,
        clips: result.clips,
        exports: result.exports,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Auto-clip generation failed.",
      });
    }
  });

  // Cut and render any list of clips (AI Find Clips, Viral Predictor, Manual Clip, or legacy projects) to public/exports/
  app.post("/api/media/render-clips", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    try {
      const {
        mediaId = "",
        projectName = "Studio Video",
        clips = [],
        format = "shorts",
        musicFilename = "",
        musicVolume = 0.75,
        originalVolume = 0.35,
        muteOriginal = false,
        loopSyncFade = true,
        musicVibe = "normal",
      } = (req.body ?? {}) as {
        mediaId?: string;
        projectName?: string;
        clips?: Array<{
          id: string;
          title: string;
          summary?: string;
          socialCaption?: string;
          start: number;
          end: number;
          duration?: number;
          rank?: number;
          viralScore?: number;
        }>;
        format?: string;
        musicFilename?: string;
        musicVolume?: number;
        originalVolume?: number;
        muteOriginal?: boolean;
        loopSyncFade?: boolean;
        musicVibe?: string;
      };
      const inputPath = findCachedMedia(mediaId.trim());
      if (!inputPath) {
        res.status(404).json({ error: "Cached media not found." });
        return;
      }
      const hasFfmpeg = await ensureFfmpegAvailable();
      if (!hasFfmpeg) {
        res.status(503).json({ error: "FFmpeg is not available on this server." });
        return;
      }

      const meta = await probeMediaStreams(inputPath);
      const musicPath = musicFilename
        ? resolveConfinedPath(PUBLIC_MUSIC_DIR, musicFilename)
        : null;
      const validMusicPath = musicPath && fs.existsSync(musicPath) ? musicPath : null;

      const updatedClips = [...clips];
      const exportsOut: DiskExportMetadata[] = [];
      const CONCURRENCY = 2;
      for (let i = 0; i < updatedClips.length; i += CONCURRENCY) {
        const batch = updatedClips.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (clip, bIdx) => {
            try {
              const safeStart = Math.max(0, Number(clip.start) || 0);
              const safeEnd = Math.max(safeStart + 0.5, Number(clip.end) || safeStart + 10);
              const rendered = await renderAutoHighlightClip({
                inputPath,
                hasAudio: meta.hasAudio,
                mediaId: mediaId.trim(),
                projectName,
                clip: {
                  id: clip.id,
                  title: clip.title || `Clip ${i + bIdx + 1}`,
                  summary: clip.summary || "",
                  socialCaption: clip.socialCaption || "",
                  start: safeStart,
                  end: safeEnd,
                  duration: Number((safeEnd - safeStart).toFixed(2)),
                  rank: clip.rank || i + bIdx + 1,
                  viralScore: clip.viralScore ?? 80,
                },
                format,
                musicPath: validMusicPath,
                musicVolume,
                originalVolume,
                muteOriginal,
                loopSyncFade,
                musicVibe,
              });
              exportsOut.push(rendered);
              Object.assign(clip, {
                aspectRatio:
                  format === "square" ? "1:1" : format === "1080p" ? "16:9" : "9:16",
                exportFileUrl: rendered.fileUrl,
                exportFilename: rendered.filename,
                exportSizeBytes: rendered.sizeBytes,
              });
            } catch {
              // Continue remaining clips if one segment fails
            }
          })
        );
      }

      res.json({ clips: updatedClips, exports: exportsOut });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to render clips.",
      });
    }
  });

  // Dedicated 4-Track Timeline Renderer (Video + Phonk + Burned Captions + Visual Transitions) -> public/clips/ + disk job JSON
  app.post("/api/clips/mix-phonk", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    try {
      const {
        mediaId = "",
        clipId = "",
        clipFileUrl = "",
        clipFilename = "",
        projectId = "",
        projectName = "Studio Video",
        jobId = "",
        title = "Phonk Clip",
        start = 0,
        end = 0,
        videoStart,
        videoEnd,
        format = "shorts",
        aspectRatio,
        musicFilename = "",
        phonkVolume = 0.75,
        originalVolume = 0.35,
        muteOriginal = false,
        loopSyncFade = true,
        loopTrack,
        fadeOut,
        phonkOffset = 0,
        phonkStart = 0,
        phonkEnd = 0,
        musicVibe = "normal",
        viralScore = 82,
        captions = [],
        captionStyle = "bold_white",
        captionPosition = "bottom",
        captionFontSize = "md",
        timelineCaptionConfig,
        transitions = [],
        splitPoints = [],
        editStyle = "none",
        framingPreset = "",
        smartCrop = false,
      } = (req.body ?? {}) as {
        mediaId?: string;
        clipId?: string;
        clipFileUrl?: string;
        clipFilename?: string;
        projectId?: string;
        projectName?: string;
        jobId?: string;
        title?: string;
        start?: number;
        end?: number;
        videoStart?: number;
        videoEnd?: number;
        format?: string;
        aspectRatio?: string;
        musicFilename?: string;
        phonkVolume?: number;
        originalVolume?: number;
        muteOriginal?: boolean;
        loopSyncFade?: boolean;
        loopTrack?: boolean;
        fadeOut?: boolean;
        phonkOffset?: number;
        phonkStart?: number;
        phonkEnd?: number;
        musicVibe?: string;
        viralScore?: number;
        captions?: TimelineCaptionInput[];
        captionStyle?: string;
        captionPosition?: string;
        captionFontSize?: string;
        timelineCaptionConfig?: {
          style?: string;
          position?: string;
          fontSize?: string;
        };
        transitions?: TimelineTransitionInput[];
        splitPoints?: number[];
        editStyle?: string;
        framingPreset?: string;
        smartCrop?: boolean;
      };

      const hasFfmpeg = await ensureFfmpegAvailable();
      if (!hasFfmpeg) {
        res.status(503).json({ error: "FFmpeg is not available on this server." });
        return;
      }

      const safeCaptions = Array.isArray(captions) ? captions : [];
      const safeTransitions = Array.isArray(transitions) ? transitions : [];
      const safeSplits = Array.isArray(splitPoints)
        ? splitPoints.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0)
        : [];
      const safeEditStyle = String(editStyle || "none");
      const safeFramingPreset = String(framingPreset || "");

      const effectiveCaptionStyle = timelineCaptionConfig?.style || captionStyle || "bold_white";
      const effectiveCaptionPosition =
        timelineCaptionConfig?.position || captionPosition || "bottom";
      const effectiveCaptionSize =
        timelineCaptionConfig?.fontSize || captionFontSize || "md";

      const safeMusicFilename = path.basename(String(musicFilename || "").trim());
      const resolvedMusicPath = safeMusicFilename
        ? resolveConfinedPath(PUBLIC_MUSIC_DIR, safeMusicFilename)
        : null;
      const validMusicPath =
        resolvedMusicPath && fs.existsSync(resolvedMusicPath) ? resolvedMusicPath : null;

      if (
        !validMusicPath &&
        safeCaptions.length === 0 &&
        safeTransitions.length === 0 &&
        safeEditStyle === "none" &&
        !safeFramingPreset
      ) {
        res.status(400).json({
          error:
            "Select a Phonk/Funk audio track, GTA 6 Edit Style, or add Captions / Transitions on the timeline before rendering.",
        });
        return;
      }

      let sourcePath = mediaId ? findCachedMedia(String(mediaId).trim()) : null;
      let usingPreRenderedClip = false;

      if (!sourcePath) {
        const rawClipRef =
          String(clipFilename || "").trim() ||
          String(clipFileUrl || "").split("?")[0].split("#")[0].split("/").pop() ||
          "";
        let decodedClipName = rawClipRef;
        try {
          decodedClipName = decodeURIComponent(rawClipRef);
        } catch {
          decodedClipName = rawClipRef;
        }
        const safeClipName = path.basename(decodedClipName);
        if (safeClipName) {
          const clipCandidates = [
            resolveConfinedPath(PUBLIC_EXPORTS_DIR, safeClipName),
            resolveConfinedPath(PUBLIC_CLIPS_DIR, safeClipName),
          ].filter((p): p is string => Boolean(p));
          sourcePath =
            clipCandidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile()) || null;
          if (sourcePath) usingPreRenderedClip = true;
        }
      }

      if (!sourcePath || !fs.existsSync(sourcePath)) {
        res.status(404).json({
          error: "Source video or clip file not found on disk. Reload the video file or restore the stream first.",
        });
        return;
      }

      const [meta, musicMeta] = await Promise.all([
        probeMediaStreams(sourcePath),
        validMusicPath
          ? probeMediaStreams(validMusicPath).catch(() => ({ duration: 0, hasAudio: true, width: 0, height: 0 }))
          : Promise.resolve({ duration: 0, hasAudio: false, width: 0, height: 0 }),
      ]);
      const effectiveFormat = aspectRatio
        ? mapAspectRatioToFormat(aspectRatio).format
        : format || "shorts";

      const reqStart = videoStart !== undefined ? Number(videoStart) : Number(start);
      const reqEnd = videoEnd !== undefined ? Number(videoEnd) : Number(end);
      const segStart = usingPreRenderedClip ? 0 : Math.max(0, reqStart || 0);
      const segEnd = usingPreRenderedClip
        ? Math.max(0.8, meta.duration || (reqEnd - reqStart) || 15)
        : Math.max(segStart + 0.8, reqEnd || segStart + 15);

      const cleanPhonkVol = validMusicPath
        ? Math.max(0, Math.min(1, Number(phonkVolume ?? 0.75)))
        : 0;
      const cleanOrigVol = muteOriginal
        ? 0
        : Math.max(0, Math.min(1, Number(originalVolume ?? (validMusicPath ? 0.35 : 1))));
      const cleanLoopTrack = loopTrack !== undefined ? Boolean(loopTrack) : loopSyncFade !== false;
      const cleanFadeOut = fadeOut !== undefined ? Boolean(fadeOut) : loopSyncFade !== false;
      const cleanLoopFade = cleanLoopTrack && cleanFadeOut;

      const trackDur = Number(musicMeta.duration || 0);
      const cleanPhonkStart = Math.max(
        0,
        trackDur > 0.6 ? Math.min(trackDur - 0.5, Number(phonkStart || 0)) : Number(phonkStart || 0)
      );
      const cleanPhonkEnd =
        Number(phonkEnd || 0) > cleanPhonkStart + 0.3
          ? trackDur > 0
            ? Math.min(trackDur, Number(phonkEnd))
            : Number(phonkEnd)
          : trackDur;
      const cleanPhonkOffset = Math.max(
        cleanPhonkStart,
        cleanPhonkEnd > cleanPhonkStart + 0.2
          ? Math.min(cleanPhonkEnd - 0.1, Number(phonkOffset ?? cleanPhonkStart))
          : Number(phonkOffset ?? cleanPhonkStart)
      );

      const rendered = await renderAutoHighlightClip({
        inputPath: sourcePath,
        hasAudio: meta.hasAudio,
        mediaId: String(projectId || mediaId || "studio").trim(),
        projectName,
        clip: {
          id: clipId || `clip_${Date.now()}`,
          title: `${title || "Clip"}`,
          summary: "",
          socialCaption: "",
          start: segStart,
          end: segEnd,
          duration: Number((segEnd - segStart).toFixed(2)),
          rank: 1,
          viralScore: Number(viralScore || 82),
        },
        format: effectiveFormat,
        musicPath: validMusicPath,
        musicVolume: cleanPhonkVol,
        originalVolume: cleanOrigVol,
        muteOriginal: Boolean(muteOriginal),
        loopSyncFade: cleanLoopFade,
        loopTrack: cleanLoopTrack,
        fadeOut: cleanFadeOut,
        phonkOffset: cleanPhonkOffset,
        phonkStart: cleanPhonkStart,
        phonkEnd: cleanPhonkEnd,
        phonkDuration: trackDur,
        musicVibe,
        outputDir: PUBLIC_CLIPS_DIR,
        urlPrefix: "/clips",
        preserveSourceFraming: usingPreRenderedClip,
        sourceWidth: meta.width,
        sourceHeight: meta.height,
        captions: safeCaptions,
        captionStyle: effectiveCaptionStyle,
        captionPosition: effectiveCaptionPosition,
        captionFontSize: effectiveCaptionSize,
        transitions: safeTransitions,
        editStyle: safeEditStyle,
        framingPreset: safeFramingPreset,
        smartCrop: Boolean(smartCrop || safeFramingPreset),
      });

      const musicTitle = validMusicPath
        ? safeMusicFilename
            .replace(/-[0-9a-f]{6}\.[^.]+$/i, "")
            .replace(/\.[^.]+$/i, "")
            .replace(/[-_]+/g, " ")
            .trim()
        : "";

      // Persist updated clip URL/mix/caption/transition metadata into matching job JSON on disk (if present)
      try {
        const jobFiles = jobId
          ? [`${path.basename(jobId).replace(/[^a-zA-Z0-9._-]/g, "")}.json`]
          : fs.readdirSync(PUBLIC_JOBS_DIR).filter((f) => f.endsWith(".json"));
        for (const jf of jobFiles) {
          const jp = resolveConfinedPath(PUBLIC_JOBS_DIR, jf);
          if (!jp || !fs.existsSync(jp)) continue;
          const jobObj = JSON.parse(fs.readFileSync(jp, "utf8")) as {
            clips?: Array<Record<string, unknown>>;
            result?: { clips?: Array<Record<string, unknown>> };
          };
          let modified = false;
          const patchList = (arr?: Array<Record<string, unknown>>) => {
            if (!Array.isArray(arr)) return;
            for (const c of arr) {
              if (c && c.id === clipId) {
                if (!usingPreRenderedClip) {
                  c.start = Number(segStart.toFixed(2));
                  c.end = Number(segEnd.toFixed(2));
                  c.duration = Number((segEnd - segStart).toFixed(2));
                }
                c.exportFileUrl = rendered.fileUrl;
                c.exportFilename = rendered.filename;
                c.exportSizeBytes = rendered.sizeBytes;
                c.mixedMusicFilename = validMusicPath ? safeMusicFilename : "";
                c.mixedMusicTitle = musicTitle;
                c.phonkVolume = cleanPhonkVol;
                c.originalVolume = cleanOrigVol;
                c.muteOriginal = Boolean(muteOriginal);
                c.loopSyncFade = cleanLoopFade;
                c.loopTrack = cleanLoopTrack;
                c.fadeOut = cleanFadeOut;
                c.phonkOffset = cleanPhonkOffset;
                c.phonkStart = cleanPhonkStart;
                c.phonkEnd = cleanPhonkEnd;
                c.captions = safeCaptions;
                c.transitions = safeTransitions;
                c.timelineCaptionConfig = {
                  style: effectiveCaptionStyle,
                  position: effectiveCaptionPosition,
                  fontSize: effectiveCaptionSize,
                };
                c.splitPoints = safeSplits;
                c.editStyle = safeEditStyle;
                c.framingPreset = safeFramingPreset;
                modified = true;
              }
            }
          };
          patchList(jobObj.clips);
          patchList(jobObj.result?.clips);
          if (modified) {
            fs.writeFileSync(jp, JSON.stringify(jobObj, null, 2), "utf8");
          }
        }
      } catch {
        // Non-fatal job JSON sync error
      }

      res.json({
        filename: rendered.filename,
        fileUrl: rendered.fileUrl,
        sizeBytes: rendered.sizeBytes,
        seconds: rendered.seconds,
        start: Number(segStart.toFixed(2)),
        end: Number(segEnd.toFixed(2)),
        mixedMusicFilename: validMusicPath ? safeMusicFilename : "",
        mixedMusicTitle: musicTitle,
        phonkVolume: cleanPhonkVol,
        originalVolume: cleanOrigVol,
        muteOriginal: Boolean(muteOriginal),
        loopSyncFade: cleanLoopFade,
        loopTrack: cleanLoopTrack,
        fadeOut: cleanFadeOut,
        phonkOffset: cleanPhonkOffset,
        phonkStart: cleanPhonkStart,
        phonkEnd: cleanPhonkEnd,
        captions: safeCaptions,
        transitions: safeTransitions,
        timelineCaptionConfig: {
          style: effectiveCaptionStyle,
          position: effectiveCaptionPosition,
          fontSize: effectiveCaptionSize,
        },
        splitPoints: safeSplits,
        editStyle: safeEditStyle,
        framingPreset: safeFramingPreset,
        exportRecord: rendered,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to render timeline video.",
      });
    }
  });

  type BackgroundJobStatus = "downloading" | "analyzing" | "rendering" | "done" | "error";
  interface BackgroundJob {
    id: string;
    status: BackgroundJobStatus;
    progress: string;
    step: string;
    clips?: unknown[];
    result?: Record<string, unknown>;
    error?: string;
    updatedAt: number;
  }

  const jobFallbackStore = new Map<string, BackgroundJob>();

  function sanitizeJobId(jobId: string): string {
    return path.basename(String(jobId || "").trim()).replace(/[^a-zA-Z0-9._-]/g, "");
  }

  function getJobFilePath(jobId: string): string | null {
    const cleanId = sanitizeJobId(jobId);
    if (!cleanId) return null;
    return resolveConfinedPath(PUBLIC_JOBS_DIR, `${cleanId}.json`);
  }

  function loadJob(jobId: string): BackgroundJob | null {
    const cleanId = sanitizeJobId(jobId);
    if (!cleanId) return null;

    const cached = jobFallbackStore.get(cleanId);
    if (cached) {
      return cached;
    }

    const filePath = getJobFilePath(cleanId);
    if (filePath && fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed = JSON.parse(raw) as BackgroundJob;
        if (parsed && typeof parsed === "object") {
          const hydrated: BackgroundJob = {
            ...parsed,
            id: cleanId,
            step: parsed.step || parsed.progress || "",
          };
          jobFallbackStore.set(cleanId, hydrated);
          return hydrated;
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  function saveJob(job: BackgroundJob): BackgroundJob | null {
    const cleanId = sanitizeJobId(job.id);
    const filePath = getJobFilePath(cleanId);
    if (!cleanId || !filePath) return null;

    fs.mkdirSync(path.join(process.cwd(), "public", "jobs"), { recursive: true });
    const next: BackgroundJob = {
      id: cleanId,
      status: job.status,
      progress: job.progress,
      step: job.step || job.progress,
      ...(job.clips !== undefined ? { clips: job.clips } : {}),
      ...(job.result !== undefined ? { result: job.result } : {}),
      ...(job.error !== undefined ? { error: job.error } : {}),
      updatedAt: job.updatedAt || Date.now(),
    };

    jobFallbackStore.set(cleanId, next);
    try {
      fs.writeFileSync(filePath, JSON.stringify(next, null, 2), "utf8");
    } catch {
      // Keep memory mirror if disk write encounters a transient lock
    }
    return next;
  }

  function updateBackgroundJob(
    jobId: string,
    patch: Partial<Omit<BackgroundJob, "id">>
  ) {
    const cleanId = sanitizeJobId(jobId);
    if (!cleanId) return;
    const existing = loadJob(cleanId) || {
      id: cleanId,
      status: "downloading" as BackgroundJobStatus,
      progress: "1/3 Downloading video with yt-dlp...",
      step: "1/3 Downloading video with yt-dlp...",
      updatedAt: Date.now(),
    };
    saveJob({
      ...existing,
      ...patch,
      id: cleanId,
      step: patch.step ?? patch.progress ?? existing.step ?? existing.progress,
      updatedAt: Date.now(),
    });
  }

  function setYoutubeJobStep(jobId: string, step: string, _done = false, error?: string) {
    const cleanId = sanitizeJobId(jobId);
    if (!cleanId) return;
    if (error) {
      updateBackgroundJob(cleanId, { status: "error", progress: step, step, error });
    } else {
      updateBackgroundJob(cleanId, { progress: step, step });
    }
  }

  app.get("/api/jobs/:jobId", (req, res) => {
    const jobId = String(req.params.jobId || "").trim();
    const job = loadJob(jobId);
    if (!job) {
      res.status(200).json({
        id: jobId,
        status: "running",
        progress: "Processing video in studio engine...",
        step: "Processing video in studio engine...",
      });
      return;
    }
    res.json({
      id: job.id,
      status: job.status,
      progress: job.progress,
      step: job.step || job.progress,
      clips: job.clips,
      result: job.result,
      error: job.error,
      updatedAt: job.updatedAt,
    });
  });

  app.get("/api/process-youtube/status/:jobId", (req, res) => {
    const jobId = String(req.params.jobId || "").trim();
    const job = loadJob(jobId);
    if (job) {
      res.json({
        step: job.step || job.progress,
        done: job.status === "done" || job.status === "error",
        error: job.error,
      });
      return;
    }
    res.json({ step: "", done: false });
  });

  function mapAspectRatioToFormat(aspectRatio?: string): { format: string; label: string } {
    const raw = String(aspectRatio || "9:16").trim().toLowerCase();
    if (raw === "16:9" || raw === "1080p" || raw === "1920x1080") {
      return { format: "1080p", label: "16:9" };
    }
    if (raw === "1:1" || raw === "square" || raw === "1080x1080") {
      return { format: "square", label: "1:1" };
    }
    return { format: "shorts", label: "9:16" };
  }

  async function processYoutubeUrlPipeline(opts: {
    url: string;
    aspectRatio?: string;
    suggestion?: string;
    musicTrack?: string;
    musicVolume?: number;
    originalVolume?: number;
    muteOriginal?: boolean;
    loopSyncFade?: boolean;
    musicVibe?: string;
    cookieSessionId?: string;
    jobId?: string;
    onProgress?: (step: string, percent: number) => void;
  }) {
    const rawUrl = String(opts.url || "").trim();
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only HTTP and HTTPS URLs are supported.");
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new Error("Private or local network URLs are not allowed.");
    }

    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host.includes("youtu.be")) {
      videoId = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    } else if (
      parsed.pathname.startsWith("/shorts/") ||
      parsed.pathname.startsWith("/live/") ||
      parsed.pathname.startsWith("/embed/")
    ) {
      videoId = parsed.pathname.split("/")[2] || "";
    } else {
      videoId = parsed.searchParams.get("v") || "";
    }

    const canonicalUrl =
      /^[A-Za-z0-9_-]{11}$/.test(videoId)
        ? `https://www.youtube.com/watch?v=${videoId}`
        : rawUrl;

    let suggestedTitle = videoId ? `YouTube Video (${videoId})` : "Downloaded Video";
    if (videoId) {
      const oembed = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`
      ).catch(() => null);
      if (oembed?.ok) {
        const meta = (await oembed.json()) as { title?: string };
        if (meta.title) suggestedTitle = meta.title;
      }
    }

    const jobId = String(opts.jobId || "").trim();
    const dlStartMsg = "1/3 Downloading video with yt-dlp...";
    opts.onProgress?.(dlStartMsg, 15);
    setYoutubeJobStep(jobId, dlStartMsg);
    updateBackgroundJob(jobId, {
      status: "downloading",
      progress: dlStartMsg,
    });

    let downloadedPath = videoId ? findExistingDownloadedVideo(videoId) || "" : "";
    if (!downloadedPath) {
      prepareYtDlpTargetDirsAndCleanup();
      if (videoId) cleanStaleDownloadArtifacts(videoId);
      const outTemplate = path.join(PUBLIC_DOWNLOADS_DIR, "%(id)s.%(ext)s");
      const ytArgs = [
        "--no-part",
        "--concurrent-fragments",
        "1",
        "--no-cache-dir",
        "--js-runtimes",
        `node:${process.execPath}`,
        "--newline",
        "--retries",
        "10",
        "--fragment-retries",
        "10",
        "--socket-timeout",
        "30",
        "-f",
        "bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080]/bv*[height<=1080]+ba/b[height<=1080]/best",
        "--merge-output-format",
        "mp4",
        "--print",
        "after_move:filepath",
        "-o",
        outTemplate,
        "--",
        canonicalUrl,
      ];

      const { stdout } = await runYtDlp(ytArgs, {
        timeoutMs: 1200000,
        cookieSessionId: opts.cookieSessionId,
        onStdoutLine: (line) => {
          const dlMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?%)(?:\s+of\s+(\S+))?(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i);
          if (dlMatch) {
            const pctStr = dlMatch[1];
            const pctNum = Number.parseFloat(pctStr) || 0;
            const mappedPct = Math.max(15, Math.min(54, Math.round(15 + pctNum * 0.39)));
            const eta = dlMatch[4] ? ` · ETA ${dlMatch[4]}` : "";
            const msg = `1/3 Downloading video with yt-dlp... (${pctStr}${eta})`;
            opts.onProgress?.(msg, mappedPct);
            setYoutubeJobStep(jobId, msg);
            updateBackgroundJob(jobId, { status: "downloading", progress: msg });
          }
        },
      });

      const printed = stdout
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();
      if (printed && isUsableMediaFile(printed)) {
        downloadedPath = printed;
      } else if (videoId) {
        downloadedPath = findExistingDownloadedVideo(videoId) || "";
      }
    }

    if (!downloadedPath || !fs.existsSync(downloadedPath)) {
      throw new Error("yt-dlp finished without writing an MP4 file into public/downloads/.");
    }

    const mediaId = crypto.randomUUID();
    const cachedCopyPath = path.join(
      MEDIA_CACHE_DIR,
      `${mediaId}${path.extname(downloadedPath) || ".mp4"}`
    );
    try {
      fs.linkSync(downloadedPath, cachedCopyPath);
    } catch {
      fs.copyFileSync(downloadedPath, cachedCopyPath);
    }
    registerCachedMedia(mediaId, downloadedPath);

    const result = await autoGenerateClipsFromMedia({
      inputPath: downloadedPath,
      mediaId,
      projectName: suggestedTitle,
      platform: "YouTube",
      downloadedFileUrl: `/downloads/${encodeURIComponent(path.basename(downloadedPath))}`,
      aspectRatio: opts.aspectRatio || "9:16",
      suggestion: opts.suggestion,
      musicFilename: opts.musicTrack,
      musicVolume: opts.musicVolume ?? 0.75,
      originalVolume: opts.originalVolume ?? 0.35,
      muteOriginal: opts.muteOriginal ?? false,
      loopSyncFade: opts.loopSyncFade ?? true,
      musicVibe: opts.musicVibe || "normal",
      jobId,
      onProgress: opts.onProgress,
    });

    return {
      mode: result.mode,
      platform: "YouTube",
      title: result.title,
      mediaId: result.mediaId,
      downloadedFileUrl: result.downloadedFileUrl,
      duration: result.duration,
      width: result.width,
      height: result.height,
      aspectRatio: result.aspectRatio,
      clips: result.clips,
      exports: result.exports,
      clipUrls: result.clipUrls,
    };
  }

  // Primary Direct NDJSON Streaming Pipeline (never relies on separate GET /api/jobs/:jobId polling)
  app.post("/api/process", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);

    const {
      url = "",
      mediaId = "",
      projectName = "Studio Video",
      aspectRatio = "9:16",
      format = "shorts",
      suggestion = "",
      musicTrack = "",
      musicFilename = "",
      musicVolume = 0.75,
      originalVolume = 0.35,
      muteOriginal = false,
      loopSyncFade = true,
      musicVibe = "normal",
      durationHint = 0,
      jobId: rawJobId = "",
    } = (req.body ?? {}) as {
      url?: string;
      mediaId?: string;
      projectName?: string;
      aspectRatio?: string;
      format?: string;
      suggestion?: string;
      musicTrack?: string;
      musicFilename?: string;
      musicVolume?: number;
      originalVolume?: number;
      muteOriginal?: boolean;
      loopSyncFade?: boolean;
      musicVibe?: string;
      durationHint?: number;
      jobId?: string;
    };

    const cleanUrl = String(url || "").trim();
    const cleanMediaId = String(mediaId || "").trim();
    const cleanSuggestion = String(suggestion || "").trim();
    const effectiveMusic = String(musicTrack || musicFilename || "").trim();
    const jobId =
      String(rawJobId || "").trim() || `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    const emit = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };
    const emitProgress = (step: string, percent: number) => {
      emit({ type: "progress", step, percent });
    };

    const pingTimer = setInterval(() => emit({ type: "ping" }), 12000);

    try {
      if (cleanMediaId) {
        const inputPath = findCachedMedia(cleanMediaId);
        if (!inputPath) {
          throw new Error("Uploaded media not found or expired on disk.");
        }
        emitProgress(
          cleanSuggestion
            ? "2/3 Applying your Clip Suggestion..."
            : "2/3 Detecting viral moments with Gemini...",
          58
        );
        updateBackgroundJob(jobId, {
          status: "analyzing",
          progress: "2/3 Detecting viral moments with Gemini...",
        });
        const result = await autoGenerateClipsFromMedia({
          inputPath,
          mediaId: cleanMediaId,
          projectName,
          platform: "Upload",
          aspectRatio,
          format,
          suggestion: cleanSuggestion,
          musicFilename: effectiveMusic,
          musicVolume,
          originalVolume,
          muteOriginal,
          loopSyncFade,
          musicVibe,
          durationHint,
          jobId,
          onProgress: emitProgress,
        });
        const finalPayload = {
          mode: result.mode,
          platform: result.platform,
          title: result.title,
          mediaId: result.mediaId,
          duration: result.duration,
          width: result.width,
          height: result.height,
          aspectRatio: result.aspectRatio,
          clips: result.clips,
          exports: result.exports,
          clipUrls: result.clipUrls,
        };
        updateBackgroundJob(jobId, {
          status: "done",
          progress: `Completed ${result.clips.length} highlight clips`,
          clips: result.clips,
          result: finalPayload,
        });
        emit({ type: "done", ...finalPayload });
        return;
      }

      if (!cleanUrl) {
        throw new Error("Please paste a valid video or YouTube URL, or upload a video file.");
      }

      let parsed: URL;
      try {
        parsed = new URL(cleanUrl);
      } catch {
        throw new Error("Invalid URL format. Include https:// at the start.");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only HTTP and HTTPS URLs are supported.");
      }
      if (isBlockedHostname(parsed.hostname)) {
        throw new Error("Private or local network URLs are not allowed.");
      }

      const host = parsed.hostname.toLowerCase();
      if (host.includes("youtube.com") || host.includes("youtu.be")) {
        emitProgress("1/3 Downloading video with yt-dlp...", 10);
        const result = await processYoutubeUrlPipeline({
          url: cleanUrl,
          aspectRatio,
          suggestion: cleanSuggestion,
          musicTrack: effectiveMusic,
          musicVolume,
          originalVolume,
          muteOriginal,
          loopSyncFade,
          musicVibe,
          cookieSessionId: sanitizeCookieSessionId(req.headers["x-clipforge-cookie-id"]),
          jobId,
          onProgress: emitProgress,
        });
        updateBackgroundJob(jobId, {
          status: "done",
          progress: `Completed ${result.clips.length} highlight clips`,
          clips: result.clips,
          result,
        });
        emit({ type: "done", ...result });
        return;
      }

      // Kick or direct MP4 / HLS stream URL
      let mediaUrl: string | null = null;
      let suggestedTitle = "";
      let platform = "direct";
      emitProgress("1/3 Resolving video stream URL...", 15);

      if (host.includes("kick.com")) {
        platform = "Kick";
        const clipMatch = parsed.pathname.match(/\/clips\/(clip_[A-Za-z0-9]+)/);
        const vodMatch = parsed.pathname.match(/\/video\/([0-9a-f-]{36})/i);
        if (clipMatch) {
          const clipRes = await fetch(`https://kick.com/api/v2/clips/${clipMatch[1]}`, {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          });
          if (clipRes.ok) {
            const data = (await clipRes.json()) as {
              clip?: { clip_url?: string; video_url?: string; title?: string };
            };
            mediaUrl = data.clip?.clip_url || data.clip?.video_url || null;
            suggestedTitle = data.clip?.title || `kick-${clipMatch[1]}`;
          }
        } else if (vodMatch) {
          const vodRes = await fetch(`https://kick.com/api/v1/video/${vodMatch[1]}`, {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          });
          if (vodRes.ok) {
            const data = (await vodRes.json()) as {
              source?: string;
              livestream?: { session_title?: string };
            };
            mediaUrl = data.source || null;
            suggestedTitle = data.livestream?.session_title || `kick-vod-${vodMatch[1].slice(0, 8)}`;
          }
        }
      }

      const lowerPath = parsed.pathname.toLowerCase();
      if (!mediaUrl && /\.(mp4|webm|mov|m4v|m3u8)$/i.test(lowerPath)) {
        mediaUrl = cleanUrl;
        suggestedTitle = path.basename(parsed.pathname) || "imported-video.mp4";
      }

      if (!mediaUrl && platform === "direct") {
        const headRes = await fetch(cleanUrl, { method: "HEAD", redirect: "follow" }).catch(
          () => null
        );
        const ct = headRes?.headers.get("content-type")?.toLowerCase() ?? "";
        if (ct.startsWith("video/") || ct.includes("mpegurl")) {
          mediaUrl = cleanUrl;
          suggestedTitle = path.basename(parsed.pathname) || "imported-video.mp4";
        }
      }

      if (!mediaUrl) {
        throw new Error(
          "This URL did not expose a direct video stream. Paste a YouTube link or upload a local video file."
        );
      }

      const newMediaId = crypto.randomUUID();
      const cachedPath = path.join(MEDIA_CACHE_DIR, `${newMediaId}.mp4`);
      emitProgress("1/3 Downloading remote video file...", 28);

      if (mediaUrl.toLowerCase().includes(".m3u8")) {
        await runFfmpegRemux(mediaUrl, cachedPath);
      } else {
        const upstream = await fetch(mediaUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
        });
        if (!upstream.ok || !upstream.body) {
          throw new Error(`Upstream server returned HTTP ${upstream.status} while downloading video.`);
        }
        const reader = upstream.body.getReader();
        const ws = fs.createWriteStream(cachedPath);
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) ws.write(Buffer.from(value));
          }
        } finally {
          ws.end();
        }
        await new Promise<void>((resolve) => ws.on("finish", resolve));
      }

      const result = await autoGenerateClipsFromMedia({
        inputPath: cachedPath,
        mediaId: newMediaId,
        projectName: suggestedTitle || "Imported Stream",
        platform,
        format: format || mapAspectRatioToFormat(aspectRatio).format,
        aspectRatio,
        suggestion: cleanSuggestion,
        musicFilename: effectiveMusic,
        musicVolume,
        originalVolume,
        muteOriginal,
        loopSyncFade,
        musicVibe,
        jobId,
        onProgress: emitProgress,
      });

      const finalPayload = {
        mode: result.mode,
        platform,
        title: suggestedTitle || "Imported Video",
        mediaId: newMediaId,
        duration: result.duration,
        width: result.width,
        height: result.height,
        aspectRatio: result.aspectRatio,
        clips: result.clips,
        exports: result.exports,
        clipUrls: result.clipUrls,
      };
      updateBackgroundJob(jobId, {
        status: "done",
        progress: `Completed ${result.clips.length} highlight clips`,
        clips: result.clips,
        result: finalPayload,
      });
      emit({ type: "done", ...finalPayload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to process video.";
      setYoutubeJobStep(jobId, msg, true, msg);
      updateBackgroundJob(jobId, { status: "error", progress: msg, error: msg });
      emit({ type: "error", message: msg });
    } finally {
      clearInterval(pingTimer);
      if (!res.writableEnded) res.end();
    }
  });

  // Real backend YouTube download -> FFprobe + Gemini highlights -> FFmpeg cut & mix into public/exports/ (non-blocking 202 job)
  app.post("/api/process-youtube", (req, res) => {
    try {
      const {
        url = "",
        aspectRatio = "9:16",
        suggestion = "",
        musicTrack = "",
        musicVolume = 0.75,
        originalVolume = 0.35,
        muteOriginal = false,
        loopSyncFade = true,
        musicVibe = "normal",
        cookieSessionId: bodyCookieId = "",
        jobId: rawJobId = "",
      } = (req.body ?? {}) as {
        url?: string;
        aspectRatio?: string;
        suggestion?: string;
        musicTrack?: string;
        musicVolume?: number;
        originalVolume?: number;
        muteOriginal?: boolean;
        loopSyncFade?: boolean;
        musicVibe?: string;
        cookieSessionId?: string;
        jobId?: string;
      };
      const reqCookieSessionId = sanitizeCookieSessionId(
        req.headers["x-clipforge-cookie-id"] || bodyCookieId
      );

      const cleanUrl = String(url || "").trim();
      if (!cleanUrl) {
        res.status(400).json({ error: "Please paste a valid YouTube URL." });
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(cleanUrl);
      } catch {
        res.status(400).json({ error: "Invalid URL format. Include https:// at the start." });
        return;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        res.status(400).json({ error: "Only HTTP and HTTPS URLs are supported." });
        return;
      }
      if (isBlockedHostname(parsed.hostname)) {
        res.status(400).json({ error: "Private or local network URLs are not allowed." });
        return;
      }

      const jobId =
        String(rawJobId || "").trim() || `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

      updateBackgroundJob(jobId, {
        status: "downloading",
        progress: "1/3 Downloading video with yt-dlp...",
      });

      res.status(202).json({ jobId });

      void (async () => {
        try {
          const result = await processYoutubeUrlPipeline({
            url: cleanUrl,
            aspectRatio,
            suggestion: String(suggestion || "").trim() || undefined,
            musicTrack,
            musicVolume,
            originalVolume,
            muteOriginal,
            loopSyncFade,
            musicVibe,
            cookieSessionId: reqCookieSessionId,
            jobId,
          });
          updateBackgroundJob(jobId, {
            status: "done",
            progress: `Completed ${result.clips.length} highlight clips`,
            clips: result.clips,
            result,
          });
        } catch (err) {
          const stderrMsg = err instanceof Error ? err.message : "YouTube processing failed.";
          setYoutubeJobStep(jobId, stderrMsg, true, stderrMsg);
          updateBackgroundJob(jobId, {
            status: "error",
            progress: stderrMsg,
            error: stderrMsg,
          });
        }
      })();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to start YouTube job.";
      res.status(500).json({ error: msg });
    }
  });

  // Import video from URL -> download -> auto-detect 3-5 highlights -> render clips into public/exports/
  app.post("/api/import-url", async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const {
      url: rawUrlInput = "",
      format = "shorts",
      aspectRatio,
      musicFilename = "",
      musicTrack = "",
      musicVolume = 0.25,
      musicVibe = "normal",
      jobId = "",
    } = (req.body ?? {}) as {
      url?: string;
      format?: string;
      aspectRatio?: string;
      musicFilename?: string;
      musicTrack?: string;
      musicVolume?: number;
      musicVibe?: string;
      jobId?: string;
    };
    const rawUrl = String(rawUrlInput).trim();
    if (!rawUrl) {
      res.status(400).json({ error: "Please paste a valid video or YouTube URL." });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: "Invalid URL format. Include https:// at the start." });
      return;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      res.status(400).json({ error: "Only HTTP and HTTPS links are supported." });
      return;
    }

    if (isBlockedHostname(parsed.hostname)) {
      res.status(400).json({ error: "Private or local network URLs are not allowed." });
      return;
    }

    const host = parsed.hostname.toLowerCase();
    let mediaUrl: string | null = null;
    let suggestedTitle = "";
    let platform = "direct";

    try {
      // 1. YouTube -> route directly through non-blocking yt-dlp + FFmpeg background job
      if (host.includes("youtube.com") || host.includes("youtu.be")) {
        const bgJobId =
          String(jobId || "").trim() || `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
        updateBackgroundJob(bgJobId, {
          status: "downloading",
          progress: "1/3 Downloading video with yt-dlp...",
        });
        res.status(202).json({ jobId: bgJobId });

        void (async () => {
          try {
            const result = await processYoutubeUrlPipeline({
              url: rawUrl,
              aspectRatio:
                aspectRatio || (format === "1080p" ? "16:9" : format === "square" ? "1:1" : "9:16"),
              musicTrack: musicTrack || musicFilename,
              musicVolume,
              musicVibe,
              cookieSessionId: sanitizeCookieSessionId(req.headers["x-clipforge-cookie-id"]),
              jobId: bgJobId,
            });
            updateBackgroundJob(bgJobId, {
              status: "done",
              progress: `Completed ${result.clips.length} highlight clips`,
              clips: result.clips,
              result,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : "YouTube processing failed.";
            setYoutubeJobStep(bgJobId, msg, true, msg);
            updateBackgroundJob(bgJobId, {
              status: "error",
              progress: msg,
              error: msg,
            });
          }
        })();
        return;
      }

      // 2. Kick clips & VOD resolution via public Kick API
      if (host.includes("kick.com")) {
        platform = "Kick";
        const clipMatch = parsed.pathname.match(/\/clips\/(clip_[A-Za-z0-9]+)/);
        const vodMatch = parsed.pathname.match(/\/video\/([0-9a-f-]{36})/i);

        if (clipMatch) {
          const clipRes = await fetch(`https://kick.com/api/v2/clips/${clipMatch[1]}`, {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          });
          if (clipRes.ok) {
            const data = (await clipRes.json()) as {
              clip?: { clip_url?: string; video_url?: string; title?: string };
            };
            mediaUrl = data.clip?.clip_url || data.clip?.video_url || null;
            suggestedTitle = data.clip?.title || `kick-${clipMatch[1]}`;
          }
        } else if (vodMatch) {
          const vodRes = await fetch(`https://kick.com/api/v1/video/${vodMatch[1]}`, {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          });
          if (vodRes.ok) {
            const data = (await vodRes.json()) as {
              source?: string;
              livestream?: { session_title?: string };
            };
            mediaUrl = data.source || null;
            suggestedTitle = data.livestream?.session_title || `kick-vod-${vodMatch[1].slice(0, 8)}`;
          }
        }
      }

      // 3. Direct media or HLS link detection
      const lowerPath = parsed.pathname.toLowerCase();
      if (!mediaUrl && /\.(mp4|webm|mov|m4v|m3u8)$/i.test(lowerPath)) {
        mediaUrl = rawUrl;
        suggestedTitle = path.basename(parsed.pathname) || "imported-video.mp4";
      }

      if (!mediaUrl && platform === "direct") {
        const headRes = await fetch(rawUrl, { method: "HEAD", redirect: "follow" }).catch(
          () => null
        );
        const ct = headRes?.headers.get("content-type")?.toLowerCase() ?? "";
        if (ct.startsWith("video/") || ct.includes("mpegurl")) {
          mediaUrl = rawUrl;
          suggestedTitle = path.basename(parsed.pathname) || "imported-video.mp4";
        }
      }

      if (!mediaUrl) {
        res.status(422).json({
          error: "This URL did not expose a direct video stream. Paste a YouTube link or upload a local video file.",
        });
        return;
      }

      const mediaId = crypto.randomUUID();
      const cachedPath = path.join(MEDIA_CACHE_DIR, `${mediaId}.mp4`);

      if (mediaUrl.toLowerCase().includes(".m3u8")) {
        await runFfmpegRemux(mediaUrl, cachedPath);
      } else {
        const upstream = await fetch(mediaUrl, {
          headers: { "User-Agent": "Mozilla/5.0" },
          redirect: "follow",
        });
        if (!upstream.ok || !upstream.body) {
          res.status(422).json({
            error: `Upstream server returned HTTP ${upstream.status} while downloading video.`,
          });
          return;
        }
        const reader = upstream.body.getReader();
        const ws = fs.createWriteStream(cachedPath);
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) ws.write(Buffer.from(value));
          }
        } finally {
          ws.end();
        }
        await new Promise<void>((resolve) => ws.on("finish", resolve));
      }

      const auto = await autoGenerateClipsFromMedia({
        inputPath: cachedPath,
        mediaId,
        projectName: suggestedTitle || "Imported Stream",
        format,
        musicFilename: musicTrack || musicFilename,
        musicVolume,
        musicVibe,
      });

      res.json({
        mode: "auto_clips",
        platform,
        title: suggestedTitle || "Imported Video",
        mediaId,
        duration: auto.meta.duration,
        width: auto.meta.width,
        height: auto.meta.height,
        clips: auto.clips,
        exports: auto.exports,
        clipUrls: auto.exports.map((e) => e.fileUrl),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to download and process URL.";
      res.status(422).json({
        error: msg,
        stderr: msg,
      });
    }
  });

  function buildAnalysisTranscriptLines(words: WordToken[]): string[] {
    const groupSize =
      words.length > 4000 ? 40 : words.length > 1200 ? 24 : words.length > 500 ? 14 : 8;
    const lines: string[] = [];
    for (let i = 0; i < words.length; i += groupSize) {
      const chunk = words.slice(i, i + groupSize);
      const t0 = chunk[0].start.toFixed(1);
      const t1 = chunk[chunk.length - 1].end.toFixed(1);
      lines.push(`[${t0}s-${t1}s] ${chunk.map((w) => w.text).join(" ")}`);
    }
    return lines;
  }

  function toViralTier(score: number): "Breakout" | "High" | "Steady" {
    if (score >= 85) return "Breakout";
    if (score >= 70) return "High";
    return "Steady";
  }

  function buildClipCaptionsFromWords(
    words: WordToken[],
    start: number,
    end: number
  ): Array<{ id: string; start: number; end: number; text: string }> {
    const inside = words.filter((w) => !w.deleted && w.end > start && w.start < end);
    const out: Array<{ id: string; start: number; end: number; text: string }> = [];
    let cur: WordToken[] = [];
    for (const w of inside) {
      const prev = cur[cur.length - 1];
      if (
        cur.length > 0 &&
        (cur.length >= 5 || w.start - prev.end > 0.7 || /[.!?]$/.test(prev.text))
      ) {
        out.push({
          id: `cap_${out.length}_${Math.round(cur[0].start * 10)}`,
          start: Number(cur[0].start.toFixed(2)),
          end: Number(prev.end.toFixed(2)),
          text: cur.map((t) => t.text).join(" "),
        });
        cur = [];
      }
      cur.push(w);
    }
    if (cur.length > 0) {
      out.push({
        id: `cap_${out.length}_${Math.round(cur[0].start * 10)}`,
        start: Number(cur[0].start.toFixed(2)),
        end: Number(cur[cur.length - 1].end.toFixed(2)),
        text: cur.map((t) => t.text).join(" "),
      });
    }
    return out;
  }

  function buildNormalizedClips(
    raw: Array<{
      title?: string;
      hookTitle?: string;
      summary?: string;
      socialCaption?: string;
      start?: number;
      end?: number;
      startTime?: number;
      endTime?: number;
      retentionRank?: number;
      viralScore?: number;
      hookScore?: number;
      pacingScore?: number;
      shareabilityScore?: number;
      bestPlatform?: string;
      viralTip?: string;
      captions?: Array<{ text: string; start?: number; end?: number }>;
    }>,
    words: WordToken[],
    totalDur: number,
    targetCount: number,
    minSec: number,
    maxSec: number
  ) {
    const safeTotal = Math.max(2, Number(totalDur) || 30);
    // Guarantee clips are strictly shorter than the full video whenever total duration > 8s
    const strictMaxSpan =
      safeTotal > 8
        ? Math.min(maxSec, Math.max(4, Number((safeTotal * 0.62).toFixed(1))))
        : safeTotal;
    const strictMinSpan = Math.min(
      minSec,
      Math.max(2.5, Number((safeTotal * 0.25).toFixed(1)))
    );

    const clips: Array<{
      id: string;
      title: string;
      summary: string;
      socialCaption: string;
      start: number;
      end: number;
      duration: number;
      rank: number;
      source: "ai" | "manual";
      captions: Array<{ id: string; start: number; end: number; text: string }>;
      viralScore: number;
      viralTier: "Breakout" | "High" | "Steady";
      hookScore: number;
      pacingScore: number;
      shareabilityScore: number;
      bestPlatform: string;
      viralTip: string;
      createdAt: number;
    }> = [];

    const batchCreatedAt = Date.now();

    const overlapsExisting = (s: number, e: number) =>
      clips.some((ex) => {
        const inter = Math.max(0, Math.min(ex.end, e) - Math.max(ex.start, s));
        const minSpan = Math.max(1, Math.min(ex.end - ex.start, e - s));
        return inter / minSpan > 0.65;
      });

    for (let idx = 0; idx < raw.length && clips.length < targetCount; idx++) {
      const c = raw[idx];
      const rawS = Number(c.startTime ?? c.start);
      const rawE = Number(c.endTime ?? c.end);
      const safeStart = Math.max(0, Math.min(safeTotal - 2, Number.isFinite(rawS) ? rawS : 0));
      const fallbackEnd = Math.min(safeTotal, safeStart + Math.min(25, strictMaxSpan));
      const candidateEnd =
        Number.isFinite(rawE) && rawE > safeStart + 1
          ? Math.min(safeTotal, rawE)
          : fallbackEnd;
      const clampedEnd = Math.min(safeTotal, Math.min(candidateEnd, safeStart + strictMaxSpan));

      let finalStart = Number(safeStart.toFixed(2));
      let finalEnd = Number(Math.max(finalStart + Math.min(2, strictMinSpan), clampedEnd).toFixed(2));

      if (words.length > 0) {
        const startWord = words.reduce((best, w) =>
          Math.abs(w.start - safeStart) < Math.abs(best.start - safeStart) ? w : best
        );
        const endWord = words.reduce((best, w) =>
          Math.abs(w.end - clampedEnd) < Math.abs(best.end - clampedEnd) ? w : best
        );
        finalStart = Number(Math.max(0, startWord.start - 0.12).toFixed(2));
        finalEnd = Number(
          Math.min(
            safeTotal,
            Math.max(finalStart + 2, endWord.end + 0.18),
            finalStart + strictMaxSpan
          ).toFixed(2)
        );
      }

      if (safeTotal > 8 && finalEnd - finalStart >= safeTotal * 0.85) {
        finalEnd = Number(Math.min(safeTotal, finalStart + strictMaxSpan).toFixed(2));
      }
      if (finalEnd <= finalStart + 1) continue;
      if (overlapsExisting(finalStart, finalEnd) && safeTotal >= 18) continue;

      const aiCaps = Array.isArray(c.captions)
        ? c.captions
            .filter((cap) => String(cap?.text || "").trim().length > 0)
            .map((cap, ci) => {
              const cs = Math.max(
                finalStart,
                Math.min(finalEnd - 0.3, Number(cap.start) || finalStart + ci * 2.5)
              );
              const ce = Math.min(
                finalEnd,
                Math.max(cs + 0.4, Number(cap.end) || cs + 2.5)
              );
              return {
                id: `cap_${idx}_${ci}`,
                start: Number(cs.toFixed(2)),
                end: Number(ce.toFixed(2)),
                text: String(cap.text).trim(),
              };
            })
        : [];
      const builtCaptions =
        aiCaps.length > 0 ? aiCaps : buildClipCaptionsFromWords(words, finalStart, finalEnd);

      const vScore = Math.max(45, Math.min(99, Math.round(Number(c.viralScore) || 78)));
      clips.push({
        id: `clip_${Date.now()}_${clips.length}`,
        title: (c.hookTitle || c.title || `Highlight ${clips.length + 1}`).trim(),
        summary: c.summary || "High-energy moment ready for short-form release.",
        socialCaption: c.socialCaption || "",
        start: finalStart,
        end: finalEnd,
        duration: Number((finalEnd - finalStart).toFixed(2)),
        rank: c.retentionRank || clips.length + 1,
        source: "ai",
        captions: builtCaptions,
        viralScore: vScore,
        viralTier: toViralTier(vScore),
        hookScore: Math.max(40, Math.min(99, Math.round(Number(c.hookScore) || vScore))),
        pacingScore: Math.max(40, Math.min(99, Math.round(Number(c.pacingScore) || vScore - 3))),
        shareabilityScore: Math.max(
          40,
          Math.min(99, Math.round(Number(c.shareabilityScore) || vScore - 5))
        ),
        bestPlatform: c.bestPlatform || "YouTube Shorts",
        viralTip: c.viralTip || "Keep animated captions centered for mobile viewers.",
        createdAt: batchCreatedAt,
      });
    }

    // Guarantee at least 2-5 distinct trimmed clips whenever video duration >= 8s
    const desiredMin =
      safeTotal >= 15
        ? Math.max(3, Math.min(targetCount, Math.floor(safeTotal / 5)))
        : safeTotal >= 8
        ? 2
        : 1;
    if (clips.length < desiredMin) {
      const slotSpan = Math.min(
        strictMaxSpan,
        Math.max(strictMinSpan, Number((safeTotal / Math.max(desiredMin, 2)).toFixed(2)))
      );
      for (let slot = 0; slot < desiredMin * 2 && clips.length < desiredMin; slot++) {
        const candidateStart = (slot * Math.max(1, safeTotal - slotSpan)) / Math.max(1, desiredMin);
        if (candidateStart + 2 >= safeTotal) break;
        const candidateEnd = Math.min(safeTotal, candidateStart + slotSpan);
        let fs = Number(candidateStart.toFixed(2));
        let fe = Number(candidateEnd.toFixed(2));

        if (words.length > 0) {
          const sWord = words.reduce((best, w) =>
            Math.abs(w.start - candidateStart) < Math.abs(best.start - candidateStart) ? w : best
          );
          const eWord = words.reduce((best, w) =>
            Math.abs(w.end - candidateEnd) < Math.abs(best.end - candidateEnd) ? w : best
          );
          fs = Number(Math.max(0, sWord.start - 0.1).toFixed(2));
          fe = Number(
            Math.min(safeTotal, Math.max(fs + 3, eWord.end + 0.15), fs + strictMaxSpan).toFixed(2)
          );
        }
        if (overlapsExisting(fs, fe)) continue;

        const sliceWords = words.filter((w) => w.start >= fs && w.end <= fe);
        const preview = sliceWords.slice(0, 6).map((w) => w.text).join(" ");
        const wps = sliceWords.length / Math.max(1, fe - fs);
        const estScore = Math.max(64, Math.min(86, Math.round(66 + wps * 5)));

        clips.push({
          id: `clip_${Date.now()}_fill_${clips.length}`,
          title: preview ? `${preview.replace(/[.,!?]+$/, "")}…` : `Highlight ${clips.length + 1}`,
          summary: "Trimmed highlight window ready for framing, transitions, and captions.",
          socialCaption: "",
          start: fs,
          end: fe,
          duration: Number((fe - fs).toFixed(2)),
          rank: clips.length + 1,
          source: "ai",
          captions: buildClipCaptionsFromWords(words, fs, fe),
          viralScore: estScore,
          viralTier: toViralTier(estScore),
          hookScore: estScore - 2,
          pacingScore: Math.min(95, Math.round(62 + wps * 8)),
          shareabilityScore: estScore - 4,
          bestPlatform: fe - fs <= 35 ? "TikTok / Reels" : "YouTube Shorts",
          viralTip: "Add a bold opening hook and smooth transition before exporting.",
          createdAt: batchCreatedAt,
        });
      }
    }

    return clips
      .sort((a, b) => b.viralScore - a.viralScore || a.rank - b.rank)
      .map((c, i) => ({ ...c, rank: i + 1 }));
  }

  // Identify 3 to 6+ high-retention trimmed viral clips from transcript OR keyframes using Gemini structured output
  app.post("/api/analyze-clips", async (req, res) => {
    try {
      const {
        words = [],
        duration,
        maxClips = 5,
        minLen = 15,
        maxLen = 55,
        frames = [],
      } = req.body as {
        words?: WordToken[];
        duration?: number;
        maxClips?: number;
        minLen?: number;
        maxLen?: number;
        frames?: Array<{ index: number; time: number; imageBase64: string }>;
      };

      const safeWords = Array.isArray(words) ? words : [];
      const safeFrames = Array.isArray(frames) ? frames.slice(0, 8) : [];
      if (safeWords.length === 0 && safeFrames.length === 0 && (!duration || duration <= 0)) {
        res.status(400).json({ error: "Video duration, transcript words, or frames are required to find clips." });
        return;
      }

      const totalDur =
        typeof duration === "number" && duration > 0
          ? duration
          : safeWords.length > 0
          ? safeWords[safeWords.length - 1].end
          : 30;
      const requested = Math.max(3, Math.min(16, Number(maxClips) || 5));
      const minSec = Math.max(5, Math.min(Number(minLen) || 15, Math.floor(totalDur * 0.6)));
      const maxSec = Math.max(minSec + 4, Math.min(Number(maxLen) || 55, Math.floor(totalDur * 0.75) || 55));
      const lines = safeWords.length > 0 ? buildAnalysisTranscriptLines(safeWords) : [];

      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
      if (safeFrames.length > 0 && lines.length === 0) {
        safeFrames.forEach((f, idx) => {
          parts.push({ text: `Keyframe #${idx + 1} at ${Number(f.time || 0).toFixed(1)}s:` });
          parts.push({ inlineData: { mimeType: "image/jpeg", data: f.imageBase64 } });
        });
      }

      parts.push({
        text: `Analyze this ${totalDur.toFixed(1)}s video and pick 3 to ${requested} distinct, non-overlapping viral short-form clips.
IMPORTANT RULES:
1. Every clip MUST have exact startTime and endTime in seconds where 0 <= startTime < endTime <= ${totalDur.toFixed(1)}.
2. Every clip MUST be strictly shorter than the full video (${minSec}s to ${maxSec}s per clip when total duration allows—NEVER output startTime=0 and endTime=${totalDur.toFixed(1)}).
3. Spread clips across the full timeline (beginning, middle, climax) rather than clustering.
4. For each clip provide: hookTitle, summary, socialCaption, startTime, endTime, viralScore (1-100), hookScore (1-100), pacingScore (1-100), shareabilityScore (1-100), bestPlatform, viralTip, retentionRank, and captions (array of 2-6 timed caption lines { text, start, end } inside [startTime, endTime]).

${lines.length > 0 ? `Transcript:\n${lines.join("\n")}` : `Visual timeline span: 0s to ${totalDur.toFixed(1)}s (${safeFrames.length} sampled frames above). Write engaging visual/storytelling captions synchronized to each picked clip window.`}`,
      });

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction:
            "You are a senior viral short-form video strategist and editor. Return 3 to 6 distinct, tightly trimmed non-overlapping viral clips strictly shorter than the source video.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                hookTitle: { type: Type.STRING },
                summary: { type: Type.STRING },
                socialCaption: { type: Type.STRING },
                startTime: { type: Type.NUMBER },
                endTime: { type: Type.NUMBER },
                retentionRank: { type: Type.INTEGER },
                viralScore: { type: Type.INTEGER },
                hookScore: { type: Type.INTEGER },
                pacingScore: { type: Type.INTEGER },
                shareabilityScore: { type: Type.INTEGER },
                bestPlatform: { type: Type.STRING },
                viralTip: { type: Type.STRING },
                captions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text: { type: Type.STRING },
                      start: { type: Type.NUMBER },
                      end: { type: Type.NUMBER },
                    },
                    required: ["text", "start", "end"],
                  },
                },
              },
              required: [
                "hookTitle",
                "summary",
                "socialCaption",
                "startTime",
                "endTime",
                "retentionRank",
                "viralScore",
                "hookScore",
                "pacingScore",
                "shareabilityScore",
                "bestPlatform",
                "viralTip",
                "captions",
              ],
            },
          },
        },
      });

      const raw = parseAiJson<Array<{
        hookTitle?: string;
        title?: string;
        summary: string;
        socialCaption: string;
        startTime?: number;
        endTime?: number;
        start?: number;
        end?: number;
        retentionRank: number;
        viralScore?: number;
        hookScore?: number;
        pacingScore?: number;
        shareabilityScore?: number;
        bestPlatform?: string;
        viralTip?: string;
        captions?: Array<{ text: string; start: number; end: number }>;
      }>>(response.text, []);
      const clips = buildNormalizedClips(raw, safeWords, totalDur, requested, minSec, maxSec);
      res.json({ clips });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Dedicated AI Viral Moment Predictor scanning transcript or keyframes across the entire timeline
  app.post("/api/predict-viral", async (req, res) => {
    try {
      const { words = [], duration, minClips = 5, frames = [] } = req.body as {
        words?: WordToken[];
        duration?: number;
        minClips?: number;
        frames?: Array<{ index: number; time: number; imageBase64: string }>;
      };
      const safeWords = Array.isArray(words) ? words : [];
      const safeFrames = Array.isArray(frames) ? frames.slice(0, 8) : [];
      if (safeWords.length === 0 && safeFrames.length === 0 && (!duration || duration <= 0)) {
        res.status(400).json({ error: "Video duration, transcript words, or frames are required for viral prediction." });
        return;
      }

      const totalDur =
        typeof duration === "number" && duration > 0
          ? duration
          : safeWords.length > 0
          ? safeWords[safeWords.length - 1].end
          : 30;
      const targetCount = Math.max(3, Math.min(12, Number(minClips) || 5));
      const lines = safeWords.length > 0 ? buildAnalysisTranscriptLines(safeWords) : [];

      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
      if (safeFrames.length > 0 && lines.length === 0) {
        safeFrames.forEach((f, idx) => {
          parts.push({ text: `Keyframe #${idx + 1} at ${Number(f.time || 0).toFixed(1)}s:` });
          parts.push({ inlineData: { mimeType: "image/jpeg", data: f.imageBase64 } });
        });
      }

      parts.push({
        text: `Predict which parts of this ${totalDur.toFixed(
          1
        )}s video are most likely to go viral on TikTok, Reels, and YouTube Shorts.
Return an overallInsight (2 crisp sentences explaining the video's strongest viral angles) and 3 to ${targetCount} non-overlapping trimmed viral clips (15s–55s each whenever video length allows, NEVER the full video) spread across the entire timeline.
Score each clip honestly from 1-100 across viralScore, hookScore, pacingScore, and shareabilityScore, and include hookTitle, startTime, endTime, bestPlatform, viralTip, and timed captions.

${lines.length > 0 ? `Transcript:\n${lines.join("\n")}` : `Visual keyframes provided above covering 0s–${totalDur.toFixed(1)}s.`}`,
      });

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction:
            "You are an algorithmic short-form growth analyst. Predict tightly trimmed viral moments (strictly shorter than the full video) based on opening curiosity gaps, emotional stakes, visual action, payoffs, and pacing.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallInsight: { type: Type.STRING },
              clips: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    hookTitle: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    socialCaption: { type: Type.STRING },
                    startTime: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                    retentionRank: { type: Type.INTEGER },
                    viralScore: { type: Type.INTEGER },
                    hookScore: { type: Type.INTEGER },
                    pacingScore: { type: Type.INTEGER },
                    shareabilityScore: { type: Type.INTEGER },
                    bestPlatform: { type: Type.STRING },
                    viralTip: { type: Type.STRING },
                    captions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          text: { type: Type.STRING },
                          start: { type: Type.NUMBER },
                          end: { type: Type.NUMBER },
                        },
                        required: ["text", "start", "end"],
                      },
                    },
                  },
                  required: [
                    "hookTitle",
                    "summary",
                    "socialCaption",
                    "startTime",
                    "endTime",
                    "retentionRank",
                    "viralScore",
                    "hookScore",
                    "pacingScore",
                    "shareabilityScore",
                    "bestPlatform",
                    "viralTip",
                    "captions",
                  ],
                },
              },
            },
            required: ["overallInsight", "clips"],
          },
        },
      });

      const parsed = parseAiJson<{
        overallInsight?: string;
        clips?: Array<{
          hookTitle?: string;
          title?: string;
          summary: string;
          socialCaption: string;
          startTime?: number;
          endTime?: number;
          start?: number;
          end?: number;
          retentionRank: number;
          viralScore: number;
          hookScore: number;
          pacingScore: number;
          shareabilityScore: number;
          bestPlatform: string;
          viralTip: string;
          captions?: Array<{ text: string; start: number; end: number }>;
        }>;
      }>(response.text, {});

      const clips = buildNormalizedClips(
        parsed.clips ?? [],
        safeWords,
        totalDur,
        targetCount,
        15,
        55
      );

      res.json({
        overallInsight:
          parsed.overallInsight ||
          "Strongest viral potential centers around clear opening hooks and high-energy pacing.",
        clips,
      });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Translate caption phrases while preserving exact timestamps
  app.post("/api/translate-captions", async (req, res) => {
    try {
      const { words, targetLanguage } = req.body as {
        words?: WordToken[];
        targetLanguage?: string;
      };
      if (!Array.isArray(words) || words.length === 0 || !targetLanguage) {
        res.status(400).json({ error: "Transcript words and target language are required." });
        return;
      }

      // Group words into timed phrases (up to 6 words each) so translation stays natural
      const activeWords = words.filter((w) => !w.deleted);
      const phraseGroups: Array<{ start: number; end: number; text: string }> = [];
      for (let i = 0; i < activeWords.length; i += 6) {
        const chunk = activeWords.slice(i, i + 6);
        phraseGroups.push({
          start: chunk[0].start,
          end: chunk[chunk.length - 1].end,
          text: chunk.map((w) => w.text).join(" "),
        });
      }

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: `Translate each timed phrase into natural, concise ${targetLanguage} suitable for short-form video captions. Keep array length identical (${phraseGroups.length} items).

Phrases:
${phraseGroups.map((p, i) => `${i}: ${p.text}`).join("\n")}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      });

      const translatedPhrases = parseAiJson<string[]>(response.text, []);
      const outWords: WordToken[] = [];
      let wId = 0;

      for (let i = 0; i < phraseGroups.length; i++) {
        const grp = phraseGroups[i];
        const translated = (translatedPhrases[i] ?? grp.text).trim();
        const tokens = translated.split(/\s+/).filter(Boolean);
        if (tokens.length === 0) continue;
        const step = (grp.end - grp.start) / tokens.length;
        for (let k = 0; k < tokens.length; k++) {
          outWords.push({
            id: `tr_${wId++}`,
            text: tokens[k],
            start: Number((grp.start + k * step).toFixed(3)),
            end: Number((grp.start + (k + 1) * step).toFixed(3)),
            deleted: false,
          });
        }
      }

      res.json({
        words: outWords,
        transcript: outWords.map((w) => w.text).join(" "),
      });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Generate timestamped YouTube chapters & summary
  app.post("/api/chapters", async (req, res) => {
    try {
      const { words, duration } = req.body as { words?: WordToken[]; duration?: number };
      if (!Array.isArray(words) || words.length === 0) {
        res.status(400).json({ error: "Transcript words are required for chapters." });
        return;
      }

      const lines: string[] = [];
      for (let i = 0; i < words.length; i += 10) {
        const chunk = words.slice(i, i + 10);
        lines.push(`[${chunk[0].start.toFixed(1)}s] ${chunk.map((w) => w.text).join(" ")}`);
      }

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: `Generate 3 to 6 concise YouTube chapters (starting at 0s) and a 2-sentence episode summary for this ${Math.round(
          duration || 30
        )}s video transcript.

${lines.join("\n")}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    time: { type: Type.NUMBER },
                    title: { type: Type.STRING },
                  },
                  required: ["time", "title"],
                },
              },
            },
            required: ["summary", "chapters"],
          },
        },
      });

      const data = parseAiJson<{
        summary?: string;
        chapters?: Array<{ time: number; title: string }>;
      }>(response.text, {});
      res.json(data);
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Generate alternative viral hooks & platform copy using gemini-4-hydrogen
  app.post("/api/repurpose", async (req, res) => {
    try {
      const { title, transcriptText } = req.body as {
        title?: string;
        transcriptText?: string;
      };
      if (!transcriptText?.trim()) {
        res.status(400).json({ error: "Clip transcript text is required." });
        return;
      }

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: `Clip title: ${title ?? "Untitled"}
Spoken transcript:
${transcriptText}

Generate 3 scroll-stopping opening hooks (under 12 words each) plus a YouTube Shorts title and a LinkedIn/X post summary.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hooks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              shortsTitle: { type: Type.STRING },
              socialPost: { type: Type.STRING },
            },
            required: ["hooks", "shortsTitle", "socialPost"],
          },
        },
      });

      const data = parseAiJson(response.text, {});
      res.json(data);
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // Multimodal AI Thumbnail Frame Picker (free-tier gemini-4-hydrogen vision + HIGH thinking)
  app.post("/api/ai-thumbnails", async (req, res) => {
    try {
      const { title, transcriptText, frames } = req.body as {
        title?: string;
        transcriptText?: string;
        frames?: Array<{ index: number; time: number; imageBase64: string }>;
      };

      if (!Array.isArray(frames) || frames.length === 0) {
        res.status(400).json({ error: "Candidate video frames are required for AI thumbnail picking." });
        return;
      }

      const safeFrames = frames.slice(0, 8);
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];

      safeFrames.forEach((f, idx) => {
        parts.push({
          text: `Frame index ${idx} (timestamp ${Number(f.time || 0).toFixed(1)}s):`,
        });
        parts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: f.imageBase64,
          },
        });
      });

      parts.push({
        text: `Clip title: ${title || "Untitled Clip"}
Spoken context: ${transcriptText || "Visual clip"}

Inspect all ${safeFrames.length} video frames carefully. Select the TOP 3 sharpest, most expressive, visually clear frames that make high-CTR thumbnails (avoid blurry motion frames, mid-blink eyes, or dark/empty frames).
For each of the 3 picks, return:
- frameIndex (0..${safeFrames.length - 1})
- ctrScore (0-100)
- reason (1 concise sentence explaining why this frame wins visually)
- coverText (2-4 bold high-CTR words to overlay on the thumbnail)
- titleIdea (a clickable YouTube/Shorts title under 55 chars)`,
      });

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction:
            "You are a YouTube & TikTok thumbnail packaging director. Pick genuinely crisp, expressive frames with strong focal subjects.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                frameIndex: { type: Type.INTEGER },
                ctrScore: { type: Type.INTEGER },
                reason: { type: Type.STRING },
                coverText: { type: Type.STRING },
                titleIdea: { type: Type.STRING },
              },
              required: ["frameIndex", "ctrScore", "reason", "coverText", "titleIdea"],
            },
          },
        },
      });

      const raw = parseAiJson<Array<{
        frameIndex: number;
        ctrScore: number;
        reason: string;
        coverText: string;
        titleIdea: string;
      }>>(response.text, []);

      const picks = raw
        .slice(0, 3)
        .map((p) => {
          const idx = Math.max(0, Math.min(safeFrames.length - 1, Number(p.frameIndex) || 0));
          return {
            index: idx,
            time: safeFrames[idx].time,
            ctrScore: Math.max(40, Math.min(99, Math.round(Number(p.ctrScore) || 82))),
            reason: p.reason || "Strong subject clarity and balanced framing.",
            coverText: (p.coverText || "WATCH THIS").toUpperCase().slice(0, 32),
            titleIdea: p.titleIdea || title || "Must-Watch Moment",
          };
        });

      res.json({ picks });
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });

  // 1-Click AI Auto-Director using free-tier gemini-4-hydrogen HIGH thinking
  app.post("/api/ai-director", async (req, res) => {
    try {
      const { title, transcriptText, duration, isVertical } = req.body as {
        title?: string;
        transcriptText?: string;
        duration?: number;
        isVertical?: boolean;
      };

      const ai = getAiClient();
      const response = await generateWithRetryAndFallback(ai, {
        model: "gemini-4-hydrogen",
        contents: `Act as an AI video finishing director for this ${Math.round(duration || 20)}s ${
          isVertical ? "vertical 9:16 short" : "16:9 clip"
        }.
Title: ${title || "Untitled"}
Transcript: ${transcriptText || "(No spoken dialogue — visual/music clip)"}

Choose the single best cohesive editing preset:
- hookText: a punchy 2-6 word opening hook banner (e.g. "WAIT FOR THE TURNAROUND" or "THE 3-SECOND SHORTCUT")
- hookStyle: one of "violet" | "amber" | "crimson" | "dark"
- colorPreset: one of "studio" | "neon_purple" | "cinema" | "noir" | "none"
- captionStyle: one of "violet" | "amber" | "mint" | "boxed"
- voiceBoost: boolean (true when spoken speech benefits from broadcast polish)
- progressBarColor: hex color matching mood ("#8B5CF6", "#F59E0B", "#10B981", "#FFFFFF")
- coverText: 2-4 uppercase thumbnail words
- reasoning: 1 crisp sentence explaining your creative direction.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hookText: { type: Type.STRING },
              hookStyle: { type: Type.STRING },
              colorPreset: { type: Type.STRING },
              captionStyle: { type: Type.STRING },
              voiceBoost: { type: Type.BOOLEAN },
              progressBarColor: { type: Type.STRING },
              coverText: { type: Type.STRING },
              reasoning: { type: Type.STRING },
            },
            required: [
              "hookText",
              "hookStyle",
              "colorPreset",
              "captionStyle",
              "voiceBoost",
              "progressBarColor",
              "coverText",
              "reasoning",
            ],
          },
        },
      });

      const data = parseAiJson<{ progressBarColor?: string; [k: string]: unknown }>(
        response.text,
        {}
      );
      if (typeof data.progressBarColor === "string") {
        const cleanHex = "#" + data.progressBarColor.replace(/^#+/, "").slice(0, 6);
        data.progressBarColor = /^#[0-9a-fA-F]{6}$/.test(cleanHex) ? cleanHex : "#8B5CF6";
      }
      res.json(data);
    } catch (err) {
      const { status, message } = formatError(err);
      res.status(status).json({ error: message });
    }
  });



  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        watch:
          process.env.DISABLE_HMR === "true"
            ? null
            : {
                ignored: ["**/public/**", "**/*.exe"],
              },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`ClipForge AI studio running on http://0.0.0.0:${PORT}`);
  });
  server.timeout = 1800000;
  server.keepAliveTimeout = 1800000;
  server.headersTimeout = 1800000;
}

createServer();
