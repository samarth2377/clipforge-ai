import React, { useState } from "react";
import JSZip from "jszip";
import {
  Archive,
  Download,
  Edit3,
  Film,
  Flame,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  Search,
  Trash2,
} from "lucide-react";
import type { ExportRecord, VideoProject } from "../types";
import {
  formatBytes,
  formatDateTime,
  formatTime,
  getFormatAspectLabel,
} from "../lib/mediaEngine";
import { apiUrl, handleDownloadClip } from "../lib/api";

interface LibraryViewProps {
  projects: VideoProject[];
  activeProjectId: string | null;
  exportsList: ExportRecord[];
  onSelectProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onEditExport: (record: ExportRecord) => void;
  onDeleteExport: (id: string) => void;
  onClearExports: () => void;
  onImportClick: () => void;
}

function ExportPreviewCard({
  item,
  viralScore,
  onEdit,
  onDownload,
  onDelete,
}: {
  item: ExportRecord;
  viralScore?: number;
  onEdit: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const dt = formatDateTime(item.createdAt);
  const aspectLabel = getFormatAspectLabel(item.format);
  const score = viralScore ?? item.viralScore;
  const previewUrl = item.fileUrl
    ? apiUrl(item.fileUrl)
    : item.filename
    ? apiUrl(`/exports/${encodeURIComponent(item.filename)}`)
    : "";

  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-violet-950/80 bg-[#110E1C] transition-colors hover:border-violet-800/80">
      <div className="group relative aspect-video w-full overflow-hidden bg-black">
        {previewUrl && !loadError ? (
          <video
            src={previewUrl}
            playsInline
            preload="auto"
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.paused && v.currentTime === 0 && v.duration > 0.2) {
                v.currentTime = 0.05;
              }
            }}
            onError={() => setLoadError(true)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onClick={(e) => {
              const v = e.currentTarget;
              if (v.paused) {
                v.play().catch(() => {
                  if (!v.muted) {
                    v.muted = true;
                    v.play().catch(() => {});
                  }
                });
              } else {
                v.pause();
              }
            }}
            className="h-full w-full cursor-pointer object-contain bg-black"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-xs text-slate-400">
            <Film className="h-7 w-7 text-slate-600" />
            <span>{loadError ? "Exported video unavailable" : "No preview"}</span>
          </div>
        )}

        {previewUrl && !loadError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full bg-black/75 text-white transition-opacity ${
                playing ? "opacity-0 group-hover:opacity-100" : "opacity-100"
              }`}
            >
              {playing ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5" />
              )}
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-200 drop-shadow">
          <span>{aspectLabel}</span>
          <span>{item.seconds.toFixed(1)}s</span>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
            <span className="text-slate-400">
              {aspectLabel} · {item.seconds.toFixed(1)}s · {formatBytes(item.sizeBytes)}
            </span>
            {score !== undefined && (
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  score >= 85
                    ? "text-emerald-400"
                    : score >= 70
                    ? "text-violet-300"
                    : "text-slate-300"
                }`}
              >
                <Flame className="h-3.5 w-3.5" />
                {score}/100
              </span>
            )}
          </div>

          <h3 className="font-display text-sm font-semibold leading-snug text-white line-clamp-1">
            {item.title}
          </h3>

          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="truncate max-w-[150px]">{item.projectName}</span>
            <span className="font-mono tabular-nums text-slate-500">
              {dt.shortDate} · {dt.shortTime}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-violet-950/70 pt-3">
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 whitespace-nowrap shrink-0"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Edit
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#181428] px-3 py-1.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-700/40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
            <button
              type="button"
              aria-label={`Delete ${item.title}`}
              onClick={onDelete}
              className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-500/10 hover:text-red-400"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function LibraryView({
  projects,
  activeProjectId,
  exportsList,
  onSelectProject,
  onDeleteProject,
  onEditExport,
  onDeleteExport,
  onClearExports,
  onImportClick,
}: LibraryViewProps) {
  const totalExportsBytes = exportsList.reduce((acc, item) => acc + item.sizeBytes, 0);
  const [historyQuery, setHistoryQuery] = useState("");
  const [zipBusy, setZipBusy] = useState(false);
  const [zipStatus, setZipStatus] = useState("");
  const [zipError, setZipError] = useState("");

  const filteredExports = exportsList.filter((item) => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(item.title || "").toLowerCase().includes(q) ||
      String(item.projectName || "").toLowerCase().includes(q) ||
      String(item.format || "").toLowerCase().includes(q)
    );
  });

  const handleDownloadExport = async (item: ExportRecord) => {
    const target = item.filename || item.fileUrl || "";
    if (!target) return;
    const ext = item.mimeType.includes("webm") ? "webm" : "mp4";
    const downloadAs =
      item.filename ||
      `${String(item.title || "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${ext}`;
    try {
      await handleDownloadClip(target, downloadAs);
    } catch {
      // ignore aborted download
    }
  };

  const handleDownloadAllZip = async () => {
    if (exportsList.length === 0 || zipBusy) return;
    setZipBusy(true);
    setZipError("");
    setZipStatus(`Preparing 0/${exportsList.length}…`);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();
      let addedCount = 0;

      for (let i = 0; i < exportsList.length; i++) {
        const item = exportsList[i];
        setZipStatus(`Packing ${i + 1}/${exportsList.length}…`);
        const srcUrl = item.fileUrl
          ? apiUrl(item.fileUrl)
          : item.filename
          ? apiUrl(`/api/download-clip/${encodeURIComponent(item.filename)}`)
          : "";
        if (!srcUrl) continue;

        const res = await fetch(srcUrl).catch(() => null);
        if (!res || !res.ok) continue;
        const blob = await res.blob();
        if (blob.size <= 0) continue;

        const ext = item.mimeType.includes("webm") ? "webm" : "mp4";
        const rawBase = String(item.title || item.filename || `clip-${i + 1}`)
          .replace(/\.[^.]+$/, "")
          .replace(/[^a-zA-Z0-9._-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 64) || `clip-${i + 1}`;
        let candidate = `${rawBase}.${ext}`;
        let suffix = 2;
        while (usedNames.has(candidate.toLowerCase())) {
          candidate = `${rawBase}-${suffix}.${ext}`;
          suffix++;
        }
        usedNames.add(candidate.toLowerCase());
        zip.file(candidate, blob);
        addedCount++;
      }

      if (addedCount === 0) {
        throw new Error("No rendered MP4 files could be fetched from disk for ZIP packaging.");
      }

      setZipStatus("Generating .ZIP…");
      const zipBlob = await zip.generateAsync({
        type: "blob",
        compression: "STORE",
      });
      const blobUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `ClipForgeAI-Library-${addedCount}-Clips.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
      setZipStatus("");
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "Failed to bundle ZIP archive.");
      setZipStatus("");
    } finally {
      setZipBusy(false);
    }
  };

  const resolveViralScore = (item: ExportRecord): number | undefined => {
    if (item.viralScore !== undefined) return item.viralScore;
    const proj = projects.find((p) => p.id === item.projectId);
    const clip = proj?.clips.find((c) => c.id === item.clipId || c.title === item.title);
    return clip?.viralScore;
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 border-b border-violet-950/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs text-slate-400 tabular-nums">
            {projects.length} source videos · {exportsList.length} saved clips
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white">
            Library
          </h1>
        </div>
        <button
          type="button"
          onClick={onImportClick}
          className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap shrink-0"
        >
          Import New Video
        </button>
      </div>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Saved Clips & Exports
            </h2>
            <p className="text-xs text-slate-400 tabular-nums">
              {exportsList.length} clips · {formatBytes(totalExportsBytes)} stored in local disk library
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {exportsList.length > 0 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Search clips…"
                  aria-label="Search saved clips"
                  className="rounded-lg border border-violet-900/70 bg-[#09070F] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
              </div>
            )}
            {exportsList.length > 0 && (
              <button
                type="button"
                disabled={zipBusy}
                onClick={handleDownloadAllZip}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-500 disabled:opacity-55 tabular-nums whitespace-nowrap shrink-0"
              >
                {zipBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
                {zipBusy && zipStatus ? zipStatus : `Download All Clips (.ZIP)`}
              </button>
            )}
            {exportsList.length > 0 && (
              <button
                type="button"
                onClick={onClearExports}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#181428] whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5 text-red-400" />
                Clear All
              </button>
            )}
          </div>
        </div>
        {zipError && (
          <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-3 py-2 text-xs text-red-200">
            {zipError}
          </div>
        )}

        {exportsList.length === 0 ? (
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-8 text-center text-sm text-slate-400">
            Trimmed clips and rendered exports will appear here with instant preview, Edit, Download, and Delete controls.
          </div>
        ) : filteredExports.length === 0 ? (
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-8 text-center text-sm text-slate-400">
            No clips match &ldquo;{historyQuery}&rdquo;.
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredExports.map((item) => (
              <ExportPreviewCard
                key={item.id}
                item={item}
                viralScore={resolveViralScore(item)}
                onEdit={() => onEditExport(item)}
                onDownload={() => handleDownloadExport(item)}
                onDelete={() => onDeleteExport(item.id)}
              />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-base font-semibold text-white">Source Videos</h2>
        {projects.length === 0 ? (
          <div className="rounded-xl border border-violet-950/70 bg-[#110E1C] p-8 text-center text-sm text-slate-400">
            No source videos imported yet. Upload a video, paste a link, or record a tab to start clipping.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-violet-950/70 bg-[#110E1C]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-violet-950/70 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Video</th>
                  <th className="px-4 py-3 font-medium">Added</th>
                  <th className="px-4 py-3 font-medium text-right">Duration</th>
                  <th className="px-4 py-3 font-medium text-right">Clips</th>
                  <th className="px-4 py-3 font-medium text-right">Size</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-950/60">
                {projects.map((p) => {
                  const isActive = p.id === activeProjectId;
                  const dt = formatDateTime(p.createdAt);
                  return (
                    <tr key={p.id} className="hover:bg-[#181428]">
                      <td className="px-4 py-3 font-medium text-white">
                        <div className="flex items-center gap-2.5">
                          <Film className="h-4 w-4 text-violet-400 shrink-0" />
                          <span className="truncate max-w-[240px]">{p.name}</span>
                          {isActive && (
                            <span className="text-xs font-medium text-violet-400">Active</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-xs">
                        <div className="text-slate-200">{dt.date}</div>
                        <div className="text-slate-500">{dt.time}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                        {formatTime(p.duration)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                        {p.clips.length}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-400">
                        {formatBytes(p.sizeBytes)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectProject(p.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-violet-800/70 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#211B38] whitespace-nowrap shrink-0"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            Open
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => onDeleteProject(p.id)}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-500/10 hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
