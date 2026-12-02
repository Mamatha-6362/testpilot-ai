import React from 'react';
import { AppSettings } from '../types';
import { ShieldCheck, Menu, Wrench, CheckCircle2 } from 'lucide-react';

interface NavbarProps {
  settings: AppSettings | null;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  onOpenMobileNav?: () => void;
  activeDocumentName?: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  showSidebar,
  onToggleSidebar,
  onOpenMobileNav,
  activeDocumentName,
}) => {
  return (
    <header className="sticky top-0 z-20 w-full border-b border-slate-200 bg-white/95 backdrop-blur-md px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        {!showSidebar && onOpenMobileNav && (
          <button
            type="button"
            onClick={onOpenMobileNav}
            className="lg:hidden p-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 shrink-0"
            aria-label="Open Studio sidebar"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}

        <div className="lg:hidden w-9 h-9 rounded-xl bg-gradient-to-br from-[#0f172a] via-indigo-700 to-violet-600 flex items-center justify-center shadow-sm shrink-0">
          <ShieldCheck className="w-5 h-5 text-white" />
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-extrabold text-base sm:text-lg tracking-tight text-slate-900 truncate">
              RAG TestCase Studio
            </h1>
            {activeDocumentName && (
              <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 truncate max-w-[240px]">
                {activeDocumentName}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 truncate">
            Enterprise AI requirements analysis, RAG vector retrieval &amp; automated QA test generation
          </p>
        </div>
      </div>

      {/* Right Status & Mode Toggle */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>{settings?.has_gemini ? 'System Online · Gemini' : 'System Online · RAG Ready'}</span>
        </div>

        <button
          type="button"
          onClick={onToggleSidebar}
          className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 inline-flex items-center gap-1.5 transition-colors"
          title="Switch between RAG TestCase Studio and Developer Pytest Sandbox"
        >
          <Wrench className="w-3.5 h-3.5 text-violet-700" />
          <span className="hidden sm:inline">{showSidebar ? 'Studio Dashboard' : 'Pytest Sandbox'}</span>
          <span className="sm:hidden">{showSidebar ? 'Studio' : 'Sandbox'}</span>
        </button>
      </div>
    </header>
  );
};
