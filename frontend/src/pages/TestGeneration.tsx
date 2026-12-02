import React, { useState, useEffect } from 'react';
import {
  Project,
  TestCase,
  RagPipelineResult,
  RagGeneratedTestCase,
  RagRunSummaryItem,
  AppSettings,
} from '../types';
import { api } from '../services/api';
import {
  Sparkles,
  Download,
  Upload,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FileSpreadsheet,
  RefreshCw,
  Eye,
  X,
  Plus,
  Minus,
  Send,
  LayoutGrid,
  Table2,
  Layers,
  SlidersHorizontal,
  GitBranch,
  BarChart3,
  ShieldAlert,
  History,
  Search,
  Home,
  Database,
  FileCheck2,
  ClipboardCheck,
  Settings as SettingsIcon,
  Rocket,
  ArrowRight,
  Bot,
  Wrench,
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
  settings?: AppSettings | null;
  onRefreshSettings?: () => void;
  onActiveDocumentChange?: (filename?: string) => void;
  onOpenCodeTools?: () => void;
}

type StudioTab =
  | 'overview'
  | 'upload'
  | 'requirements'
  | 'retrieval'
  | 'testcases'
  | 'traceability'
  | 'quality'
  | 'reports'
  | 'settings';

const STUDIO_NAV: { id: StudioTab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" /> },
  { id: 'upload', label: 'Upload SRS', icon: <Upload className="w-4 h-4" /> },
  { id: 'requirements', label: 'Requirements', icon: <FileText className="w-4 h-4" /> },
  { id: 'retrieval', label: 'RAG Retrieval', icon: <Database className="w-4 h-4" /> },
  { id: 'testcases', label: 'Test Cases', icon: <ClipboardCheck className="w-4 h-4" /> },
  { id: 'traceability', label: 'Traceability', icon: <GitBranch className="w-4 h-4" /> },
  { id: 'quality', label: 'Quality Review', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'reports', label: 'Reports', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon className="w-4 h-4" /> },
];

const SAMPLE_REQUIREMENTS_CONTENT = `Software Requirements Specification - E-Commerce Checkout
1. Users must authenticate with a valid email and password before accessing checkout.
2. Password length must be between 8 and 24 characters.
3. Discount codes must apply a percentage between 0 and 100.
4. System must reject negative item quantities or discount percentages above 100 with a clear error message.
5. Order confirmation email must be triggered automatically after successful payment.
6. Checkout page should load fast and look user-friendly.
7. Out of Scope: Multi-vendor marketplace features and loyalty points are excluded from initial release.
`;

export const TestGeneration: React.FC<TestGenerationProps> = ({
  settings,
  onRefreshSettings,
  onActiveDocumentChange,
  onOpenCodeTools,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RagPipelineResult | null>(null);
  const [recentRuns, setRecentRuns] = useState<RagRunSummaryItem[]>([]);

  // Requirements tab filters
  const [reqFilter, setReqFilter] = useState<string>('all');
  const [reqSearch, setReqSearch] = useState<string>('');

  // RAG Retrieval tab state
  const [ragQuery, setRagQuery] = useState<string>('');
  const [ragMatches, setRagMatches] = useState<
    Array<{
      req_id: string;
      source_file: string;
      location: string;
      clean_text: string;
      importance_score: number;
      is_ambiguous: boolean;
      ambiguity_reason: string;
      score: number;
    }>
  >([]);
  const [isSearchingRag, setIsSearchingRag] = useState(false);

  // Test Cases tab state
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [inspectedCase, setInspectedCase] = useState<RagGeneratedTestCase | null>(null);
  const [isAdjusting, setIsAdjusting] = useState<boolean>(false);
  const [adjustInput, setAdjustInput] = useState<string>('');

  // Settings tab state
  const [geminiKey, setGeminiKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [timeoutSec, setTimeoutSec] = useState(30);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  useEffect(() => {
    loadRecentRuns(true);
  }, []);

  useEffect(() => {
    if (settings) {
      setTimeoutSec(settings.pytest_timeout_seconds || 30);
    }
  }, [settings]);

  useEffect(() => {
    if (onActiveDocumentChange) {
      onActiveDocumentChange(result?.filename || selectedFile?.name);
    }
  }, [result?.filename, selectedFile?.name]);

  const loadRecentRuns = async (autoLoadLatest = false) => {
    try {
      const runs = await api.getRagRuns();
      setRecentRuns(runs || []);
      if (autoLoadLatest && runs && runs.length > 0 && !result) {
        const latest = await api.getRagRun(runs[0].doc_id);
        setResult(latest);
      }
    } catch {
      // ignore if none yet
    }
  };

  const handleLoadSavedRun = async (docId: string, jumpToTab?: StudioTab) => {
    if (!docId) return;
    try {
      setIsProcessing(true);
      setErrorMsg(null);
      const data = await api.getRagRun(docId);
      setResult(data);
      setCategoryFilter('all');
      setRagMatches([]);
      if (jumpToTab) setActiveTab(jumpToTab);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to load saved session.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileChosen = (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileChosen(file);
    }
  };

  const runGeneration = async (fileToProcess: File) => {
    setErrorMsg(null);
    setIsProcessing(true);
    setStatusText('Extracting text, cleaning noise, building FAISS vector index & generating test cases...');

    try {
      const data = await api.generateFromDocument(fileToProcess);
      setResult(data);
      setCategoryFilter('all');
      setRagMatches([]);
      setStatusText(null);
      await loadRecentRuns(false);
      setActiveTab('testcases');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to process requirements document.');
      setStatusText(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleGenerate = async () => {
    if (!selectedFile) {
      setErrorMsg('Please choose or drop a requirements file first.');
      return;
    }
    await runGeneration(selectedFile);
  };

  const handleTrySample = async () => {
    const sampleFile = new File([SAMPLE_REQUIREMENTS_CONTENT], 'sample_requirements.txt', {
      type: 'text/plain',
    });
    setSelectedFile(sampleFile);
    await runGeneration(sampleFile);
  };

  const handleAdjust = async (payload: { action?: 'increase' | 'decrease'; delta?: number; command?: string }) => {
    if (!result) return;
    try {
      setIsAdjusting(true);
      setErrorMsg(null);
      const updated = await api.adjustRagRun(result.doc_id, payload);
      setResult(updated);
      if (payload.command) setAdjustInput('');
      await loadRecentRuns(false);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to adjust test cases.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleRagSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result || !ragQuery.trim()) return;
    try {
      setIsSearchingRag(true);
      setErrorMsg(null);
      const res = await api.searchRagRun(result.doc_id, ragQuery.trim(), 6);
      setRagMatches(res.matches || []);
    } catch (err: any) {
      setErrorMsg(err.message || 'FAISS search failed.');
    } finally {
      setIsSearchingRag(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateSettings({
        gemini_api_key: geminiKey.trim() || undefined,
        openai_api_key: openaiKey.trim() || undefined,
        pytest_timeout_seconds: timeoutSec,
      });
      setSettingsMsg('Settings updated on backend successfully.');
      if (onRefreshSettings) await onRefreshSettings();
      setTimeout(() => setSettingsMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save settings.');
    }
  };

  const testCases = result?.test_cases || [];
  const filteredCases =
    categoryFilter === 'all'
      ? testCases
      : testCases.filter((tc) => tc.test_type === categoryFilter);

  const quality = result?.summary.quality_evaluation;
  const oosItems = result?.out_of_scope_and_non_testable || [];
  const rtmRows = result?.traceability_matrix || [];
  const requirements = result?.requirements || [];

  const filteredReqs = requirements.filter((r) => {
    if (reqFilter === 'clarification' && !r.is_ambiguous) return false;
    if (reqFilter !== 'all' && reqFilter !== 'clarification' && r.category !== reqFilter) return false;
    if (reqSearch.trim()) {
      const q = reqSearch.toLowerCase();
      return (
        r.req_id.toLowerCase().includes(q) ||
        r.clean_text.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const badgeStyleForType = (type: string) => {
    if (type === 'Positive' || type === 'Functional') return 'badge-glow-cyan';
    if (type === 'Negative' || type === 'Exception Handling') return 'badge-glow-rose';
    if (type === 'Boundary Value') return 'badge-glow-amber';
    return 'badge-glow-emerald';
  };

  const priorityBadge = (priority: string) => {
    if (priority === 'High') return 'text-rose-300 bg-rose-950/60 border-rose-800/50';
    if (priority === 'Medium') return 'text-amber-300 bg-amber-950/60 border-amber-800/50';
    return 'text-slate-300 bg-slate-900 border-slate-700';
  };

  const stepActive = (step: 1 | 2 | 3) => {
    if (step === 1) return Boolean(selectedFile) || Boolean(result);
    if (step === 2) return isProcessing || Boolean(result);
    return Boolean(result);
  };

  const renderEmptyState = (title: string) => (
    <div className="glass-panel p-8 sm:p-10 text-center space-y-3">
      <Upload className="w-9 h-9 text-cyan-400 mx-auto" />
      <h3 className="text-base font-bold text-white">{title}</h3>
      <p className="text-xs text-slate-400 max-w-md mx-auto">
        Upload an SRS or requirements document in Upload SRS first, or try the built-in sample file.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => setActiveTab('upload')}
          className="btn-primary text-xs py-2 px-4"
        >
          Go to Upload SRS
        </button>
        <button
          type="button"
          onClick={handleTrySample}
          className="btn-secondary text-xs py-2 px-4"
        >
          Try Sample File
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col lg:flex-row gap-5">
      {/* Left Studio Sidebar (Desktop — matches Image 1 clean sidebar with Image 2's 9 items) */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between rounded-2xl bg-[#0a1226]/90 border border-slate-800/80 p-3.5 min-h-[620px]">
        <div className="space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 px-3 py-2">
            Studio Workspace
          </div>
          {STUDIO_NAV.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-600/25'
                    : 'text-slate-300 hover:text-white hover:bg-slate-900/70'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.id === 'requirements' && requirements.length > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/25">
                    {requirements.length}
                  </span>
                )}
                {item.id === 'testcases' && testCases.length > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/25">
                    {testCases.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Bottom Rocket Accent matching Image 1 */}
        <div className="mt-6 p-4 rounded-xl bg-gradient-to-b from-slate-900/70 to-blue-950/30 border border-slate-800/70 text-center space-y-2">
          <div className="w-10 h-10 mx-auto rounded-full bg-blue-500/15 border border-blue-400/30 flex items-center justify-center">
            <Rocket className="w-5 h-5 text-cyan-400" />
          </div>
          <div className="text-xs font-bold text-slate-200 leading-snug">
            Automate.
            <br />
            Validate. Excel.
          </div>
        </div>
      </aside>

      {/* Main Studio Content */}
      <div className="flex-1 min-w-0 space-y-5">
        {/* Clean Pill Navigation Bar matching Image 2 (Always visible on mobile & tablet, and quick-switch on desktop) */}
        <div className="rounded-2xl bg-[#0c162d]/90 border border-slate-800/80 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {STUDIO_NAV.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-all ${
                    isActive
                      ? 'bg-white text-slate-950 shadow-md'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <div className="text-xs text-slate-400 font-mono truncate">
            Project: {result ? `${result.filename} · RAG Studio Workspace` : 'Upload an SRS document to start'}
          </div>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-700/60 text-xs font-mono text-rose-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-rose-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ==================== TAB: UPLOAD SRS (Image 1 Layout) ==================== */}
        {activeTab === 'upload' && (
          <div className="space-y-5">
            {/* Vibrant Blue-Violet Hero Banner matching Image 1 */}
            <div className="rounded-2xl bg-gradient-to-r from-[#0f48b8] via-[#2b44d4] to-[#5f2eea] p-5 sm:p-6 shadow-xl shadow-blue-950/40 border border-blue-400/20 flex flex-col sm:flex-row items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 flex items-center justify-center shrink-0">
                <Bot className="w-9 h-9 text-white" />
              </div>
              <div className="text-center sm:text-left space-y-1">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                  TestPilot AI <span className="text-cyan-300">Studio</span>
                </h1>
                <p className="text-xs sm:text-sm text-blue-100 font-medium">
                  AI-Based Test Case Generator Using RAG
                </p>
                <p className="text-xs text-blue-100/80">
                  Upload your requirements document in any format and get ready-to-use, traceable test cases.
                </p>
              </div>
            </div>

            {/* 3-Step Horizontal Track matching Image 1 */}
            <div className="flex items-center justify-between gap-2 sm:gap-4 px-2">
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                    stepActive(1) ? 'bg-blue-500 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  1
                </span>
                <span className="text-xs font-semibold text-slate-200">Upload File</span>
              </div>
              <div className="h-px flex-1 bg-slate-700/80" />
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                    stepActive(2) ? 'bg-blue-500 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  2
                </span>
                <span className="text-xs font-semibold text-slate-200">Generate</span>
              </div>
              <div className="h-px flex-1 bg-slate-700/80" />
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                    stepActive(3) ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  3
                </span>
                <span className="text-xs font-semibold text-slate-200">Adjust &amp; Export</span>
              </div>
            </div>

            {/* Centered Dropzone Card matching Image 1 */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border-2 border-dashed p-8 sm:p-10 text-center space-y-3 transition-all ${
                isDragging
                  ? 'border-cyan-400 bg-blue-950/30'
                  : 'border-slate-700/80 bg-[#0b1328]/80 hover:border-blue-500/60'
              }`}
            >
              <Upload className="w-10 h-10 text-sky-400 mx-auto" />
              <div className="text-base sm:text-lg font-bold text-white">
                Drop your requirements file here
              </div>
              <div className="text-xs text-slate-400">
                Supported: PDF (incl. Scanned OCR), DOCX, DOC, TXT, CSV, XLSX
              </div>
              <div className="text-[11px] font-mono text-slate-500">OR</div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <label className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2 transition-colors shadow-lg shadow-blue-600/25">
                  <FileText className="w-4 h-4" />
                  Choose File
                  <input
                    type="file"
                    accept=".pdf,.docx,.doc,.txt,.csv,.xlsx,.xls,.md,.rtf,.json"
                    onChange={(e) => {
                      handleFileChosen(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                <span className="text-xs text-slate-400">
                  {selectedFile ? selectedFile.name : 'No file chosen'}
                </span>
                <button
                  type="button"
                  onClick={handleTrySample}
                  disabled={isProcessing}
                  className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-500 text-xs text-slate-200 transition-colors"
                >
                  Try Sample SRS
                </button>
              </div>
            </div>

            {/* Selected File Row matching Image 1 */}
            {selectedFile && (
              <div className="rounded-xl bg-[#0e1831] border border-slate-700/80 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4 text-sky-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{selectedFile.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {(selectedFile.size / 1024).toFixed(1)} KB
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="text-slate-400 hover:text-white p-1"
                  title="Remove selected file"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Full-width Gradient Generate CTA Button matching Image 1 */}
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isProcessing || !selectedFile}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#2563eb] via-[#3b82f6] to-[#7c3aed] hover:opacity-95 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25 disabled:opacity-40 transition-all cursor-pointer"
            >
              <Sparkles className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
              <span>{isProcessing ? 'Processing RAG Pipeline...' : 'Generate Test Cases'}</span>
              {!isProcessing && <ArrowRight className="w-4 h-4" />}
            </button>

            {statusText && (
              <div className="p-3.5 rounded-xl bg-blue-950/40 border border-blue-800/50 text-xs font-mono text-cyan-300 flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
                <span>{statusText}</span>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB: OVERVIEW ==================== */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            {result ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="glass-panel p-4 space-y-1">
                    <div className="text-xs text-slate-400">Testable Requirements</div>
                    <div className="text-2xl font-extrabold text-white">
                      {result.summary.total_requirements_identified}
                    </div>
                    <div className="text-[11px] text-slate-500">{oosItems.length} OOS / Non-Testable</div>
                  </div>
                  <div className="glass-panel p-4 space-y-1">
                    <div className="text-xs text-slate-400">Generated Test Cases</div>
                    <div className="text-2xl font-extrabold text-emerald-400">
                      {result.summary.total_test_cases_generated}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {Object.keys(result.summary.test_cases_by_category).length} categories
                    </div>
                  </div>
                  <div className="glass-panel p-4 space-y-1">
                    <div className="text-xs text-slate-400">Requirement Coverage</div>
                    <div className="text-2xl font-extrabold text-cyan-400">
                      {quality?.requirement_coverage_pct ?? 100}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Grounding: {quality?.grounding_score_pct ?? 0}%
                    </div>
                  </div>
                  <div className="glass-panel p-4 space-y-1">
                    <div className="text-xs text-slate-400">Clarifications Flagged</div>
                    <div className="text-2xl font-extrabold text-amber-400">
                      {result.summary.insufficient_info_count}
                    </div>
                    <div className="text-[11px] text-slate-500">Zero hallucinated rules</div>
                  </div>
                </div>

                <div className="glass-panel p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-white">Active SRS Summary</h2>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('testcases')}
                        className="btn-primary text-xs py-1.5 px-3"
                      >
                        View Test Cases
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('upload')}
                        className="btn-secondary text-xs py-1.5 px-3"
                      >
                        Upload New SRS
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                    {Object.entries(result.summary.test_cases_by_category).map(([cat, cnt]) => (
                      <div key={cat} className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 flex justify-between">
                        <span className="text-slate-300">{cat}</span>
                        <strong className="text-cyan-400">{cnt}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              renderEmptyState('No SRS Document Processed Yet')
            )}

            {/* Recent Persisted Sessions */}
            <div className="glass-panel p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <History className="w-4 h-4 text-cyan-400" />
                Recent Saved SRS Sessions ({recentRuns.length})
              </div>
              {recentRuns.length === 0 ? (
                <p className="text-xs text-slate-400">No previous runs saved yet.</p>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {recentRuns.slice(0, 6).map((run) => (
                    <div key={run.doc_id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-white">{run.filename}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-400">
                          {run.total_requirements} reqs &middot; {run.total_test_cases} test cases &middot; {run.coverage_pct}% coverage
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedRun(run.doc_id, 'testcases')}
                        className="btn-secondary text-xs py-1 px-3"
                      >
                        Open Session
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB: REQUIREMENTS ==================== */}
        {activeTab === 'requirements' &&
          (result ? (
            <div className="space-y-4">
              <div className="glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-md bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
                  <Search className="w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    value={reqSearch}
                    onChange={(e) => setReqSearch(e.target.value)}
                    placeholder="Search requirements..."
                    className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['all', 'Functional', 'Business Rule', 'Security', 'Acceptance Criteria', 'clarification'].map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setReqFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono border ${
                        reqFilter === f
                          ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                          : 'bg-slate-900 text-slate-400 border-slate-800'
                      }`}
                    >
                      {f === 'all' ? `All (${requirements.length})` : f === 'clarification' ? `Clarifications (${result.insufficient_requirements.length})` : f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                {filteredReqs.map((r) => (
                  <div
                    key={r.req_id}
                    className={`glass-panel p-4 space-y-2 border ${
                      r.is_ambiguous ? 'border-amber-700/50' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-xs font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-800/50">
                          {r.req_id}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-800 text-slate-200">
                          {r.category || 'Functional'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">{r.location}</span>
                        {r.has_security_context && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono badge-glow-emerald">Security</span>
                        )}
                        {r.has_negative_rule && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono badge-glow-rose">Negative Rule</span>
                        )}
                        {r.is_ambiguous && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono badge-glow-amber">Needs Clarification</span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-slate-400">
                        Importance: <strong className="text-white">{Math.round(r.importance_score * 100)}%</strong>
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-200">{r.clean_text}</p>
                    {r.is_ambiguous && r.ambiguity_reason && (
                      <div className="text-[11px] font-mono text-amber-400">
                        Clarification Note: {r.ambiguity_reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            renderEmptyState('Upload an SRS to View Extracted & Cleaned Requirements')
          ))}

        {/* ==================== TAB: RAG RETRIEVAL ==================== */}
        {activeTab === 'retrieval' &&
          (result ? (
            <div className="space-y-4">
              <div className="glass-panel p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-white">FAISS Semantic Vector Retrieval</h2>
                    <p className="text-xs text-slate-400">
                      Encoder: <span className="font-mono text-cyan-300">{result.encoder_backend}</span> &bull; Index:{' '}
                      <span className="font-mono text-emerald-300">{result.vector_store}</span>
                    </p>
                  </div>
                </div>

                <form onSubmit={handleRagSearch} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    placeholder="Query FAISS vector database (e.g. 'payment security', 'cart quantity', 'password length')..."
                    className="flex-1 min-w-[220px] p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none font-mono"
                  />
                  <button
                    type="submit"
                    disabled={isSearchingRag || !ragQuery.trim()}
                    className="btn-primary text-xs py-2.5 px-5 disabled:opacity-40"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {isSearchingRag ? 'Searching FAISS...' : 'Retrieve Context'}
                  </button>
                </form>

                {ragMatches.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-800">
                    <div className="text-xs font-mono font-bold text-cyan-400">
                      Top Retrieved Context Chunks ({ragMatches.length})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {ragMatches.map((m) => (
                        <div key={m.req_id} className="p-3 rounded-xl bg-slate-950 border border-cyan-800/40 text-xs space-y-1">
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-cyan-300 font-bold">{m.req_id} &bull; {m.location}</span>
                            <span className="text-emerald-400">Similarity: {(m.score * 100).toFixed(1)}%</span>
                          </div>
                          <p className="text-slate-200">{m.clean_text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Query the FAISS Vector Store')
          ))}

        {/* ==================== TAB: TEST CASES ==================== */}
        {activeTab === 'testcases' &&
          (result ? (
            <div className="space-y-4">
              {/* Increase / Decrease + Quick Export Bar */}
              <div className="glass-panel p-4 sm:p-5 space-y-3 border border-cyan-900/40">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-bold text-white">
                      Test Cases ({testCases.length})
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'decrease', delta: 3 })}
                      disabled={isAdjusting || testCases.length <= 1}
                      className="btn-danger text-xs py-1.5 px-3 disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                      Decrease (-3)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'decrease', delta: 1 })}
                      disabled={isAdjusting || testCases.length <= 1}
                      className="btn-secondary text-xs py-1.5 px-2.5 disabled:opacity-40"
                    >
                      -1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'increase', delta: 1 })}
                      disabled={isAdjusting || testCases.length >= 60}
                      className="btn-secondary text-xs py-1.5 px-2.5 disabled:opacity-40"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'increase', delta: 3 })}
                      disabled={isAdjusting || testCases.length >= 60}
                      className="btn-success text-xs py-1.5 px-3 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Increase (+3)
                    </button>
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (adjustInput.trim()) handleAdjust({ command: adjustInput.trim() });
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={adjustInput}
                    onChange={(e) => setAdjustInput(e.target.value)}
                    placeholder="Ask here (e.g. 'increase testcases', 'add 5 more', 'decrease', 'reduce to 4')..."
                    className="flex-1 min-w-[200px] p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isAdjusting || !adjustInput.trim()}
                    className="btn-primary text-xs py-2.5 px-4 rounded-xl disabled:opacity-40"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {isAdjusting ? 'Updating...' : 'Update'}
                  </button>
                </form>
              </div>

              {/* Category Filter + View Mode */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      categoryFilter === 'all'
                        ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                        : 'bg-slate-900/80 text-slate-400 border-slate-800'
                    }`}
                  >
                    All ({testCases.length})
                  </button>
                  {Object.entries(result.summary.test_cases_by_category).map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                        categoryFilter === cat
                          ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                          : 'bg-slate-900/80 text-slate-400 border-slate-800'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  ))}
                </div>

                <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode('cards')}
                    className={`px-3 py-1 rounded-md flex items-center gap-1.5 ${
                      viewMode === 'cards' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`px-3 py-1 rounded-md flex items-center gap-1.5 ${
                      viewMode === 'table' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    Table
                  </button>
                </div>
              </div>

              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 gap-4">
                  {filteredCases.map((tc) => (
                    <div
                      key={tc.test_case_id}
                      className={`glass-panel p-5 space-y-3 border ${
                        tc.needs_clarification ? 'border-amber-700/50' : 'border-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-700/50">
                              {tc.test_case_id}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-mono font-bold uppercase ${badgeStyleForType(tc.test_type)}`}>
                              {tc.test_type}
                            </span>
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border ${priorityBadge(tc.priority)}`}>
                              {tc.priority} Priority
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">{tc.requirement_id}</span>
                          </div>
                          <h3 className="text-base font-bold text-white">{tc.test_scenario}</h3>
                          <p className="text-xs text-slate-300">{tc.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectedCase(tc)}
                          className="btn-secondary text-xs py-1.5 px-3 shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5 text-cyan-400" />
                          Source
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                        <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                          <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">Test Steps</div>
                          <div className="text-xs text-slate-200 whitespace-pre-line">{tc.test_steps}</div>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                          <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">Test Data &amp; Preconditions</div>
                          <div className="text-xs text-sky-300 font-mono">{tc.test_data}</div>
                          <div className="text-[11px] text-slate-400 pt-1">{tc.preconditions}</div>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                          <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">Expected Result</div>
                          <div className={`text-xs ${tc.needs_clarification ? 'text-amber-300' : 'text-emerald-300'}`}>
                            {tc.expected_result}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="glass-panel overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-900/90 text-slate-300 font-mono text-[11px] border-b border-slate-800">
                        <tr>
                          <th className="py-3 px-3">ID</th>
                          <th className="py-3 px-3">Requirement</th>
                          <th className="py-3 px-3 min-w-[180px]">Scenario</th>
                          <th className="py-3 px-3 min-w-[200px]">Description</th>
                          <th className="py-3 px-3 min-w-[150px]">Preconditions</th>
                          <th className="py-3 px-3 min-w-[190px]">Steps</th>
                          <th className="py-3 px-3 min-w-[140px]">Test Data</th>
                          <th className="py-3 px-3 min-w-[180px]">Expected Result</th>
                          <th className="py-3 px-3">Type</th>
                          <th className="py-3 px-3">Priority</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredCases.map((tc) => (
                          <tr key={tc.test_case_id} className="hover:bg-slate-900/50 align-top">
                            <td className="py-3 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">{tc.test_case_id}</td>
                            <td className="py-3 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">{tc.requirement_id}</td>
                            <td className="py-3 px-3 font-semibold text-white">{tc.test_scenario}</td>
                            <td className="py-3 px-3 text-slate-300">{tc.description}</td>
                            <td className="py-3 px-3 text-slate-400">{tc.preconditions}</td>
                            <td className="py-3 px-3 text-slate-300 whitespace-pre-line font-mono text-[11px]">{tc.test_steps}</td>
                            <td className="py-3 px-3 text-sky-300 font-mono text-[11px]">{tc.test_data}</td>
                            <td className={`py-3 px-3 ${tc.needs_clarification ? 'text-amber-300' : 'text-emerald-300'}`}>{tc.expected_result}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold ${badgeStyleForType(tc.test_type)}`}>
                                {tc.test_type}
                              </span>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap font-mono font-bold text-slate-200">{tc.priority}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Generate & View Test Cases')
          ))}

        {/* ==================== TAB: TRACEABILITY ==================== */}
        {activeTab === 'traceability' &&
          (result ? (
            <div className="glass-panel overflow-hidden">
              <div className="p-4 border-b border-slate-800">
                <h2 className="text-sm font-bold text-white">Requirement Traceability Matrix (RTM)</h2>
                <p className="text-xs text-slate-400">
                  Tracks every classified testable requirement to its mapped test cases and coverage status.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-900/90 text-slate-300 font-mono text-[11px] border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-3">Req ID</th>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">Section</th>
                      <th className="py-3 px-3 min-w-[260px]">Requirement</th>
                      <th className="py-3 px-3 min-w-[180px]">Mapped Test Cases</th>
                      <th className="py-3 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {rtmRows.map((row) => (
                      <tr key={row.req_id} className="hover:bg-slate-900/50 align-top">
                        <td className="py-3 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">{row.req_id}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-200">{row.category}</span>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">{row.location}</td>
                        <td className="py-3 px-3 text-slate-200">{row.requirement_text}</td>
                        <td className="py-3 px-3 font-mono text-[11px] text-sky-300">{row.mapped_test_case_ids.join(', ') || 'None'}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${row.coverage_status === 'Covered' ? 'badge-glow-emerald' : 'badge-glow-amber'}`}>
                            {row.coverage_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            renderEmptyState('Upload an SRS to View the Traceability Matrix')
          ))}

        {/* ==================== TAB: QUALITY REVIEW ==================== */}
        {activeTab === 'quality' &&
          (result ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-panel p-4 space-y-1">
                  <div className="text-xs text-slate-400">Requirement Coverage</div>
                  <div className="text-2xl font-extrabold text-emerald-400">{quality?.requirement_coverage_pct ?? 100}%</div>
                  <div className="text-[11px] text-slate-500">
                    {quality?.covered_requirements ?? 0} of {quality?.total_testable_requirements ?? 0} covered
                  </div>
                </div>
                <div className="glass-panel p-4 space-y-1">
                  <div className="text-xs text-slate-400">RAG Grounding Score</div>
                  <div className="text-2xl font-extrabold text-cyan-400">{quality?.grounding_score_pct ?? 0}%</div>
                  <div className="text-[11px] text-slate-500">Embedding cosine similarity</div>
                </div>
                <div className="glass-panel p-4 space-y-1">
                  <div className="text-xs text-slate-400">Traceability Completeness</div>
                  <div className="text-2xl font-extrabold text-sky-400">{quality?.traceability_completeness_pct ?? 100}%</div>
                  <div className="text-[11px] text-slate-500">Linked to source requirements</div>
                </div>
                <div className="glass-panel p-4 space-y-1">
                  <div className="text-xs text-slate-400">Duplicates Removed</div>
                  <div className="text-2xl font-extrabold text-amber-400">{quality?.duplicates_removed ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Exact + semantic deduplication</div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="glass-panel p-5 space-y-3">
                  <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" />
                    Clarifications Needed ({result.insufficient_requirements.length})
                  </h3>
                  {result.insufficient_requirements.length === 0 ? (
                    <p className="text-xs text-slate-400">All requirements contain clear acceptance criteria.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto">
                      {result.insufficient_requirements.map((item) => (
                        <div key={item.req_id} className="p-3 rounded-xl bg-slate-950 border border-amber-800/40 text-xs space-y-1">
                          <div className="font-mono text-amber-300 font-bold">{item.req_id} &bull; {item.source_reference}</div>
                          <div className="text-slate-200">{item.requirement_text}</div>
                          <div className="text-amber-400 text-[11px]">{item.reason}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="glass-panel p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-cyan-400" />
                    Out of Scope &amp; Non-Testable ({oosItems.length})
                  </h3>
                  {oosItems.length === 0 ? (
                    <p className="text-xs text-slate-400">No out-of-scope items found.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto">
                      {oosItems.map((item) => (
                        <div key={item.item_id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1">
                          <div className="font-mono text-cyan-300 font-bold">{item.item_id} &bull; {item.classification}</div>
                          <div className="text-slate-200">{item.text}</div>
                          <div className="text-slate-400 text-[11px]">{item.reason}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            renderEmptyState('Upload an SRS to View Quality Evaluation & Clarifications')
          ))}

        {/* ==================== TAB: REPORTS ==================== */}
        {activeTab === 'reports' &&
          (result ? (
            <div className="space-y-4">
              <div className="glass-panel p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white">Export Test Reports</h2>
                  <p className="text-xs text-slate-400">
                    Excel export includes all 5 sheets: <strong>Generated Test Cases</strong>, <strong>Summary &amp; Coverage</strong>, <strong>Clarifications Needed</strong>, <strong>Requirement Traceability Matrix</strong>, and <strong>Out of Scope &amp; Non-Testable</strong>.
                  </p>
                </div>

                <div className="flex flex-wrap gap-3">
                  <a
                    href={api.ragExportUrl(result.doc_id, 'xlsx')}
                    download
                    className="btn-success text-xs py-2.5 px-5"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    Download 5-Sheet Excel (.xlsx)
                  </a>
                  <a
                    href={api.ragExportUrl(result.doc_id, 'csv')}
                    download
                    className="btn-secondary text-xs py-2.5 px-5"
                  >
                    <Download className="w-4 h-4" />
                    Download CSV (.csv)
                  </a>
                  <a
                    href={api.ragExportUrl(result.doc_id, 'json')}
                    download
                    className="btn-secondary text-xs py-2.5 px-5"
                  >
                    <Download className="w-4 h-4" />
                    Download Full JSON
                  </a>
                </div>
              </div>

              {recentRuns.length > 0 && (
                <div className="glass-panel p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white">Download Past Session Reports</h3>
                  <div className="divide-y divide-slate-800/80 text-xs">
                    {recentRuns.map((run) => (
                      <div key={run.doc_id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-white">{run.filename}</span>
                          <span className="ml-2 font-mono text-slate-400">{run.total_test_cases} test cases</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <a href={api.ragExportUrl(run.doc_id, 'xlsx')} download className="btn-secondary text-xs py-1 px-2.5">
                            Excel
                          </a>
                          <a href={api.ragExportUrl(run.doc_id, 'csv')} download className="btn-secondary text-xs py-1 px-2.5">
                            CSV
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Export Excel & CSV Reports')
          ))}

        {/* ==================== TAB: SETTINGS ==================== */}
        {activeTab === 'settings' && (
          <div className="space-y-4 max-w-3xl">
            <div className="glass-panel p-5 space-y-3">
              <h2 className="text-base font-bold text-white">RAG Engine &amp; Environment Status</h2>
              <p className="text-xs text-slate-300">
                {settings?.provider_message || 'Using Built-in Deterministic + SentenceTransformers FAISS RAG Engine'}
              </p>
              <p className="text-[11px] font-mono text-slate-400">
                Security Note: API keys are stored only in server environment variables and never exposed in frontend JavaScript.
              </p>
            </div>

            {settingsMsg && (
              <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-700/60 text-xs font-mono text-emerald-300">
                {settingsMsg}
              </div>
            )}

            <form onSubmit={handleSaveSettings} className="glass-panel p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Optional Runtime Overrides</h3>
              <div>
                <label className="text-xs font-mono text-slate-300 block mb-1">GEMINI_API_KEY (Optional)</label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={settings?.has_gemini ? 'Configured on server' : 'Leave blank for built-in RAG engine'}
                  className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-mono text-slate-300 block mb-1">OPENAI_API_KEY (Optional)</label>
                <input
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  placeholder={settings?.has_openai ? 'Configured on server' : 'Leave blank for built-in RAG engine'}
                  className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button type="submit" className="btn-primary text-xs py-2 px-5">
                  Save Settings
                </button>
                {onOpenCodeTools && (
                  <button type="button" onClick={onOpenCodeTools} className="btn-secondary text-xs py-2 px-4">
                    <Wrench className="w-3.5 h-3.5 text-cyan-400" />
                    Open Pytest Sandbox &amp; Code Patch Tools
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Traceability Modal */}
      {inspectedCase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-panel w-full max-w-2xl p-6 space-y-4 border border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-xs font-mono text-cyan-400 font-bold">
                  {inspectedCase.test_case_id} &bull; {inspectedCase.test_type}
                </span>
                <h3 className="text-base font-bold text-white">{inspectedCase.test_scenario}</h3>
              </div>
              <button onClick={() => setInspectedCase(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <span className="font-mono text-slate-400 block mb-1">Requirement Reference:</span>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800 font-mono text-cyan-300">
                  {inspectedCase.requirement_id}
                </div>
              </div>
              <div>
                <span className="font-mono text-slate-400 block mb-1">Retrieved Source Context:</span>
                <div className="p-3 rounded bg-slate-950 border border-slate-800 font-mono text-slate-200 whitespace-pre-wrap">
                  {inspectedCase.source_traceability}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
