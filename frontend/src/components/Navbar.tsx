import React from 'react';
import { AppSettings } from '../types';
import { ShieldCheck, Wrench } from 'lucide-react';

interface NavbarProps {
  settings: AppSettings | null;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  activeDocumentName?: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  showSidebar,
  onToggleSidebar,
  activeDocumentName,
}) => {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-800/80 bg-[#080e1d]/95 backdrop-blur-md px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3">
      {/* Brand matching Studio Header */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-base sm:text-lg tracking-tight text-white truncate">
              RAG TestCase Studio
            </span>
            <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
              {settings?.has_gemini ? 'Gemini Live' : 'Live'}
            </span>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-400 truncate">
            {activeDocumentName
              ? `Project: ${activeDocumentName} · RAG Workspace`
              : 'AI-powered software test generation'}
          </p>
        </div>
      </div>

      {/* Right Action: Switch to Code/Pytest Developer Tools */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900/90 border border-slate-700/80 text-slate-200 hover:border-cyan-500/60 hover:text-white flex items-center gap-1.5 transition-colors"
          title="Open Pytest Sandbox, Code Patching & Project Tools"
        >
          <Wrench className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden sm:inline">{showSidebar ? 'Studio Home' : 'Code & Pytest Tools'}</span>
          <span className="sm:hidden">{showSidebar ? 'Studio' : 'Tools'}</span>
        </button>
      </div>
    </header>
  );
};
