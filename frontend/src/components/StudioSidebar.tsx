import React from 'react';
import {
  LayoutDashboard,
  UploadCloud,
  Sparkles,
  FileText,
  ClipboardCheck,
  GitBranch,
  FileSpreadsheet,
  History,
  Settings,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';

export type StudioTab =
  | 'home'
  | 'upload'
  | 'generate'
  | 'requirements'
  | 'testcases'
  | 'traceability'
  | 'reports'
  | 'history'
  | 'settings';

interface StudioSidebarProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  requirementsCount?: number;
  testCasesCount?: number;
  historyCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenCodeTools?: () => void;
}

const SIDEBAR_ITEMS: { id: StudioTab; label: string; icon: React.ReactNode }[] = [
  { id: 'home', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'upload', label: 'Upload & Paste SRS', icon: <UploadCloud className="w-4 h-4" /> },
  { id: 'generate', label: 'Generate & Quantity', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'requirements', label: 'Requirements & RAG', icon: <FileText className="w-4 h-4" /> },
  { id: 'testcases', label: 'Test Cases', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'traceability', label: 'Traceability & Quality', icon: <GitBranch className="w-4 h-4" /> },
  { id: 'reports', label: 'Download & Export', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { id: 'history', label: 'Project History', icon: <History className="w-4 h-4" /> },
  { id: 'settings', label: 'Settings & Help', icon: <Settings className="w-4 h-4" /> },
];

export const StudioSidebar: React.FC<StudioSidebarProps> = ({
  activeTab,
  onSelectTab,
  requirementsCount = 0,
  testCasesCount = 0,
  historyCount = 0,
  mobileOpen,
  onCloseMobile,
  onOpenCodeTools,
}) => {
  const handleNavClick = (tab: StudioTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col justify-between h-full bg-[#0f172a] text-slate-100 select-none">
      <div className="p-5 space-y-6 overflow-y-auto">
        {/* Enterprise Brand Mark */}
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-800/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-600 to-purple-600 flex items-center justify-center shadow-lg shadow-violet-900/40 shrink-0">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white tracking-tight truncate">
                TestPilot AI
              </div>
              <div className="text-[11px] font-medium text-indigo-300/90 truncate">
                RAG QA Platform
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1" aria-label="Studio Navigation">
          <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
            Platform Navigation
          </div>
          {SIDEBAR_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            const badge =
              item.id === 'requirements'
                ? requirementsCount
                : item.id === 'testcases'
                  ? testCasesCount
                  : item.id === 'history'
                    ? historyCount
                    : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 ${
                  isActive
                    ? 'bg-gradient-to-r from-[#4338ca] to-[#7c3aed] text-white font-semibold shadow-md shadow-violet-950/50'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/75'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {badge > 0 && (
                  <span
                    className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-indigo-300'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Sandbox Link & Status */}
      <div className="p-4 border-t border-slate-800/90 space-y-3 bg-[#0b1120]">
        {onOpenCodeTools && (
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenCodeTools();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/90 text-slate-200 text-xs font-semibold border border-slate-700/80 transition-colors"
          >
            <Wrench className="w-3.5 h-3.5 text-indigo-400" />
            <span>Code &amp; Pytest Sandbox</span>
          </button>
        )}
        <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            FAISS Vector DB
          </span>
          <span className="font-mono text-slate-500">v2.5</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block fixed inset-y-0 left-0 z-30 w-64 border-r border-slate-800 shadow-xl shadow-slate-900/15">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};
