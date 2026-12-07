import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2, Film, Upload, X } from "lucide-react";
import type {
  ClipItem,
  ExportRecord,
  MusicTrackItem,
  MusicVibeMode,
  PhonkMixConfig,
  RemovedClipRecord,
  TimelineSegment,
  VideoProject,
  WorkspaceTab,
} from "./types";
import { api, apiUrl } from "./lib/api";
import { isYoutubeUrlClient } from "./lib/clientYoutubeResolver";
import {
  extractAudioAndWaveform,
  extractCandidateFrames,
  formatBytes,
  probeVideoMeta,
} from "./lib/mediaEngine";
import {
  deleteProject,
  formatRemovedDateTime,
  getProjectVideoBlob,
  listProjects,
  listRemovedClips,
  saveProject,
  saveRemovedClips,
} from "./lib/storage";
import { STUDIO_THEME } from "./themes";
import TopBar from "./components/TopBar";
import Sidebar from "./components/Sidebar";
import ImportStage from "./components/ImportStage";
import ClipsView from "./components/ClipsView";
import ReelBuilder from "./components/ReelBuilder";
import ExportStudio from "./components/ExportStudio";
import LibraryView from "./components/LibraryView";
import RemovedClipsView from "./components/RemovedClipsView";

interface ToastItem {
  id: number;
  msg: string;
  kind: "ok" | "error";
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [projects, setProjects] = useState<VideoProject[]>([]);
  const projectsRef = useRef<VideoProject[]>([]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [musicTracks, setMusicTracks] = useState<MusicTrackItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeBlob, setActiveBlob] = useState<Blob | null>(null);
  const [activeUrl, setActiveUrl] = useState<string>("");
  const activeBlobUrlRef = useRef<string>("");

  const assignActiveUrl = useCallback((nextUrl: string) => {
    const prevBlobUrl = activeBlobUrlRef.current;
    if (prevBlobUrl && prevBlobUrl !== nextUrl && prevBlobUrl.startsWith("blob:")) {
      URL.revokeObjectURL(prevBlobUrl);
    }
    activeBlobUrlRef.current = nextUrl.startsWith("blob:") ? nextUrl : "";
    setActiveUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      if (activeBlobUrlRef.current && activeBlobUrlRef.current.startsWith("blob:")) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
      }
    };
  }, []);

  const [tab, setTab] = useState<WorkspaceTab>("clips");
  const [selectedClip, setSelectedClip] = useState<ClipItem | null>(null);
  const [reelClips, setReelClips] = useState<TimelineSegment[]>([]);
  const [mediaIds, setMediaIds] = useState<Record<string, string>>({});

  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [progressText, setProgressText] = useState("");
  const [progressPercent, setProgressPercent] = useState(0);
  const [importError, setImportError] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPredictingViral, setIsPredictingViral] = useState(false);
  const [viralInsight, setViralInsight] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [phonkMixConfig, setPhonkMixConfig] = useState<PhonkMixConfig>({
    musicFilename: "",
    phonkVolume: 0.75,
    originalVolume: 0.35,
    muteOriginal: false,
    loopSyncFade: true,
    musicVibe: "normal",
    autoApplyOnGenerate: true,
  });
  const preferredMusicFilename = phonkMixConfig.autoApplyOnGenerate
    ? phonkMixConfig.musicFilename
    : "";
  const preferredMusicVolume = phonkMixConfig.phonkVolume;
  const preferredMusicVibe = phonkMixConfig.musicVibe;
  const [removedClips, setRemovedClips] = useState<RemovedClipRecord[]>(() =>
    listRemovedClips()
  );
  const [restoringStreamText, setRestoringStreamText] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const activeIdRef = useRef<string | null>(null);
  const restoringProjectsRef = useRef<Set<string>>(new Set());
  const autoRestoredAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const clipToSegment = useCallback(
    (c: ClipItem): TimelineSegment => ({
      id: c.id,
      title: c.title,
      start: c.start,
      end: c.end,
      speed: 1,
      volume: 1,
    }),
    []
  );

  const handleMediaCached = useCallback((projectId: string, mediaId: string) => {
    setMediaIds((prev) => ({ ...prev, [projectId]: mediaId }));
  }, []);

  const notify = useCallback((msg: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, msg, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshLibraryFromDisk = useCallback(async () => {
    try {
      const lib = await api.listLibrary();
      setExportsList(lib.exports);
    } catch {
      // Ignore transient disk library errors
    }
  }, []);

  const handleMusicTracksUpdated = useCallback((tracks?: MusicTrackItem[] | null) => {
    const safeTracks = Array.isArray(tracks) ? tracks : [];
    setMusicTracks(safeTracks);
    setPhonkMixConfig((prev) => {
      if (prev.musicFilename && safeTracks.some((t) => t.filename === prev.musicFilename)) {
        return prev;
      }
      return { ...prev, musicFilename: safeTracks[0]?.filename ?? "" };
    });
  }, []);

  const renderingProjectsRef = useRef<Set<string>>(new Set());

  const renderClipsForProject = useCallback(
    async (
      project: VideoProject,
      targetClips: ClipItem[],
      blobHint?: Blob | null
    ): Promise<VideoProject> => {
      const toRender = targetClips.filter((c) => !c.exportFileUrl);
      if (toRender.length === 0) return project;
      if (renderingProjectsRef.current.has(project.id)) return project;

      renderingProjectsRef.current.add(project.id);
      try {
        const blob = blobHint ?? (await getProjectVideoBlob(project.id));
        let mediaId = mediaIds[project.id] || project.serverMediaId || "";
        if (!mediaId && blob) {
          const cached = await api.cacheMedia(blob, project.name);
          mediaId = cached.mediaId;
        }
        if (!mediaId) return project;

        let res: { clips: ClipItem[]; exports: ExportRecord[] };
        try {
          res = await api.renderClips({
            mediaId,
            projectName: project.name,
            clips: toRender,
            format: "shorts",
            musicFilename: preferredMusicFilename || undefined,
            musicVolume: preferredMusicVolume,
            originalVolume: phonkMixConfig.originalVolume,
            muteOriginal: phonkMixConfig.muteOriginal,
            loopSyncFade: phonkMixConfig.loopSyncFade,
            musicVibe: preferredMusicVibe,
          });
        } catch (err) {
          if (blob) {
            const reCached = await api.cacheMedia(blob, project.name);
            mediaId = reCached.mediaId;
            res = await api.renderClips({
              mediaId,
              projectName: project.name,
              clips: toRender,
              format: "shorts",
              musicFilename: preferredMusicFilename || undefined,
              musicVolume: preferredMusicVolume,
              originalVolume: phonkMixConfig.originalVolume,
              muteOriginal: phonkMixConfig.muteOriginal,
              loopSyncFade: phonkMixConfig.loopSyncFade,
              musicVibe: preferredMusicVibe,
            });
          } else {
            throw err;
          }
        }

        const renderedMap = new Map(res.clips.map((c) => [c.id, c]));
        let updatedProject: VideoProject = {
          ...project,
          serverMediaId: mediaId,
          clips: project.clips.map((c) => {
            const matched = renderedMap.get(c.id);
            return matched ? { ...c, ...matched } : c;
          }),
        };

        setMediaIds((prev) => ({ ...prev, [project.id]: mediaId }));
        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== project.id) return p;
            updatedProject = {
              ...p,
              serverMediaId: mediaId,
              clips: p.clips.map((c) => {
                const matched = renderedMap.get(c.id);
                return matched ? { ...c, ...matched } : c;
              }),
            };
            return updatedProject;
          })
        );
        await saveProject(updatedProject);
        setSelectedClip((prev) => {
          if (!prev) return updatedProject.clips[0] ?? null;
          return updatedProject.clips.find((c) => c.id === prev.id) ?? prev;
        });
        await refreshLibraryFromDisk();
        return updatedProject;
      } catch {
        return project;
      } finally {
        renderingProjectsRef.current.delete(project.id);
      }
    },
    [
      mediaIds,
      phonkMixConfig.loopSyncFade,
      phonkMixConfig.muteOriginal,
      phonkMixConfig.originalVolume,
      preferredMusicFilename,
      preferredMusicVibe,
      preferredMusicVolume,
      refreshLibraryFromDisk,
    ]
  );

  const handleRestoreProjectStream = useCallback(
    async (targetProject: VideoProject, manualTrigger = false) => {
      if (!targetProject?.sourceUrl) {
        if (manualTrigger) {
          notify("No source URL saved for this project. Use Reload Video File instead.", "error");
        }
        return;
      }
      if (restoringProjectsRef.current.has(targetProject.id)) return;
      restoringProjectsRef.current.add(targetProject.id);
      setRestoringStreamText("Checking server video stream...");
      try {
        const resolved = await api.resolveSourceMedia({
          mediaId: targetProject.serverMediaId,
          sourceUrl: targetProject.sourceUrl,
        });
        let nextMediaId = resolved.mediaId || targetProject.serverMediaId || "";
        let nextDownloadedUrl = resolved.downloadedFileUrl || targetProject.downloadedFileUrl;
        let nextStreamUrl = resolved.streamUrl || "";
        let nextDuration = targetProject.duration;
        let nextWidth = targetProject.width;
        let nextHeight = targetProject.height;

        if (!resolved.available) {
          if (!resolved.canRestoreYoutube) {
            throw new Error("Original stream expired and this link cannot be auto-restored.");
          }
          setRestoringStreamText("Restoring YouTube video stream...");
          const restored = await api.restoreYoutubeMedia(
            { url: targetProject.sourceUrl, mediaId: targetProject.serverMediaId },
            (prog) => setRestoringStreamText(prog)
          );
          nextMediaId = restored.mediaId;
          nextDownloadedUrl = restored.downloadedFileUrl || nextDownloadedUrl;
          nextStreamUrl = restored.streamUrl;
          if (restored.duration > 0) nextDuration = restored.duration;
          if (restored.width > 0) nextWidth = restored.width;
          if (restored.height > 0) nextHeight = restored.height;
        }

        const updatedProject: VideoProject = {
          ...targetProject,
          serverMediaId: nextMediaId || targetProject.serverMediaId,
          downloadedFileUrl: nextDownloadedUrl,
          duration: nextDuration,
          width: nextWidth,
          height: nextHeight,
        };
        await saveProject(updatedProject);
        if (nextMediaId) {
          setMediaIds((prev) => ({ ...prev, [targetProject.id]: nextMediaId }));
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === updatedProject.id ? { ...p, ...updatedProject } : p))
        );
        const resolvedActiveUrl = nextStreamUrl
          ? apiUrl(nextStreamUrl)
          : nextDownloadedUrl
          ? apiUrl(nextDownloadedUrl)
          : "";
        if (resolvedActiveUrl && activeIdRef.current === targetProject.id) {
          assignActiveUrl(resolvedActiveUrl);
        }
        if (manualTrigger) {
          notify("Video preview stream restored", "ok");
        }
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : "Could not restore video preview stream.";
        if (manualTrigger) {
          notify(rawMsg, "error");
        }
      } finally {
        restoringProjectsRef.current.delete(targetProject.id);
        setRestoringStreamText("");
      }
    },
    [assignActiveUrl, notify]
  );

  const handleRelinkProjectFile = useCallback(
    async (targetProject: VideoProject, file: File) => {
      setRestoringStreamText(`Loading ${file.name}...`);
      try {
        let meta = {
          duration: targetProject.duration,
          width: targetProject.width,
          height: targetProject.height,
        };
        try {
          const probed = await probeVideoMeta(file);
          if (probed.duration > 0) meta = probed;
        } catch {
          // keep existing dimensions
        }
        let nextMediaId = targetProject.serverMediaId || "";
        try {
          setRestoringStreamText("Syncing video file to studio engine...");
          const cached = await api.cacheMedia(file, file.name);
          nextMediaId = cached.mediaId;
        } catch {
          // local Blob URL still works for preview and browser render
        }
        const updatedProject: VideoProject = {
          ...targetProject,
          sizeBytes: file.size,
          mimeType: file.type || targetProject.mimeType,
          duration: meta.duration > 0 ? meta.duration : targetProject.duration,
          width: meta.width || targetProject.width,
          height: meta.height || targetProject.height,
          serverMediaId: nextMediaId || targetProject.serverMediaId,
        };
        await saveProject(updatedProject, file);
        if (nextMediaId) {
          setMediaIds((prev) => ({ ...prev, [targetProject.id]: nextMediaId }));
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === updatedProject.id ? { ...p, ...updatedProject } : p))
        );
        if (activeIdRef.current === targetProject.id) {
          setActiveBlob(file);
          assignActiveUrl(URL.createObjectURL(file));
        }
        notify(`Reloaded "${file.name}" into project`, "ok");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Could not load video file.", "error");
      } finally {
        setRestoringStreamText("");
      }
    },
    [assignActiveUrl, notify]
  );

  const loadProjectMedia = useCallback(
    async (project: VideoProject, fallbackBlob?: Blob | null) => {
      const clips = Array.isArray(project?.clips) ? project.clips : [];
      const storedBlob = await getProjectVideoBlob(project.id);
      const blob = storedBlob ?? fallbackBlob ?? null;
      const serverStreamUrl = project.serverMediaId
        ? apiUrl(`/api/media/stream/${project.serverMediaId}`)
        : "";
      const downloadedFallbackUrl = project.downloadedFileUrl
        ? apiUrl(project.downloadedFileUrl)
        : "";
      const clipFallback = clips.find((c) => Boolean(c.exportFileUrl))?.exportFileUrl;
      const clipFallbackUrl = clipFallback ? apiUrl(clipFallback) : "";
      activeIdRef.current = project.id;
      setActiveId(project.id);
      setActiveBlob(blob);
      setSelectedClip(clips[0] ?? null);
      setReelClips(clips.slice(0, 2).map(clipToSegment));
      setViralInsight("");
      assignActiveUrl(
        blob
          ? URL.createObjectURL(blob)
          : serverStreamUrl || downloadedFallbackUrl || clipFallbackUrl
      );

      if (!blob && (project.serverMediaId || project.sourceUrl)) {
        void (async () => {
          try {
            const resolved = await api.resolveSourceMedia({
              mediaId: project.serverMediaId,
              sourceUrl: project.sourceUrl,
            });
            if (activeIdRef.current !== project.id) return;
            if (resolved.available) {
              const nextMediaId = resolved.mediaId || project.serverMediaId || "";
              const nextUrl = resolved.streamUrl
                ? apiUrl(resolved.streamUrl)
                : resolved.downloadedFileUrl
                ? apiUrl(resolved.downloadedFileUrl)
                : "";
              if (
                nextMediaId !== (project.serverMediaId || "") ||
                (resolved.downloadedFileUrl && resolved.downloadedFileUrl !== project.downloadedFileUrl)
              ) {
                const patched: VideoProject = {
                  ...project,
                  serverMediaId: nextMediaId || project.serverMediaId,
                  downloadedFileUrl: resolved.downloadedFileUrl || project.downloadedFileUrl,
                };
                await saveProject(patched);
                if (nextMediaId) {
                  setMediaIds((prev) => ({ ...prev, [project.id]: nextMediaId }));
                }
                setProjects((prev) =>
                  prev.map((p) => (p.id === patched.id ? { ...p, ...patched } : p))
                );
              }
              if (nextUrl) assignActiveUrl(nextUrl);
            } else if (
              resolved.canRestoreYoutube &&
              !autoRestoredAttemptedRef.current.has(project.id)
            ) {
              autoRestoredAttemptedRef.current.add(project.id);
              await handleRestoreProjectStream(project, false);
            }
          } catch {
            // ignore transient check failure
          }
        })();
      }

      if (clips.some((c) => !c.exportFileUrl) && (blob || project.serverMediaId)) {
        void renderClipsForProject(project, clips, blob);
      }
    },
    [assignActiveUrl, clipToSegment, handleRestoreProjectStream, renderClipsForProject]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [savedProjectsRaw, libraryRes, musicRes] = await Promise.all([
          listProjects().catch(() => [] as VideoProject[]),
          api.listLibrary().catch(() => ({ exports: [] as ExportRecord[], storageMode: "disk" })),
          api.listMusic().catch(() => ({ tracks: [] as MusicTrackItem[] })),
        ]);
        if (!mounted) return;
        const savedProjects = Array.isArray(savedProjectsRaw) ? savedProjectsRaw : [];
        const savedExports = Array.isArray(libraryRes?.exports) ? libraryRes.exports : [];
        const tracksList = Array.isArray(musicRes?.tracks) ? musicRes.tracks : [];
        setProjects(savedProjects);
        setExportsList(savedExports);
        setMusicTracks(tracksList);
        if (tracksList.length > 0 && tracksList[0]?.filename) {
          setPhonkMixConfig((prev) =>
            prev.musicFilename ? prev : { ...prev, musicFilename: tracksList[0].filename }
          );
        }

        const restoredMedia: Record<string, string> = {};
        for (const p of savedProjects) {
          if (p.serverMediaId) restoredMedia[p.id] = p.serverMediaId;
        }
        if (Object.keys(restoredMedia).length > 0) {
          setMediaIds((prev) => ({ ...restoredMedia, ...prev }));
        }
        if (savedProjects.length > 0) {
          await loadProjectMedia(savedProjects[0]);
        }
      } catch {
        // Ignore startup edge cases
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadProjectMedia]);

  const activeProject = projects.find((p) => p.id === activeId) ?? null;

  const processVideoBlob = useCallback(
    async (
      blob: Blob,
      name: string,
      stageTag: string,
      sourceUrl?: string,
      aspectRatio: "9:16" | "16:9" | "1:1" = "9:16",
      suggestion?: string
    ) => {
      setImportError("");
      setBusyStage(stageTag);
      setProgressPercent(4);
      const targetFormat =
        aspectRatio === "16:9" ? "1080p" : aspectRatio === "1:1" ? "square" : "shorts";
      const cleanSuggestion = suggestion?.trim() || undefined;
      try {
        setProgressText("Reading video dimensions…");
        let meta = { duration: 0, width: 1280, height: 720 };
        try {
          meta = await probeVideoMeta(blob);
        } catch {
          // Will populate from FFprobe on the server for non-browser codecs
        }

        setProgressText(`Uploading ${formatBytes(blob.size)} to studio engine… 0%`);
        setProgressPercent(8);
        const cached = await api.cacheMedia(blob, name, (pct) => {
          setProgressText(`Uploading ${formatBytes(blob.size)} to studio engine… ${pct}%`);
          setProgressPercent((prev) => Math.max(prev, Math.round(8 + pct * 0.27)));
        });
        const serverMediaId = cached.mediaId;

        let waveform: number[] = Array.from({ length: 120 }, () => 0.18);
        let speechWindows: VideoProject["speechWindows"] = [];
        try {
          setProgressText("Analyzing audio waveform…");
          setProgressPercent((prev) => Math.max(prev, 38));
          if (blob.size < 40 * 1024 * 1024 && meta.duration > 0) {
            const localAudio = await extractAudioAndWaveform(blob, meta.duration);
            waveform = localAudio.waveform;
            speechWindows = localAudio.speechWindows;
          } else {
            const extracted = await api.extractMediaAudio(serverMediaId);
            waveform = extracted.waveform;
            speechWindows = extracted.speechWindows;
            if (extracted.duration > 0) {
              meta = {
                duration: extracted.duration,
                width: extracted.width || meta.width,
                height: extracted.height || meta.height,
              };
            }
          }
        } catch {
          // Non-fatal waveform fallback
        }

        setProgressText("2/3 Detecting viral highlight moments...");
        setProgressPercent((prev) => Math.max(prev, 52));
        const jobId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        let clips: ClipItem[] = [];
        let autoClipError = "";
        try {
          const auto = await api.processFile(
            {
              mediaId: serverMediaId,
              projectName: name,
              aspectRatio,
              format: targetFormat,
              suggestion: cleanSuggestion,
              musicTrack: preferredMusicFilename || undefined,
              musicFilename: preferredMusicFilename || undefined,
              musicVolume: preferredMusicVolume,
              originalVolume: phonkMixConfig.originalVolume,
              muteOriginal: phonkMixConfig.muteOriginal,
              loopSyncFade: phonkMixConfig.loopSyncFade,
              musicVibe: preferredMusicVibe,
              durationHint:
                meta.duration > 0 && Number.isFinite(meta.duration)
                  ? meta.duration
                  : undefined,
              jobId,
            },
            (progress, percent) => {
              setProgressText(
                percent && !progress.includes("%") ? `${progress} (${percent}%)` : progress
              );
              if (typeof percent === "number") {
                setProgressPercent((prev) => Math.max(prev, Math.min(99, Math.round(percent))));
              }
            }
          );
          clips = auto.clips;
          if (auto.duration > 0) {
            meta = {
              duration: auto.duration,
              width: auto.width || meta.width,
              height: auto.height || meta.height,
            };
          }
          await refreshLibraryFromDisk();
        } catch (err) {
          autoClipError =
            err instanceof Error ? err.message : "Auto-clip FFmpeg pass failed.";
          if (meta.duration > 3) {
            try {
              const raw = await extractCandidateFrames(blob, 0, meta.duration, 6);
              const analyzed = await api.analyzeClips({
                words: [],
                duration: meta.duration,
                frames: raw.map(({ index, time, imageBase64 }) => ({
                  index,
                  time,
                  imageBase64,
                })),
                maxClips: 5,
                minLen: 12,
                maxLen: 30,
              });
              clips = analyzed.clips;
            } catch {
              // Deterministic trimmed segment fallback
            }
          }
        }

        if (meta.duration <= 0) {
          meta.duration = 30;
        }

        if (clips.length === 0) {
          const safeTotal = meta.duration;
          const desiredCount = safeTotal >= 45 ? 4 : safeTotal >= 18 ? 3 : safeTotal >= 8 ? 2 : 1;
          const maxSpan =
            desiredCount === 1 && safeTotal > 8
              ? Number((safeTotal * 0.65).toFixed(2))
              : Number(Math.min(26, Math.max(3, (safeTotal * 0.88) / desiredCount)).toFixed(2));
          const step = safeTotal / desiredCount;
          clips = Array.from({ length: desiredCount }, (_, idx) => {
            const s = Number(Math.min(Math.max(0, safeTotal - 2), idx * step).toFixed(2));
            const e = Number(Math.min(safeTotal, s + maxSpan).toFixed(2));
            return {
              id: `clip_${Date.now()}_${idx}`,
              title: desiredCount === 1 ? "Highlight Opening" : `Highlight Segment ${idx + 1}`,
              summary: "Trimmed highlight ready for framing, transitions, and captions.",
              socialCaption: "",
              start: s,
              end: Math.max(Math.min(safeTotal, s + 2), e),
              duration: Math.max(1, Number((Math.max(Math.min(safeTotal, s + 2), e) - s).toFixed(2))),
              rank: idx + 1,
              viralScore: 80 - idx * 3,
              viralTier: "High",
              source: "ai",
              createdAt: Date.now(),
            };
          });
        }

        if (clips.some((c) => !c.exportFileUrl)) {
          setProgressText("Cutting trimmed 9:16 MP4 segments with FFmpeg…");
          try {
            const rendered = await api.renderClips({
              mediaId: serverMediaId,
              projectName: name,
              clips,
              format: targetFormat,
              musicFilename: preferredMusicFilename || undefined,
              musicVolume: preferredMusicVolume,
              originalVolume: phonkMixConfig.originalVolume,
              muteOriginal: phonkMixConfig.muteOriginal,
              loopSyncFade: phonkMixConfig.loopSyncFade,
              musicVibe: preferredMusicVibe,
            });
            const renderedMap = new Map(rendered.clips.map((c) => [c.id, c]));
            clips = clips.map((c) => {
              const matched = renderedMap.get(c.id);
              return matched ? { ...c, ...matched } : c;
            });
            await refreshLibraryFromDisk();
          } catch (renderErr) {
            if (!autoClipError) {
              autoClipError =
                renderErr instanceof Error
                  ? renderErr.message
                  : "FFmpeg segment export failed.";
            }
          }
        }

        const project: VideoProject = {
          id: `proj_${Date.now()}`,
          name,
          sourceUrl,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          sizeBytes: blob.size,
          mimeType: blob.type || "video/mp4",
          createdAt: Date.now(),
          waveform,
          speechWindows,
          transcript: "",
          words: [],
          clips,
          serverMediaId,
        };

        await saveProject(project, blob);
        setMediaIds((prev) => ({ ...prev, [project.id]: serverMediaId }));
        setProjects((prev) => [project, ...prev]);
        await loadProjectMedia(project, blob);
        setShowImport(false);
        setTab("clips");
        const renderedCount = clips.filter((c) => Boolean(c.exportFileUrl)).length;
        if (renderedCount > 0) {
          notify(
            `Generated ${renderedCount} trimmed 9:16 MP4 clips from ${name}`,
            "ok"
          );
        } else if (autoClipError) {
          notify(
            `Created ${clips.length} trimmed clip ranges (server MP4 render: ${autoClipError})`,
            "error"
          );
        } else {
          notify(`Generated ${clips.length} trimmed 9:16 clips from ${name}`, "ok");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not process video.";
        setImportError(message);
        notify(message, "error");
      } finally {
        setBusyStage(null);
        setProgressText("");
        setProgressPercent(0);
      }
    },
    [
      loadProjectMedia,
      notify,
      phonkMixConfig.loopSyncFade,
      phonkMixConfig.muteOriginal,
      phonkMixConfig.originalVolume,
      preferredMusicFilename,
      preferredMusicVibe,
      preferredMusicVolume,
      refreshLibraryFromDisk,
    ]
  );

  const handleFileSelected = (
    file: File,
    aspectRatio: "9:16" | "16:9" | "1:1" = "9:16",
    suggestion?: string
  ) => {
    processVideoBlob(file, file.name, "upload", undefined, aspectRatio, suggestion);
  };

  const handleResetSession = useCallback(() => {
    setToasts([]);
    setImportError("");
    setBusyStage(null);
    setProgressText("");
    setProgressPercent(0);
    setViralInsight("");
    setIsAnalyzing(false);
    setIsPredictingViral(false);
    setActiveId(null);
    setActiveBlob(null);
    assignActiveUrl("");
    setSelectedClip(null);
    setReelClips([]);
    setShowImport(true);
    notify("Errors cleared and session reset", "ok");
  }, [assignActiveUrl, notify]);

  const handleUrlSubmitted = async (
    rawUrl: string,
    aspectRatio: "9:16" | "16:9" | "1:1" = "9:16",
    suggestion?: string
  ) => {
    const trimmedUrl = String(rawUrl || "").trim();
    const url = /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : `https://${trimmedUrl}`;
    setImportError("");
    setBusyStage("url");
    setProgressPercent(8);
    const jobId = `yt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const cleanSuggestion = suggestion?.trim() || undefined;
    const targetFormat =
      aspectRatio === "16:9" ? "1080p" : aspectRatio === "1:1" ? "square" : "shorts";

    const updateProgress = (progress: string, percent?: number) => {
      setProgressText(
        percent && !progress.includes("%") ? `${progress} (${percent}%)` : progress
      );
      if (typeof percent === "number") {
        setProgressPercent((prev) => Math.max(prev, Math.min(99, Math.round(percent))));
      }
    };

    try {
      const isYoutube = isYoutubeUrlClient(url);
      let result;

      if (isYoutube) {
        setProgressText("1/3 Downloading video with yt-dlp...");
        result = await api.processYoutube(
          {
            url,
            aspectRatio,
            suggestion: cleanSuggestion,
            musicTrack: preferredMusicFilename || undefined,
            musicVolume: preferredMusicVolume,
            originalVolume: phonkMixConfig.originalVolume,
            muteOriginal: phonkMixConfig.muteOriginal,
            loopSyncFade: phonkMixConfig.loopSyncFade,
            musicVibe: preferredMusicVibe,
            jobId,
          },
          updateProgress
        );
      } else {
        setProgressText("1/3 Importing remote video stream...");
        result = await api.importUrl(
          {
            url,
            aspectRatio,
            format: targetFormat,
            suggestion: cleanSuggestion,
            musicTrack: preferredMusicFilename || undefined,
            musicVolume: preferredMusicVolume,
            musicVibe: preferredMusicVibe,
            jobId,
          },
          updateProgress
        );
      }

      const totalExportBytes = result.exports.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
      const project: VideoProject = {
        id: `proj_${Date.now()}`,
        name: result.title,
        sourceUrl: url,
        duration: result.duration,
        width: result.width,
        height: result.height,
        sizeBytes: totalExportBytes,
        mimeType: "video/mp4",
        createdAt: Date.now(),
        waveform: Array.from({ length: 120 }, () => 0.16),
        speechWindows: [],
        transcript: "",
        words: [],
        clips: result.clips,
        serverMediaId: result.mediaId,
        downloadedFileUrl: result.downloadedFileUrl,
      };

      await saveProject(project);
      setMediaIds((prev) => ({ ...prev, [project.id]: result.mediaId }));
      setProjects((prev) => [project, ...prev]);
      await refreshLibraryFromDisk();
      await loadProjectMedia(project, null);
      setShowImport(false);
      setTab("clips");
      notify(
        `Cut ${result.clips.length} ${aspectRatio} MP4 clips from "${result.title}"`,
        "ok"
      );
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : "Could not process URL.";
      setImportError(rawMessage);
      notify(rawMessage, "error");
    } finally {
      setBusyStage(null);
      setProgressText("");
      setProgressPercent(0);
    }
  };

  const handleReanalyze = async (opts: {
    maxClips: number;
    minLen: number;
    maxLen: number;
  }) => {
    if (!activeProject || activeProject.duration <= 0) return;
    setIsAnalyzing(true);
    try {
      let frames: Array<{ index: number; time: number; imageBase64: string }> | undefined;
      const blob = activeBlob ?? (await getProjectVideoBlob(activeProject.id));
      if (blob) {
        try {
          const raw = await extractCandidateFrames(blob, 0, activeProject.duration, 6);
          frames = raw.map(({ index, time, imageBase64 }) => ({
            index,
            time,
            imageBase64,
          }));
        } catch {
          frames = undefined;
        }
      }
      const res = await api.analyzeClips({
        words: activeProject.words,
        duration: activeProject.duration,
        frames,
        ...opts,
      });
      const manualClips = activeProject.clips.filter((c) => c.source === "manual");
      const mergedClips = [...manualClips, ...res.clips];
      const baseUpdated: VideoProject = { ...activeProject, clips: mergedClips };
      await saveProject(baseUpdated);
      setProjects((prev) => prev.map((p) => (p.id === baseUpdated.id ? baseUpdated : p)));
      setSelectedClip(res.clips[0] ?? baseUpdated.clips[0] ?? null);
      const renderedProject = await renderClipsForProject(baseUpdated, res.clips, blob);
      const readyCount = renderedProject.clips.filter((c) => Boolean(c.exportFileUrl)).length;
      notify(
        readyCount > 0
          ? `Found and rendered ${res.clips.length} trimmed 9:16 clips`
          : `Found ${res.clips.length} AI highlight clips`,
        "ok"
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Clip scan failed", "error");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handlePredictViral = async () => {
    if (!activeProject || activeProject.duration <= 0) return;
    setIsPredictingViral(true);
    try {
      let frames: Array<{ index: number; time: number; imageBase64: string }> | undefined;
      const blob = activeBlob ?? (await getProjectVideoBlob(activeProject.id));
      if (blob) {
        try {
          const raw = await extractCandidateFrames(blob, 0, activeProject.duration, 6);
          frames = raw.map(({ index, time, imageBase64 }) => ({
            index,
            time,
            imageBase64,
          }));
        } catch {
          frames = undefined;
        }
      }
      const res = await api.predictViral({
        words: activeProject.words,
        duration: activeProject.duration,
        frames,
        minClips: 5,
      });
      const manualClips = activeProject.clips.filter((c) => c.source === "manual");
      const mergedClips = [...manualClips, ...res.clips];
      const baseUpdated: VideoProject = { ...activeProject, clips: mergedClips };
      await saveProject(baseUpdated);
      setProjects((prev) => prev.map((p) => (p.id === baseUpdated.id ? baseUpdated : p)));
      setSelectedClip(res.clips[0] ?? baseUpdated.clips[0] ?? null);
      setViralInsight(res.overallInsight);
      const renderedProject = await renderClipsForProject(baseUpdated, res.clips, blob);
      const readyCount = renderedProject.clips.filter((c) => Boolean(c.exportFileUrl)).length;
      notify(
        readyCount > 0
          ? `Found and cut ${res.clips.length} viral 9:16 highlights`
          : `Found ${res.clips.length} viral highlights`,
        "ok"
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Viral prediction failed", "error");
    } finally {
      setIsPredictingViral(false);
    }
  };

  const handleAddManualClip = async (opts: {
    start: number;
    end: number;
    title?: string;
  }) => {
    if (!activeProject) return;
    const safeStart = Math.max(0, Math.min(activeProject.duration - 0.5, opts.start));
    const safeEnd = Math.max(
      safeStart + 0.5,
      Math.min(activeProject.duration, opts.end)
    );
    const manualCount =
      activeProject.clips.filter((c) => c.source === "manual").length + 1;
    const custom: ClipItem = {
      id: `manual_${Date.now()}`,
      title: opts.title?.trim() || `Manual Clip #${manualCount}`,
      summary: "Manually trimmed segment ready for transitions, captions, and export.",
      socialCaption: "",
      start: Number(safeStart.toFixed(2)),
      end: Number(safeEnd.toFixed(2)),
      duration: Number((safeEnd - safeStart).toFixed(2)),
      rank: activeProject.clips.length + 1,
      source: "manual",
      createdAt: Date.now(),
    };
    const updated: VideoProject = {
      ...activeProject,
      clips: [custom, ...activeProject.clips],
    };
    await saveProject(updated);
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setSelectedClip(custom);
    notify(`Cutting "${custom.title}" (${custom.duration.toFixed(1)}s) to 9:16 MP4…`, "ok");
    const renderedProject = await renderClipsForProject(updated, [custom], activeBlob);
    const ready = renderedProject.clips.find((c) => c.id === custom.id && Boolean(c.exportFileUrl));
    if (ready) {
      notify(`"${custom.title}" trimmed MP4 is ready`, "ok");
    }
  };

  const handleDeleteClip = async (clipId: string) => {
    if (!activeProject) return;
    const removedClip = activeProject.clips.find((c) => c.id === clipId);
    const remaining = activeProject.clips.filter((c) => c.id !== clipId);
    const updated: VideoProject = { ...activeProject, clips: remaining };
    await saveProject(updated);
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setReelClips((prev) => prev.filter((c) => c.id !== clipId));
    if (selectedClip?.id === clipId) {
      setSelectedClip(remaining[0] ?? null);
    }
    if (removedClip) {
      const now = Date.now();
      const { date, time } = formatRemovedDateTime(now);
      const record: RemovedClipRecord = {
        id: `rem_${now}_${Math.random().toString(36).slice(2, 6)}`,
        origin: "queue",
        projectId: activeProject.id,
        projectName: activeProject.name,
        title: removedClip.title,
        start: removedClip.start,
        end: removedClip.end,
        duration: removedClip.duration,
        source: removedClip.source === "manual" ? "manual" : "ai",
        removedAt: now,
        removedDate: date,
        removedTime: time,
        viralScore: removedClip.viralScore,
        clip: removedClip,
      };
      setRemovedClips((prev) => {
        const next = [record, ...prev];
        saveRemovedClips(next);
        return next;
      });
    }
    notify("Moved clip to Removed Clips", "ok");
  };

  const handleUpdateClip = useCallback(
    async (updatedClip: ClipItem) => {
      const targetId = activeIdRef.current;
      if (!targetId) return;
      const currentProj = projectsRef.current.find((p) => p.id === targetId);
      if (!currentProj) return;
      const exists = currentProj.clips.some((c) => c.id === updatedClip.id);
      const nextClips = exists
        ? currentProj.clips.map((c) => (c.id === updatedClip.id ? updatedClip : c))
        : [updatedClip, ...currentProj.clips];
      const latestUpdated: VideoProject = { ...currentProj, clips: nextClips };
      projectsRef.current = projectsRef.current.map((p) =>
        p.id === targetId ? latestUpdated : p
      );
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== targetId) return p;
          const pExists = p.clips.some((c) => c.id === updatedClip.id);
          const pClips = pExists
            ? p.clips.map((c) => (c.id === updatedClip.id ? updatedClip : c))
            : [updatedClip, ...p.clips];
          return { ...p, clips: pClips };
        })
      );
      await saveProject(latestUpdated);
      setSelectedClip((prev) => (prev?.id === updatedClip.id ? updatedClip : prev));
    },
    []
  );

  const handleToggleReelClip = (clip: ClipItem) => {
    setReelClips((prev) => {
      if (prev.some((c) => c.id === clip.id)) {
        return prev.filter((c) => c.id !== clip.id);
      }
      notify(`Added "${clip.title}" to Timeline Editor`, "ok");
      return [...prev, clipToSegment(clip)];
    });
  };

  const handleExportSaved = useCallback(
    async (record: ExportRecord, blob?: Blob) => {
      let savedRecord = record;
      if (!record.fileUrl && blob) {
        try {
          savedRecord = await api.saveExportToLibrary(blob, record);
        } catch {
          // Keep metadata record if disk save fails
        }
      }
      setExportsList((prev) => [
        savedRecord,
        ...prev.filter((e) => e.id !== savedRecord.id && e.filename !== savedRecord.filename),
      ]);
    },
    []
  );

  const handleSelectProject = async (id: string) => {
    const found = projects.find((p) => p.id === id);
    if (!found) return;
    await loadProjectMedia(found);
    setShowImport(false);
    setTab("clips");
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    setMediaIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const remaining = projects.filter((p) => p.id !== id);
    setProjects(remaining);
    if (activeId === id) {
      if (remaining.length > 0) {
        await loadProjectMedia(remaining[0]);
      } else {
        setActiveId(null);
        setActiveBlob(null);
        assignActiveUrl("");
        setSelectedClip(null);
      }
    }
    notify("Removed project from library", "ok");
  };

  const handleEditExport = async (record: ExportRecord) => {
    const proj = projects.find((p) => p.id === record.projectId) ?? activeProject;
    if (!proj) {
      notify("Source project for this export is no longer available.", "error");
      return;
    }
    if (proj.id !== activeId) {
      await loadProjectMedia(proj);
    }
    const existingClip =
      (record.clipId ? proj.clips.find((c) => c.id === record.clipId) : undefined) ??
      proj.clips.find((c) => c.title === record.title);
    const targetClip: ClipItem = existingClip ?? {
      id: record.clipId || `clip_from_export_${record.id}`,
      title: record.title,
      summary: "Loaded from library export.",
      socialCaption: "",
      start: record.start ?? 0,
      end: Math.min(
        proj.duration || record.seconds || 15,
        record.end ?? Math.max(1, record.seconds || 15)
      ),
      duration: Math.max(1, record.seconds || 15),
      rank: 1,
      viralScore: record.viralScore,
      source: "manual",
      createdAt: record.createdAt,
      exportFileUrl: record.fileUrl,
      exportFilename: record.filename,
      exportSizeBytes: record.sizeBytes,
    };
    setSelectedClip(targetClip);
    setShowImport(false);
    setTab("export");
  };

  const handleDeleteExport = async (id: string) => {
    const exp = exportsList.find((item) => item.id === id);
    if (exp?.filename) {
      try {
        await api.deleteLibraryExport(exp.filename);
      } catch {
        // Ignore if file already removed
      }
    }
    setExportsList((prev) => prev.filter((item) => item.id !== id));
    notify("Deleted exported clip from disk library", "ok");
  };

  const handleRestoreRemovedClip = async (id: string) => {
    const item = removedClips.find((r) => r.id === id);
    if (!item) return;

    if (item.clip) {
      const targetProj =
        projects.find((p) => p.id === item.projectId) ?? activeProject ?? null;
      if (targetProj) {
        const exists = targetProj.clips.some((c) => c.id === item.clip!.id);
        const updatedProj: VideoProject = exists
          ? targetProj
          : { ...targetProj, clips: [item.clip, ...targetProj.clips] };
        await saveProject(updatedProj);
        setProjects((prev) =>
          prev.map((p) => (p.id === updatedProj.id ? updatedProj : p))
        );
        if (activeId === updatedProj.id) {
          setSelectedClip(item.clip);
        }
      }
    }

    setRemovedClips((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveRemovedClips(next);
      return next;
    });
    notify(`Restored "${item.title}"`, "ok");
  };

  const handlePermanentDeleteRemoved = async (id: string) => {
    const item = removedClips.find((r) => r.id === id);
    if (item?.exportRecord?.filename) {
      await api.deleteLibraryExport(item.exportRecord.filename).catch(() => {});
    }
    setRemovedClips((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveRemovedClips(next);
      return next;
    });
    notify("Permanently deleted clip", "ok");
  };

  const handleEmptyRemoved = async () => {
    for (const item of removedClips) {
      if (item.exportRecord?.filename) {
        await api.deleteLibraryExport(item.exportRecord.filename).catch(() => {});
      }
    }
    setRemovedClips([]);
    saveRemovedClips([]);
    notify("Emptied Removed Clips", "ok");
  };

  const handleClearExports = async () => {
    await api.clearLibraryExports();
    setExportsList([]);
    notify("Cleared disk library exports", "ok");
  };

  const triggerImport = () => {
    setShowImport(true);
  };

  const exportClipTarget: ClipItem | null =
    selectedClip ??
    activeProject?.clips[0] ??
    (activeProject
      ? {
          id: "default_clip",
          title: activeProject.name,
          summary: "Trimmed highlight",
          socialCaption: "",
          start: 0,
          end: Math.min(activeProject.duration, 25),
          duration: Math.min(activeProject.duration, 25),
          rank: 1,
          createdAt: activeProject.createdAt,
        }
      : null);

  return (
    <div
      style={{ fontFamily: STUDIO_THEME.fonts.sans }}
      className="flex h-screen flex-col overflow-hidden bg-[#09070F] studio-backdrop text-slate-100"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileSelected(f);
          e.target.value = "";
        }}
      />

      <TopBar
        activeTab={tab}
        onSelectTab={(nextTab) => {
          setShowImport(false);
          setTab(nextTab);
        }}
        onImportClick={triggerImport}
        onResetSession={handleResetSession}
        hasProject={Boolean(activeProject)}
        removedCount={removedClips.length}
      />

      <div className="flex-1 overflow-y-auto">
        {showImport || (!activeProject && tab === "clips") ? (
          <main>
            <ImportStage
              onFileSelected={handleFileSelected}
              onUrlSubmitted={handleUrlSubmitted}
              busyStage={busyStage}
              progressText={progressText}
              progressPercent={progressPercent}
              error={importError}
              onDismissError={() => setImportError("")}
              activeProjectId={activeProject?.id}
              activeProjectName={activeProject?.name}
              activeVideoUrl={activeUrl}
              activeVideoBlob={activeBlob}
              activeVideoDuration={activeProject?.duration ?? 0}
              musicTracks={musicTracks}
              onMusicTracksUpdated={handleMusicTracksUpdated}
              selectedMusicFilename={phonkMixConfig.musicFilename}
              selectedMusicVolume={phonkMixConfig.phonkVolume}
              selectedMusicVibe={phonkMixConfig.musicVibe}
              mixConfig={phonkMixConfig}
              onChangeMixConfig={setPhonkMixConfig}
              onMusicChange={(filename, vol, vibe) => {
                setPhonkMixConfig((prev) => ({
                  ...prev,
                  musicFilename: filename,
                  phonkVolume: vol,
                  musicVibe: vibe,
                }));
              }}
              onExportSaved={handleExportSaved}
              onNotify={notify}
            />
          </main>
        ) : !activeProject ? (
          <main className="mx-auto max-w-6xl px-6 py-10">
            {tab === "library" ? (
              <LibraryView
                projects={projects}
                activeProjectId={null}
                exportsList={exportsList}
                onSelectProject={handleSelectProject}
                onDeleteProject={handleDeleteProject}
                onEditExport={handleEditExport}
                onDeleteExport={handleDeleteExport}
                onClearExports={handleClearExports}
                onImportClick={() => setShowImport(true)}
              />
            ) : tab === "removed" ? (
              <RemovedClipsView
                removedClips={removedClips}
                onRestoreClip={handleRestoreRemovedClip}
                onPermanentDelete={handlePermanentDeleteRemoved}
                onEmptyRemoved={handleEmptyRemoved}
              />
            ) : (
              <div className="mx-auto max-w-xl rounded-xl border border-violet-900/60 bg-[#110E1C] p-8 text-center shadow-xl">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-violet-700/50 bg-violet-950/60 text-violet-300">
                  <Film className="h-6 w-6" />
                </div>
                <h1 className="font-display text-xl font-bold text-white">
                  {tab === "reel"
                    ? "Reel Builder & Transitions"
                    : "Export Studio (1080p / 1440p QHD)"}
                </h1>
                <p className="mt-2 text-sm text-slate-400">
                  {tab === "reel"
                    ? "Load a video to trim, split, speed-ramp, reorder clips, and stitch transitions into a single 1080p or 1440p reel."
                    : "Load a video to frame, mix real Phonk audio, style captions, and render crisp 9:16 or 16:9 MP4 downloads."}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowImport(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-500"
                  >
                    <Upload className="h-4 w-4" />
                    Import Video or Link
                  </button>
                </div>
              </div>
            )}
          </main>
        ) : (
          <main className="mx-auto flex max-w-[1440px] gap-8 px-6 py-8">
            <Sidebar
              project={activeProject}
              projects={projects}
              exportsList={exportsList}
              reelCount={reelClips.length}
              removedCount={removedClips.length}
              activeTab={tab}
              onSelectTab={setTab}
              onSelectProject={handleSelectProject}
            />

            <div className="min-w-0 flex-1">
              {tab === "clips" && (
                <ClipsView
                  project={activeProject}
                  exportsList={exportsList}
                  videoUrl={activeUrl}
                  videoBlob={activeBlob}
                  cachedMediaId={mediaIds[activeProject.id] ?? null}
                  onMediaCached={handleMediaCached}
                  onExportSaved={handleExportSaved}
                  onClipUpdated={handleUpdateClip}
                  musicTracks={musicTracks}
                  onMusicTracksUpdated={handleMusicTracksUpdated}
                  mixConfig={phonkMixConfig}
                  onChangeMixConfig={setPhonkMixConfig}
                  reelClipIds={reelClips.map((c) => c.id)}
                  isAnalyzing={isAnalyzing}
                  isPredictingViral={isPredictingViral}
                  viralInsight={viralInsight}
                  restoringStreamText={restoringStreamText}
                  onRestoreStream={() => handleRestoreProjectStream(activeProject, true)}
                  onRelinkVideoFile={(file) => handleRelinkProjectFile(activeProject, file)}
                  onReanalyze={handleReanalyze}
                  onPredictViral={handlePredictViral}
                  onOpenExport={(clip) => {
                    setSelectedClip(clip);
                    setTab("export");
                  }}
                  onAddToReel={handleToggleReelClip}
                  onAddManualClip={handleAddManualClip}
                  onDeleteClip={handleDeleteClip}
                  onNotify={notify}
                />
              )}

              {tab === "reel" && (
                <ReelBuilder
                  project={activeProject}
                  videoUrl={activeUrl}
                  videoBlob={activeBlob}
                  cachedMediaId={mediaIds[activeProject.id] ?? null}
                  onMediaCached={handleMediaCached}
                  reelClips={reelClips}
                  onReorderReel={setReelClips}
                  onAddClipToReel={(clip) =>
                    setReelClips((prev) => [
                      ...prev,
                      { ...clipToSegment(clip), id: `${clip.id}_${Date.now()}` },
                    ])
                  }
                  onExportSaved={handleExportSaved}
                  onRemoveVideo={() => handleDeleteProject(activeProject.id)}
                  restoringStreamText={restoringStreamText}
                  onRestoreStream={() => handleRestoreProjectStream(activeProject, true)}
                  onRelinkVideoFile={(file) => handleRelinkProjectFile(activeProject, file)}
                  onNotify={notify}
                />
              )}

              {tab === "export" && exportClipTarget && (
                <ExportStudio
                  project={activeProject}
                  clip={exportClipTarget}
                  videoUrl={activeUrl}
                  videoBlob={activeBlob}
                  cachedMediaId={mediaIds[activeProject.id] ?? null}
                  onMediaCached={handleMediaCached}
                  onUpdateClip={handleUpdateClip}
                  musicTracks={musicTracks}
                  onMusicTracksUpdated={handleMusicTracksUpdated}
                  initialMusicFilename={preferredMusicFilename}
                  initialMusicVolume={preferredMusicVolume}
                  initialMusicVibe={preferredMusicVibe}
                  onExportSaved={handleExportSaved}
                  onRemoveVideo={() => handleDeleteProject(activeProject.id)}
                  restoringStreamText={restoringStreamText}
                  onRestoreStream={() => handleRestoreProjectStream(activeProject, true)}
                  onRelinkVideoFile={(file) => handleRelinkProjectFile(activeProject, file)}
                  onNotify={notify}
                />
              )}

              {tab === "library" && (
                <LibraryView
                  projects={projects}
                  activeProjectId={activeProject.id}
                  exportsList={exportsList}
                  onSelectProject={handleSelectProject}
                  onDeleteProject={handleDeleteProject}
                  onEditExport={handleEditExport}
                  onDeleteExport={handleDeleteExport}
                  onClearExports={handleClearExports}
                  onImportClick={() => setShowImport(true)}
                />
              )}

              {tab === "removed" && (
                <RemovedClipsView
                  removedClips={removedClips}
                  onRestoreClip={handleRestoreRemovedClip}
                  onPermanentDelete={handlePermanentDeleteRemoved}
                  onEmptyRemoved={handleEmptyRemoved}
                />
              )}
            </div>
          </main>
        )}
      </div>

      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className={`flex items-center gap-2.5 rounded-lg border px-4 py-3 text-sm shadow-xl ${
                t.kind === "error"
                  ? "border-red-500/40 bg-[#1B1018] text-red-200"
                  : "border-violet-800/80 bg-[#110E1C] text-slate-100"
              }`}
            >
              {t.kind === "error" ? (
                <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              )}
              <span className="flex-1">{t.msg}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
