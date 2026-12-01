import React from 'react';
import { Project, AppSettings } from '../types';
import { Sparkles, Terminal, Layers, CheckCircle2, PanelLeft } from 'lucide-react';

interface NavbarProps {
  projects: Project[];
  activeProject: Project | null;
  onSelectProject: (p: Project) => void;
  onLoadDemo: () => void;
  settings: AppSettings | null;
  isLoadingDemo: boolean;
  showSidebar: boolean;
  onToggleSidebar: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  projects,
  activeProject,
  onSelectProject,
  onLoadDemo,
  settings,
  isLoadingDemo,
  showSidebar,
  onToggleSidebar,
}) => {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-cyan-950/40 bg-slate-950/85 backdrop-blur-md px-6 py-3 flex items-center justify-between gap-4">
      {/* Brand */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-cyan-500 via-sky-500 to-indigo-500 p-0.5 shadow-lg shadow-cyan-500/20 flex items-center justify-center">
          <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
            <Terminal className="w-5 h-5 text-cyan-400" />
          </div>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-lg tracking-tight bg-gradient-to-r from-white via-cyan-100 to-cyan-400 bg-clip-text text-transparent">
              TestPilot AI
            </span>
            <span className="text-[10px] font-mono tracking-wider uppercase px-2 py-0.5 rounded-full bg-cyan-950/80 text-cyan-400 border border-cyan-800/40">
              RAG Studio
            </span>
          </div>
          <p className="text-xs text-slate-400">AI-Based Test Case Generator Using RAG</p>
        </div>
      </div>

      {/* Right / Controls */}
      <div className="flex items-center gap-3">
        {showSidebar && (
          <div className="hidden lg:flex items-center gap-2">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              {projects.length > 0 ? (
                <select
                  value={activeProject?.id || ''}
                  onChange={(e) => {
                    const found = projects.find((p) => p.id === e.target.value);
                    if (found) onSelectProject(found);
                  }}
                  className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-slate-900 text-slate-200">
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs text-slate-500">No project</span>
              )}
            </div>

            <button
              onClick={onLoadDemo}
              disabled={isLoadingDemo}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              {isLoadingDemo ? 'Loading...' : 'Demo Project'}
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleSidebar}
          className="btn-secondary text-xs py-1.5 px-3"
          title="Toggle between Simple View and Full Developer Tools"
        >
          <PanelLeft className="w-3.5 h-3.5 text-cyan-400" />
          {showSidebar ? 'Simple View' : 'All Tools'}
        </button>

        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/40 border border-emerald-800/40 text-xs text-emerald-400 font-medium">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{settings?.has_gemini ? 'Gemini Live' : 'Ready'}</span>
        </div>
      </div>
    </header>
  );
};
