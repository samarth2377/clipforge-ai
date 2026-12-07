import React from "react";
import { Download, RotateCcw, Upload } from "lucide-react";
import type { WorkspaceTab } from "../types";
import { apiUrl } from "../lib/api";

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onImportClick: () => void;
  onResetSession: () => void;
  hasProject: boolean;
  removedCount: number;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "clips", label: "Clips" },
  { id: "reel", label: "Reel Builder" },
  { id: "export", label: "Export Studio" },
  { id: "library", label: "Library" },
  { id: "removed", label: "Removed Clips" },
];

export default function TopBar({
  activeTab,
  onSelectTab,
  onImportClick,
  onResetSession,
  hasProject,
  removedCount,
}: TopBarProps) {
  return (
    <header className="relative z-30 shrink-0 border-b border-violet-950/70 bg-[#09070F]">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-6">
        <button
          type="button"
          onClick={() => onSelectTab(hasProject ? "clips" : "library")}
          className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded-lg pr-1"
        >
          <span className="relative h-9 w-11 overflow-hidden rounded-lg border border-violet-500/40 bg-black shadow-sm shadow-violet-950/60 shrink-0">
            <img
              src="/assets/aistudio/3a599748-4193-4642-9e1d-e45ac23f8492_9c185c20.png"
              alt="ClipForge AI logo"
              className="h-full w-full object-cover object-center origin-[50%_29%] scale-[2.05] select-none"
            />
          </span>
          <span>ClipForge AI</span>
        </button>

        <nav
          aria-label="Primary studio navigation"
          className="hidden lg:flex items-center gap-5 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative inline-flex items-center gap-1.5 py-1 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded ${
                  active
                    ? "text-white after:absolute after:inset-x-0 after:-bottom-[19px] after:h-[2px] after:bg-violet-500"
                    : "text-slate-400 hover:text-violet-200"
                }`}
              >
                <span>{item.label}</span>
                {item.id === "removed" && removedCount > 0 && (
                  <span className="rounded bg-violet-600/30 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-violet-200">
                    {removedCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={apiUrl("/api/download-app-zip")}
            download="ClipForgeAI-App.zip"
            title="Download full ClipForge AI source code as .zip"
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-700/70 bg-[#141022] px-3 py-2 text-xs font-medium text-violet-200 transition-colors hover:border-violet-500 hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <Download className="h-3.5 w-3.5 text-violet-400" />
            <span className="hidden sm:inline">Download App (.zip)</span>
            <span className="sm:hidden">.zip</span>
          </a>
          <button
            type="button"
            onClick={onResetSession}
            title="Clear all error banners and reset session state"
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-800/70 bg-[#141022] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-violet-600 hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <RotateCcw className="h-3.5 w-3.5 text-violet-400" />
            <span className="hidden xl:inline">Clear Errors / Reset Session</span>
            <span className="xl:hidden">Reset</span>
          </button>
          <button
            type="button"
            onClick={onImportClick}
            className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-500 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
          >
            <Upload className="h-4 w-4" />
            Import Video
          </button>
        </div>
      </div>

      <div className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-violet-950/70 px-4 py-2 text-xs font-medium">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 py-1 ${
              activeTab === item.id ? "text-violet-400 font-semibold" : "text-slate-400"
            }`}
          >
            <span>{item.label}</span>
            {item.id === "removed" && removedCount > 0 && (
              <span className="rounded bg-violet-600/30 px-1 py-0.2 font-mono text-[10px] tabular-nums text-violet-200">
                {removedCount}
              </span>
            )}
          </button>
        ))}
      </div>
    </header>
  );
}
