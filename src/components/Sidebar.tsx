import React from "react";
import { Film, FolderKanban, Layers, Sliders, Trash2 } from "lucide-react";
import type { ExportRecord, VideoProject, WorkspaceTab } from "../types";
import { formatBytes, formatDateTime, formatTime } from "../lib/mediaEngine";

interface SidebarProps {
  project: VideoProject;
  projects: VideoProject[];
  exportsList: ExportRecord[];
  reelCount: number;
  removedCount: number;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onSelectProject: (id: string) => void;
}

export default function Sidebar({
  project,
  projects,
  exportsList,
  reelCount,
  removedCount,
  activeTab,
  onSelectTab,
  onSelectProject,
}: SidebarProps) {
  const navItems: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
    { id: "clips", label: `Highlights (${project.clips.length})`, icon: <Film className="h-4 w-4" /> },
    { id: "reel", label: `Reel Builder (${reelCount})`, icon: <Layers className="h-4 w-4" /> },
    { id: "export", label: "Export Studio", icon: <Sliders className="h-4 w-4" /> },
    { id: "library", label: `Library (${exportsList.length})`, icon: <FolderKanban className="h-4 w-4" /> },
    { id: "removed", label: `Removed Clips (${removedCount})`, icon: <Trash2 className="h-4 w-4" /> },
  ];

  return (
    <aside className="hidden lg:flex w-[256px] shrink-0 flex-col gap-6 border-r border-violet-950/70 pr-6">
      <div className="space-y-2 border-b border-violet-950/70 pb-5">
        <div className="text-xs text-slate-400">Active Project</div>
        <div className="font-display text-sm font-semibold text-white truncate">
          {project.name}
        </div>
        <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
          <span>{formatTime(project.duration)}</span>
          <span aria-hidden="true">·</span>
          <span>
            {project.width}×{project.height}
          </span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(project.sizeBytes)}</span>
        </div>
      </div>

      <div className="space-y-1">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? "bg-violet-600/20 text-violet-300"
                  : "text-slate-300 hover:bg-[#110E1C] hover:text-white"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {projects.length > 1 && (
        <div className="space-y-2 border-t border-violet-950/70 pt-5">
          <div className="text-xs font-medium text-slate-400">Recent Videos</div>
          <div className="space-y-1">
            {projects.slice(0, 4).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                  p.id === project.id
                    ? "bg-[#1D1730] text-white font-medium"
                    : "text-slate-400 hover:bg-[#110E1C] hover:text-slate-200"
                }`}
              >
                <span className="truncate">{p.name}</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                  {formatTime(p.duration)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {exportsList.length > 0 && (
        <div className="space-y-2.5 border-t border-violet-950/70 pt-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-400">Clip History</span>
            <button
              type="button"
              onClick={() => onSelectTab("library")}
              className="text-violet-400 hover:text-violet-300"
            >
              View all
            </button>
          </div>
          <div className="space-y-2.5">
            {exportsList.slice(0, 4).map((exp) => {
              const dt = formatDateTime(exp.createdAt);
              return (
                <div key={exp.id} className="text-xs">
                  <div className="truncate font-medium text-slate-200">{exp.title}</div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-500">
                    {exp.format} · {exp.seconds.toFixed(1)}s
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-violet-300/80">
                    {dt.shortDate} · {dt.shortTime}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
