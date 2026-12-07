export interface ClientResolvedMedia {
  blob: Blob;
  filename: string;
  title: string;
  sourceResolver: string;
  videoId?: string;
}

const COBALT_INSTANCES = [
  "https://api.cobalt.tools/",
  "https://cobalt-api.kwiatekmiki.com/",
  "https://cobalt.canine.tools/",
  "https://cobalt.api.timelessnesses.me/",
];

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.leptons.xyz",
];

const INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://yewtu.be",
  "https://invidious.jing.rocks",
];

export function isLocalHostEnvironment(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export function extractYoutubeVideoIdClient(rawUrl: string): string | null {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  const match = s.match(
    /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
  );
  return match ? match[1] : null;
}

export function isYoutubeUrlClient(rawUrl: string): boolean {
  const s = String(rawUrl || "").trim().toLowerCase();
  return s.includes("youtube.com") || s.includes("youtu.be");
}

function sanitizeSlug(raw: string, fallback: string): string {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return clean || fallback;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function downloadStreamWithProgress(
  streamUrl: string,
  kind: "video" | "audio",
  onProgress?: (step: string, percent: number) => void
): Promise<Blob> {
  const res = await fetchWithTimeout(streamUrl, { mode: "cors" }, 90000);
  if (!res.ok) {
    throw new Error(`Stream returned HTTP ${res.status}`);
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) {
    throw new Error(`Unexpected stream content type: ${ct}`);
  }

  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > 480 * 1024 * 1024) {
    throw new Error("Video stream exceeds 480 MB browser upload limit.");
  }

  if (!res.body) {
    const blob = await res.blob();
    if (blob.size < 16 * 1024) {
      throw new Error("Downloaded stream was unexpectedly small.");
    }
    return blob;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      if (loaded > 480 * 1024 * 1024) {
        await reader.cancel().catch(() => {});
        throw new Error("Video stream exceeds 480 MB browser upload limit.");
      }
      if (contentLength > 0) {
        const dlPct = Math.min(100, Math.round((loaded / contentLength) * 100));
        const mappedPct = Math.max(12, Math.min(52, Math.round(12 + dlPct * 0.4)));
        onProgress?.(
          kind === "audio"
            ? `Downloading Phonk audio via browser... (${dlPct}%)`
            : `Fetching YouTube video... (${dlPct}%)`,
          mappedPct
        );
      } else {
        const mb = (loaded / (1024 * 1024)).toFixed(1);
        onProgress?.(
          kind === "audio"
            ? `Downloading Phonk audio via browser... (${mb} MB)`
            : `Fetching YouTube video... (${mb} MB)`,
          28
        );
      }
    }
  }

  const blobType =
    ct.startsWith("video/") || ct.startsWith("audio/")
      ? ct.split(";")[0]
      : kind === "audio"
      ? "audio/mp4"
      : "video/mp4";

  const blob = new Blob(chunks as BlobPart[], { type: blobType });
  if (blob.size < 16 * 1024) {
    throw new Error("Downloaded stream was incomplete.");
  }
  return blob;
}

type ResolvedCandidate = { url: string; title?: string; source: string };

function collectFulfilled(
  results: PromiseSettledResult<ResolvedCandidate | null>[]
): ResolvedCandidate[] {
  const out: ResolvedCandidate[] = [];
  for (const r of results) {
    if (r.status === "fulfilled" && r.value) {
      out.push(r.value);
    }
  }
  return out;
}

async function resolveViaCobalt(
  canonicalUrl: string,
  kind: "video" | "audio"
): Promise<ResolvedCandidate[]> {
  const results = await Promise.allSettled(
    COBALT_INSTANCES.map(async (endpoint): Promise<ResolvedCandidate | null> => {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            url: canonicalUrl,
            downloadMode: kind === "audio" ? "audio" : "auto",
            audioFormat: "mp3",
            videoQuality: "720",
            filenameStyle: "basic",
          }),
        },
        5500
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        status?: string;
        url?: string;
        filename?: string;
        picker?: Array<{ type?: string; url?: string }>;
      };
      if ((data.status === "tunnel" || data.status === "redirect") && data.url) {
        return {
          url: data.url,
          title: data.filename?.replace(/\.[^.]+$/, ""),
          source: endpoint,
        };
      }
      if (data.status === "picker" && Array.isArray(data.picker)) {
        const picked =
          data.picker.find((p) =>
            kind === "audio" ? p.type === "audio" : p.type === "video" || !p.type
          ) || data.picker[0];
        if (picked?.url) {
          return {
            url: picked.url,
            title: data.filename?.replace(/\.[^.]+$/, ""),
            source: endpoint,
          };
        }
      }
      return null;
    })
  );
  return collectFulfilled(results);
}

async function resolveViaPiped(
  videoId: string,
  kind: "video" | "audio"
): Promise<ResolvedCandidate[]> {
  const results = await Promise.allSettled(
    PIPED_INSTANCES.map(async (instance): Promise<ResolvedCandidate | null> => {
      const res = await fetchWithTimeout(
        `${instance}/streams/${videoId}`,
        { headers: { Accept: "application/json" } },
        5500
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        title?: string;
        audioStreams?: Array<{
          url?: string;
          mimeType?: string;
          bitrate?: number;
        }>;
        videoStreams?: Array<{
          url?: string;
          mimeType?: string;
          quality?: string;
          videoOnly?: boolean;
          height?: number;
        }>;
      };
      if (kind === "audio") {
        const audioList = (Array.isArray(data.audioStreams) ? data.audioStreams : [])
          .filter((s) => Boolean(s.url))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        const mp4Audio =
          audioList.find((s) => (s.mimeType || "").includes("mp4")) || audioList[0];
        if (mp4Audio?.url) {
          return { url: mp4Audio.url, title: data.title, source: instance };
        }
      } else {
        const muxed = (Array.isArray(data.videoStreams) ? data.videoStreams : [])
          .filter((s) => Boolean(s.url) && !s.videoOnly)
          .sort((a, b) => (b.height || 0) - (a.height || 0));
        const preferred =
          muxed.find((s) => (s.height || 0) <= 720 && (s.mimeType || "").includes("mp4")) ||
          muxed.find((s) => (s.mimeType || "").includes("mp4")) ||
          muxed[0];
        if (preferred?.url) {
          return { url: preferred.url, title: data.title, source: instance };
        }
      }
      return null;
    })
  );
  return collectFulfilled(results);
}

async function resolveViaInvidious(
  videoId: string,
  kind: "video" | "audio"
): Promise<ResolvedCandidate[]> {
  const results = await Promise.allSettled(
    INVIDIOUS_INSTANCES.map(async (instance): Promise<ResolvedCandidate | null> => {
      const res = await fetchWithTimeout(
        `${instance}/api/v1/videos/${videoId}?local=true`,
        { headers: { Accept: "application/json" } },
        5500
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        title?: string;
        formatStreams?: Array<{
          url?: string;
          type?: string;
          container?: string;
          qualityLabel?: string;
        }>;
        adaptiveFormats?: Array<{
          url?: string;
          type?: string;
          container?: string;
          bitrate?: string;
        }>;
      };
      if (kind === "audio") {
        const audioFormats = (Array.isArray(data.adaptiveFormats) ? data.adaptiveFormats : [])
          .filter((f) => Boolean(f.url) && (f.type || "").startsWith("audio/"))
          .sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
        const m4a =
          audioFormats.find((f) => (f.type || "").includes("mp4")) || audioFormats[0];
        if (m4a?.url) {
          const resolvedUrl = m4a.url.startsWith("/") ? `${instance}${m4a.url}` : m4a.url;
          return { url: resolvedUrl, title: data.title, source: instance };
        }
      } else {
        const muxed = (Array.isArray(data.formatStreams) ? data.formatStreams : []).filter(
          (f) => Boolean(f.url)
        );
        const preferred =
          muxed.find(
            (f) =>
              ((f.container || "").toLowerCase() === "mp4" ||
                (f.type || "").includes("video/mp4")) &&
              (f.qualityLabel || "").includes("720")
          ) ||
          muxed.find(
            (f) =>
              (f.container || "").toLowerCase() === "mp4" ||
              (f.type || "").includes("video/mp4")
          ) ||
          muxed[0];
        if (preferred?.url) {
          const resolvedUrl = preferred.url.startsWith("/")
            ? `${instance}${preferred.url}`
            : preferred.url;
          return { url: resolvedUrl, title: data.title, source: instance };
        }
      }
      return null;
    })
  );
  return collectFulfilled(results);
}

export async function searchYoutubeVideoIdFromBrowser(
  query: string
): Promise<{ videoId: string; title: string } | null> {
  const clean = String(query || "").trim();
  if (!clean) return null;

  for (const instance of PIPED_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${instance}/search?q=${encodeURIComponent(clean)}&filter=videos`,
        { headers: { Accept: "application/json" } },
        6000
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        items?: Array<{ url?: string; title?: string }>;
      };
      const first = (data.items || []).find((it) => Boolean(it.url));
      if (first?.url) {
        const idMatch = first.url.match(/[?&]v=([A-Za-z0-9_-]{11})/);
        if (idMatch?.[1]) {
          return { videoId: idMatch[1], title: first.title || clean };
        }
      }
    } catch {
      // try next instance
    }
  }

  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${instance}/api/v1/search?q=${encodeURIComponent(clean)}&type=video`,
        { headers: { Accept: "application/json" } },
        6000
      );
      if (!res.ok) continue;
      const data = (await res.json()) as Array<{ videoId?: string; title?: string }>;
      const first = Array.isArray(data) ? data.find((it) => Boolean(it.videoId)) : undefined;
      if (first?.videoId) {
        return { videoId: first.videoId, title: first.title || clean };
      }
    } catch {
      // try next instance
    }
  }

  return null;
}

export async function resolveYoutubeStreamFromBrowser(
  urlOrQuery: string,
  kind: "video" | "audio" = "video",
  onProgress?: (step: string, percent: number) => void
): Promise<ClientResolvedMedia> {
  let targetUrl = String(urlOrQuery || "").trim();
  let videoId = extractYoutubeVideoIdClient(targetUrl);
  let fallbackTitle = "";

  if (!videoId && kind === "audio" && !/^https?:\/\//i.test(targetUrl)) {
    onProgress?.("Searching Phonk track via browser...", 8);
    const hit = await searchYoutubeVideoIdFromBrowser(
      targetUrl.toLowerCase().includes("phonk") ? targetUrl : `${targetUrl} brazilian phonk`
    );
    if (hit) {
      videoId = hit.videoId;
      fallbackTitle = hit.title;
      targetUrl = `https://www.youtube.com/watch?v=${videoId}`;
    }
  }

  if (!videoId) {
    throw new Error("Could not identify a valid YouTube video for browser resolution.");
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // Fetch oEmbed title quickly in parallel (never fails the pipeline)
  const oembedPromise = fetchWithTimeout(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
    {},
    3500
  )
    .then((r) => (r.ok ? (r.json() as Promise<{ title?: string }>) : null))
    .catch(() => null);

  onProgress?.(
    kind === "audio"
      ? "Resolving Phonk audio stream via browser..."
      : "Fetching YouTube video...",
    10
  );

  // Query Cobalt, Piped, and Invidious in parallel from the user's own browser IP
  const [cobaltHits, pipedHits, invidiousHits, oembedData] = await Promise.all([
    resolveViaCobalt(canonicalUrl, kind),
    resolveViaPiped(videoId, kind),
    resolveViaInvidious(videoId, kind),
    oembedPromise,
  ]);

  const candidates = [...cobaltHits, ...pipedHits, ...invidiousHits];
  if (candidates.length === 0) {
    throw new Error("BROWSER_RESOLVER_UNAVAILABLE");
  }

  for (const candidate of candidates) {
    try {
      const blob = await downloadStreamWithProgress(candidate.url, kind, onProgress);
      const rawTitle =
        oembedData?.title || candidate.title || fallbackTitle || `YouTube-${videoId}`;
      const ext =
        kind === "audio"
          ? blob.type.includes("mpeg") || blob.type.includes("mp3")
            ? "mp3"
            : blob.type.includes("ogg")
            ? "ogg"
            : "m4a"
          : blob.type.includes("webm")
          ? "webm"
          : "mp4";
      const filename = `${sanitizeSlug(rawTitle, videoId)}.${ext}`;
      return {
        blob,
        filename,
        title: rawTitle,
        sourceResolver: candidate.source,
        videoId,
      };
    } catch {
      // Try next candidate URL
    }
  }

  throw new Error("BROWSER_RESOLVER_UNAVAILABLE");
}
