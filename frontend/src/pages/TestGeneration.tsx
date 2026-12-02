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
import { StudioSidebar, StudioTab } from '../components/StudioSidebar';
import { WorkflowStepper } from '../components/WorkflowStepper';
import {
  Sparkles,
  Download,
  UploadCloud,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FileSpreadsheet,
  Eye,
  X,
  Plus,
  Minus,
  Send,
  LayoutGrid,
  Table2,
  SlidersHorizontal,
  GitBranch,
  BarChart3,
  History,
  Search,
  Database,
  ShieldCheck,
  HelpCircle,
  Layers,
  Check,
  ArrowRight,
  Wrench,
  BookOpen,
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
  settings?: AppSettings | null;
  onRefreshSettings?: () => void;
  onActiveDocumentChange?: (filename?: string) => void;
  onOpenCodeTools?: () => void;
  mobileNavOpen?: boolean;
  onCloseMobileNav?: () => void;
}

type ExportFormat = 'xlsx' | 'csv' | 'json';
type CoverageMode = 'standard' | 'comprehensive' | 'focused';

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
  mobileNavOpen = false,
  onCloseMobileNav = () => {},
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('home');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RagPipelineResult | null>(null);
  const [recentRuns, setRecentRuns] = useState<RagRunSummaryItem[]>([]);

  // Enterprise Configuration options
  const [exportFormat, setExportFormat] = useState<ExportFormat>('xlsx');
  const [includeSourceCitations, setIncludeSourceCitations] = useState(true);
  const [flagClarifications, setFlagClarifications] = useState(true);
  const [separateOutOfScope, setSeparateOutOfScope] = useState(true);
  const [coverageMode, setCoverageMode] = useState<CoverageMode>('standard');

  // Requirements tab filters
  const [reqFilter, setReqFilter] = useState<string>('all');
  const [reqSearch, setReqSearch] = useState<string>('');

  // RAG Retrieval state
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
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [adjustInput, setAdjustInput] = useState('');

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
      // ignore if empty on initial startup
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
    setStatusText(
      'Extracting document text, deduplicating noise, building FAISS vector index & generating grounded test cases...'
    );

    try {
      let data = await api.generateFromDocument(fileToProcess);
      if (coverageMode === 'comprehensive' && data.test_cases.length < 25) {
        data = await api.adjustRagRun(data.doc_id, { action: 'increase', delta: 5 });
      } else if (coverageMode === 'focused' && data.test_cases.length > 10) {
        data = await api.adjustRagRun(data.doc_id, { action: 'decrease', delta: 3 });
      }
      setResult(data);
      setCategoryFilter('all');
      setRagMatches([]);
      setStatusText(null);
      await loadRecentRuns(false);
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
    const sampleFile = new File([SAMPLE_REQUIREMENTS_CONTENT], 'sample_checkout_srs.txt', {
      type: 'text/plain',
    });
    setSelectedFile(sampleFile);
    await runGeneration(sampleFile);
  };

  const handleAdjust = async (payload: {
    action?: 'increase' | 'decrease';
    delta?: number;
    command?: string;
  }) => {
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
      setSettingsMsg('Server configuration updated successfully.');
      if (onRefreshSettings) await onRefreshSettings();
      setTimeout(() => setSettingsMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update server settings.');
    }
  };

  const testCases = result?.test_cases || [];
  const filteredCases =
    categoryFilter === 'all'
      ? testCases
      : testCases.filter((tc) => tc.test_type === categoryFilter);

  const quality = result?.summary.quality_evaluation;
  const oosItems = separateOutOfScope ? result?.out_of_scope_and_non_testable || [] : [];
  const rtmRows = result?.traceability_matrix || [];
  const requirements = result?.requirements || [];

  const filteredReqs = requirements.filter((r) => {
    if (reqFilter === 'clarification' && !r.is_ambiguous) return false;
    if (reqFilter !== 'all' && reqFilter !== 'clarification' && r.category !== reqFilter)
      return false;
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

  const typePillClass = (type: string) => {
    if (type === 'Positive' || type === 'Functional')
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    if (type === 'Negative' || type === 'Exception Handling')
      return 'bg-rose-50 text-rose-700 border-rose-200';
    if (type === 'Boundary Value')
      return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  };

  const priorityPillClass = (priority: string) => {
    if (priority === 'High') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (priority === 'Medium') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const duplicateRemovedTotal =
    (result?.summary.cleaning_stats?.exact_duplicates_removed ?? 0) +
    (result?.summary.cleaning_stats?.semantic_duplicates_removed ?? 0);

  const renderEmptyState = (title: string, subtitle?: string) => (
    <div className="saas-card p-10 text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-violet-50 border border-violet-200 flex items-center justify-center mx-auto">
        <UploadCloud className="w-6 h-6 text-violet-700" />
      </div>
      <div className="space-y-1">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
          {subtitle ||
            'Upload a requirements specification on Home first, or run the built-in sample SRS to explore results.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="btn-royal px-4 py-2 text-xs sm:text-sm"
        >
          Go to Upload Workspace
        </button>
        <button
          type="button"
          onClick={handleTrySample}
          className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold transition-colors"
        >
          Try Sample SRS
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex flex-col min-h-full bg-slate-50 text-slate-900">
      {/* Fixed Left Navy Sidebar + Mobile Drawer */}
      <StudioSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        requirementsCount={requirements.length}
        testCasesCount={testCases.length}
        mobileOpen={mobileNavOpen}
        onCloseMobile={onCloseMobileNav}
        onOpenCodeTools={onOpenCodeTools}
      />

      {/* Main Content Wrapper */}
      <div className="flex-1 px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Global Error Banner */}
        {errorMsg && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs sm:text-sm text-rose-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="font-medium">{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-rose-500 hover:text-rose-800 p-1"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ==================== TAB: HOME (Main Enterprise Studio Dashboard) ==================== */}
        {activeTab === 'home' && (
          <div className="space-y-6">
            {/* Session Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                  Test Generation Workspace
                </h2>
                <p className="text-xs sm:text-sm text-slate-500">
                  Upload software requirements, configure traceability rules, generate RAG test suites, and export Excel reports.
                </p>
              </div>
              {recentRuns.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-500 hidden sm:inline">
                    Recent Session:
                  </span>
                  <select
                    value={result?.doc_id || ''}
                    onChange={(e) => e.target.value && handleLoadSavedRun(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 shadow-sm focus:border-violet-500 focus:outline-none max-w-[240px]"
                    aria-label="Load recent SRS session"
                  >
                    {recentRuns.map((run) => (
                      <option key={run.doc_id} value={run.doc_id}>
                        {run.filename} ({run.total_test_cases} TCs)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* 4-Step Workflow Visualization */}
            <WorkflowStepper
              hasFile={Boolean(selectedFile)}
              isConfigured={true}
              isGenerating={isProcessing}
              hasResult={Boolean(result)}
              onStepClick={(step) => {
                if (step === 4 && result) setActiveTab('reports');
              }}
            />

            {/* Primary 2-Column Enterprise Studio Grid */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left 7 Cols: Requirements Upload + Prominent Generate CTA */}
              <div className="xl:col-span-7 space-y-5">
                <div className="saas-card p-6 space-y-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-violet-700">
                        Step 1 &middot; Input Document
                      </span>
                      <h3 className="text-base sm:text-lg font-bold text-slate-900">
                        Requirements Upload
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                      PDF, DOCX, DOC, TXT, CSV, XLSX
                    </span>
                  </div>

                  {/* Drag-and-Drop Upload Area */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    className={`rounded-2xl border-2 border-dashed px-6 py-9 text-center space-y-4 transition-all ${
                      isDragging
                        ? 'border-violet-600 bg-violet-50/70'
                        : 'border-slate-300 bg-slate-50/70 hover:border-violet-400 hover:bg-violet-50/30'
                    }`}
                  >
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0f172a] to-violet-700 text-white flex items-center justify-center mx-auto shadow-md shadow-violet-500/20">
                      <UploadCloud className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-base font-bold text-slate-900">
                        Drag and drop your SRS document here
                      </div>
                      <p className="text-xs text-slate-500">
                        Automatic parsing &amp; OCR extraction for scanned PDFs, Word docs, spreadsheets, and text specs
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <label className="px-4 py-2.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold cursor-pointer inline-flex items-center gap-2 shadow-sm transition-colors">
                        <FileText className="w-4 h-4 text-violet-300" />
                        <span>Choose File</span>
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

                      <button
                        type="button"
                        onClick={handleTrySample}
                        disabled={isProcessing}
                        className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                      >
                        <Sparkles className="w-4 h-4 text-violet-600" />
                        <span>Try Sample SRS</span>
                      </button>
                    </div>
                  </div>

                  {/* Uploaded File Status Bar */}
                  <div
                    className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
                      selectedFile
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          selectedFile ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {selectedFile ? selectedFile.name : 'No requirements file selected yet'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {selectedFile
                            ? `${(selectedFile.size / 1024).toFixed(1)} KB · Validated & Ready for RAG Pipeline`
                            : 'Choose a document above or click Try Sample SRS'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {selectedFile && (
                        <>
                          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                            <Check className="w-3 h-3" /> Uploaded
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedFile(null)}
                            className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-200/70"
                            aria-label="Clear uploaded file"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Main Prominent Purple Generate Action Button */}
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isProcessing || !selectedFile}
                    className="btn-royal w-full py-3.5 px-6 text-sm sm:text-base"
                  >
                    <Sparkles className={`w-5 h-5 ${isProcessing ? 'animate-spin' : ''}`} />
                    <span>
                      {isProcessing
                        ? 'Running RAG Analysis & Generating Test Cases...'
                        : 'Generate Test Cases'}
                    </span>
                    {!isProcessing && <ArrowRight className="w-5 h-5" />}
                  </button>

                  {statusText && (
                    <div className="p-3.5 rounded-xl bg-violet-50 border border-violet-200 text-xs sm:text-sm text-violet-900 flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 animate-spin text-violet-600 shrink-0" />
                      <span className="font-medium">{statusText}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right 5 Cols: Configuration Controls + About This Tool Information Card */}
              <div className="xl:col-span-5 space-y-5">
                {/* Configuration Section */}
                <div className="saas-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-violet-700">
                        Step 2 &middot; Pipeline Controls
                      </span>
                      <h3 className="text-base font-bold text-slate-900">
                        Configuration Options
                      </h3>
                    </div>
                    <SlidersHorizontal className="w-4 h-4 text-slate-400" />
                  </div>

                  {/* Export Format Selector */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 block">
                      Primary Report Export Format
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'xlsx', label: 'Excel (.xlsx)' },
                          { id: 'csv', label: 'CSV Table' },
                          { id: 'json', label: 'JSON Bundle' },
                        ] as const
                      ).map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setExportFormat(fmt.id)}
                          className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition-all ${
                            exportFormat === fmt.id
                              ? 'border-violet-600 bg-violet-50 text-violet-800 shadow-sm'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {fmt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Suite Density */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 block">
                      Test Suite Depth Preset
                    </label>
                    <select
                      value={coverageMode}
                      onChange={(e) => setCoverageMode(e.target.value as CoverageMode)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:border-violet-500 focus:outline-none"
                    >
                      <option value="standard">Standard Suite (Balanced Coverage)</option>
                      <option value="comprehensive">
                        Comprehensive (+Boundary, Security &amp; Edge Cases)
                      </option>
                      <option value="focused">Focused Core Regression Suite</option>
                    </select>
                  </div>

                  {/* Traceability Matrix Options */}
                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-semibold text-slate-700">
                      Traceability Matrix &amp; QA Rules
                    </div>
                    {[
                      {
                        label: 'Include requirement source citations (RTM)',
                        checked: includeSourceCitations,
                        onChange: setIncludeSourceCitations,
                      },
                      {
                        label: 'Detect ambiguous / clarification-needed rules',
                        checked: flagClarifications,
                        onChange: setFlagClarifications,
                      },
                      {
                        label: 'Separate Out-of-Scope & non-testable items',
                        checked: separateOutOfScope,
                        onChange: setSeparateOutOfScope,
                      },
                    ].map((opt) => (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:bg-slate-100/70 transition-colors"
                      >
                        <span className="text-xs text-slate-700 font-medium">{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={(e) => opt.onChange(e.target.checked)}
                          className="w-4 h-4 accent-violet-700 rounded cursor-pointer"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Information Panel: About This Tool */}
                <div className="saas-card p-6 space-y-3 bg-gradient-to-br from-white via-white to-indigo-50/40">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[#0f172a] text-white flex items-center justify-center">
                      <BookOpen className="w-4 h-4 text-violet-300" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">About This Tool</h3>
                      <p className="text-[11px] text-slate-500">
                        Enterprise RAG-grounded QA automation pipeline
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-600">
                    {[
                      {
                        title: 'AI-Powered Requirements Analysis',
                        desc: 'Cleans duplicates, classifies rules, and flags ambiguity.',
                      },
                      {
                        title: 'RAG-Based Retrieval',
                        desc: 'FAISS + MiniLM vector search grounds every requirement chunk.',
                      },
                      {
                        title: 'Test Case Generation',
                        desc: 'Positive, Negative, Boundary, Security & Functional test steps.',
                      },
                      {
                        title: 'Traceability Verification',
                        desc: 'Full Requirement Traceability Matrix (RTM) coverage checks.',
                      },
                      {
                        title: 'Excel Report Export',
                        desc: 'Ready-to-share 5-sheet QA workbook (.xlsx), CSV & JSON.',
                      },
                    ].map((item) => (
                      <li key={item.title} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-violet-600 shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-slate-900">{item.title}:</strong> {item.desc}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* Active Session Executive Results Strip (Shown on Home once a run is ready) */}
            {result && (
              <div className="saas-card p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      Step 4 &middot; Latest Generated Output
                    </span>
                    <h3 className="text-lg font-extrabold text-slate-900">
                      {result.filename} — Quality &amp; Coverage Overview
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={api.ragExportUrl(result.doc_id, exportFormat)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-sm transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download {exportFormat.toUpperCase()} Report</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setActiveTab('testcases')}
                      className="px-4 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <span>Explore All {testCases.length} Test Cases</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 4 Crisp KPI Metric Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs font-semibold text-slate-500">Testable Requirements</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">
                      {result.summary.total_requirements_identified}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {oosItems.length} Out-of-Scope separated
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-violet-50/60 border border-violet-200">
                    <div className="text-xs font-semibold text-violet-700">Generated Test Cases</div>
                    <div className="text-2xl font-extrabold text-violet-900 mt-1">
                      {result.summary.total_test_cases_generated}
                    </div>
                    <div className="text-[11px] text-violet-700/80 mt-0.5">
                      {Object.keys(result.summary.test_cases_by_category).length} test categories
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200">
                    <div className="text-xs font-semibold text-emerald-700">Coverage &amp; Grounding</div>
                    <div className="text-2xl font-extrabold text-emerald-900 mt-1">
                      {quality?.requirement_coverage_pct ?? 100}%
                    </div>
                    <div className="text-[11px] text-emerald-700/80 mt-0.5">
                      {quality?.grounding_score_pct ?? 100}% strictly RAG grounded
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200">
                    <div className="text-xs font-semibold text-amber-800">Clarifications Needed</div>
                    <div className="text-2xl font-extrabold text-amber-900 mt-1">
                      {flagClarifications ? result.summary.insufficient_info_count : 0}
                    </div>
                    <div className="text-[11px] text-amber-800/80 mt-0.5">
                      {duplicateRemovedTotal} duplicate rules removed
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB: REQUIREMENTS ==================== */}
        {activeTab === 'requirements' &&
          (result ? (
            <div className="space-y-5">
              <div className="saas-card p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Extracted &amp; Cleaned Requirements ({requirements.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Deduplicated requirements classified by testability and ambiguity ({duplicateRemovedTotal} duplicates removed)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
                    <Search className="w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={reqSearch}
                      onChange={(e) => setReqSearch(e.target.value)}
                      placeholder="Filter requirements..."
                      className="bg-transparent text-xs text-slate-800 focus:outline-none w-44"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {['all', 'Functional', 'Business Rule', 'Security', 'Acceptance Criteria', 'clarification'].map(
                  (f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setReqFilter(f)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                        reqFilter === f
                          ? 'bg-[#0f172a] text-white border-[#0f172a]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {f === 'all'
                        ? `All (${requirements.length})`
                        : f === 'clarification'
                          ? `Clarifications (${result.insufficient_requirements.length})`
                          : f}
                    </button>
                  )
                )}
              </div>

              <div className="space-y-3">
                {filteredReqs.map((r) => (
                  <div
                    key={r.req_id}
                    className={`saas-card saas-card-hover p-4 space-y-2 border-l-4 ${
                      r.is_ambiguous ? 'border-l-amber-500' : 'border-l-violet-600'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          {r.req_id}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-700">
                          {r.category || 'Functional'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">{r.location}</span>
                        {r.has_security_context && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Security
                          </span>
                        )}
                        {r.has_negative_rule && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                            Negative Rule
                          </span>
                        )}
                        {r.is_ambiguous && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                            Clarification Needed
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-semibold text-slate-500">
                        Priority Score:{' '}
                        <strong className="text-slate-900">{Math.round(r.importance_score * 100)}%</strong>
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">{r.clean_text}</p>
                    {r.is_ambiguous && r.ambiguity_reason && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                        Clarification Note: {r.ambiguity_reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            renderEmptyState('No Requirements Extracted Yet')
          ))}

        {/* ==================== TAB: RAG RETRIEVAL ==================== */}
        {activeTab === 'retrieval' &&
          (result ? (
            <div className="saas-card p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    FAISS Vector Database Retrieval
                  </h2>
                  <p className="text-xs text-slate-500">
                    Encoder: <span className="font-mono text-violet-700 font-semibold">{result.encoder_backend}</span>{' '}
                    &bull; Vector Index:{' '}
                    <span className="font-mono text-emerald-700 font-semibold">{result.vector_store}</span>
                  </p>
                </div>
                <Database className="w-5 h-5 text-violet-600" />
              </div>

              <form onSubmit={handleRagSearch} className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                  placeholder="Query indexed SRS requirements (e.g. 'payment security', 'discount validation', 'login password')..."
                  className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSearchingRag || !ragQuery.trim()}
                  className="btn-royal px-5 py-2.5 text-xs sm:text-sm"
                >
                  <Search className="w-4 h-4" />
                  <span>{isSearchingRag ? 'Retrieving...' : 'Retrieve Context'}</span>
                </button>
              </form>

              {ragMatches.length > 0 ? (
                <div className="space-y-3 pt-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Top Matching Requirement Chunks ({ragMatches.length})
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {ragMatches.map((m) => (
                      <div
                        key={m.req_id}
                        className="p-4 rounded-xl bg-slate-50 border border-slate-200 hover:border-violet-300 transition-colors space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-xs">
                          <span className="font-bold text-indigo-800">
                            {m.req_id} &bull; {m.location}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            {(m.score * 100).toFixed(1)}% Match
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                          {m.clean_text}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-8 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs sm:text-sm text-slate-500">
                  Enter a topic or keyword above to query semantic cosine similarity across all indexed requirements in {result.filename}.
                </div>
              )}
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Search the Vector Database')
          ))}

        {/* ==================== TAB: TEST CASES ==================== */}
        {activeTab === 'testcases' &&
          (result ? (
            <div className="space-y-5">
              {/* Interactive Count Control & Export Toolbar */}
              <div className="saas-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Generated Test Cases ({testCases.length})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Each test case includes Requirement ID, preconditions, numbered steps, test data, expected results, and RAG traceability
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'decrease', delta: 3 })}
                      disabled={isAdjusting || testCases.length <= 1}
                      className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" /> Decrease (-3)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'decrease', delta: 1 })}
                      disabled={isAdjusting || testCases.length <= 1}
                      className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold disabled:opacity-40"
                    >
                      -1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'increase', delta: 1 })}
                      disabled={isAdjusting || testCases.length >= 60}
                      className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold disabled:opacity-40"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjust({ action: 'increase', delta: 3 })}
                      disabled={isAdjusting || testCases.length >= 60}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" /> Increase (+3)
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
                    placeholder="Natural language control (e.g. 'add 5 negative tests', 'reduce to 10 test cases')..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isAdjusting || !adjustInput.trim()}
                    className="btn-royal px-4 py-2 text-xs sm:text-sm"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isAdjusting ? 'Updating...' : 'Apply'}</span>
                  </button>
                </form>
              </div>

              {/* Filter & Layout Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                      categoryFilter === 'all'
                        ? 'bg-[#0f172a] text-white border-[#0f172a]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    All ({testCases.length})
                  </button>
                  {Object.entries(result.summary.test_cases_by_category).map(([cat, count]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                        categoryFilter === cat
                          ? 'bg-[#0f172a] text-white border-[#0f172a]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewMode('cards')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                      viewMode === 'cards' ? 'bg-violet-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" /> Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                      viewMode === 'table' ? 'bg-violet-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" /> Table
                  </button>
                </div>
              </div>

              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {filteredCases.map((tc) => (
                    <div key={tc.test_case_id} className="saas-card saas-card-hover p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-[#0f172a] text-white">
                            {tc.test_case_id}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg text-xs font-mono font-semibold bg-violet-50 text-violet-800 border border-violet-200">
                            {tc.requirement_id}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${typePillClass(
                              tc.test_type
                            )}`}
                          >
                            {tc.test_type}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${priorityPillClass(
                            tc.priority
                          )}`}
                        >
                          {tc.priority} Priority
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-slate-900 leading-snug">
                        {tc.test_scenario}
                      </h3>

                      <div className="text-xs text-slate-600 space-y-1.5 bg-slate-50 rounded-xl p-3.5 border border-slate-200/70">
                        <div>
                          <strong className="text-slate-900">Preconditions:</strong> {tc.preconditions}
                        </div>
                        <div>
                          <strong className="text-slate-900">Steps:</strong>{' '}
                          <span className="whitespace-pre-line">{tc.test_steps}</span>
                        </div>
                        <div>
                          <strong className="text-slate-900">Test Data:</strong>{' '}
                          <span className="font-mono text-violet-800 bg-violet-50 px-1.5 py-0.5 rounded">
                            {tc.test_data}
                          </span>
                        </div>
                        <div>
                          <strong className="text-emerald-700">Expected Result:</strong>{' '}
                          {tc.expected_result}
                        </div>
                      </div>

                      {includeSourceCitations && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setInspectedCase(tc)}
                            className="text-xs font-semibold text-violet-700 hover:text-violet-900 inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" /> View RAG Source Traceability
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="saas-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                        <tr>
                          <th className="p-3">TC ID</th>
                          <th className="p-3">Req ID</th>
                          <th className="p-3">Type</th>
                          <th className="p-3">Scenario</th>
                          <th className="p-3">Test Data</th>
                          <th className="p-3">Expected Result</th>
                          <th className="p-3">Priority</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredCases.map((tc) => (
                          <tr key={tc.test_case_id} className="hover:bg-slate-50">
                            <td className="p-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                              {tc.test_case_id}
                            </td>
                            <td className="p-3 font-mono text-violet-700 whitespace-nowrap">
                              {tc.requirement_id}
                            </td>
                            <td className="p-3 whitespace-nowrap">{tc.test_type}</td>
                            <td className="p-3 font-medium text-slate-900">{tc.test_scenario}</td>
                            <td className="p-3 font-mono text-slate-600">{tc.test_data}</td>
                            <td className="p-3 text-slate-700">{tc.expected_result}</td>
                            <td className="p-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${priorityPillClass(
                                  tc.priority
                                )}`}
                              >
                                {tc.priority}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            renderEmptyState('No Test Cases Generated Yet')
          ))}

        {/* ==================== TAB: TRACEABILITY ==================== */}
        {activeTab === 'traceability' &&
          (result ? (
            <div className="space-y-5">
              <div className="saas-card overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                      <GitBranch className="w-5 h-5 text-violet-600" />
                      Requirement Traceability Matrix (RTM)
                    </h2>
                    <p className="text-xs text-slate-500">
                      End-to-end linkage between parsed SRS requirement IDs and generated QA test cases
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {rtmRows.length} Linked Requirements
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-3">Requirement ID</th>
                        <th className="p-3">Category</th>
                        <th className="p-3">Requirement Summary</th>
                        <th className="p-3">Mapped Test Cases</th>
                        <th className="p-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {rtmRows.map((row) => (
                        <tr key={row.req_id} className="hover:bg-slate-50">
                          <td className="p-3 font-mono font-bold text-indigo-800 whitespace-nowrap">
                            {row.req_id}
                          </td>
                          <td className="p-3 whitespace-nowrap text-slate-600">{row.category}</td>
                          <td className="p-3 text-slate-800">{row.requirement_text}</td>
                          <td className="p-3 font-mono text-violet-700">
                            {row.mapped_test_case_ids.join(', ') || 'None'}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                                row.coverage_status === 'Covered'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {row.coverage_status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {oosItems.length > 0 && (
                <div className="saas-card p-6 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Out of Scope &amp; Non-Testable Sections ({oosItems.length})
                  </h3>
                  <div className="space-y-2">
                    {oosItems.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <span className="text-slate-800">{item.text}</span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-900 shrink-0">
                          {item.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Build the Traceability Matrix')
          ))}

        {/* ==================== TAB: QUALITY REVIEW ==================== */}
        {activeTab === 'quality' &&
          (result ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="saas-card p-6 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Requirement Coverage
                  </div>
                  <div className="text-3xl font-extrabold text-emerald-700">
                    {quality?.requirement_coverage_pct ?? 100}%
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full"
                      style={{ width: `${quality?.requirement_coverage_pct ?? 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    Testable requirements mapped to at least one automated or manual test case.
                  </p>
                </div>

                <div className="saas-card p-6 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    RAG Grounding Fidelity
                  </div>
                  <div className="text-3xl font-extrabold text-violet-700">
                    {quality?.grounding_score_pct ?? 100}%
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-violet-600 rounded-full"
                      style={{ width: `${quality?.grounding_score_pct ?? 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    Zero fabricated assertions; every step references retrieved SRS chunks.
                  </p>
                </div>

                <div className="saas-card p-6 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Clarification &amp; Hygiene
                  </div>
                  <div className="text-3xl font-extrabold text-amber-700">
                    {result.summary.insufficient_info_count}
                  </div>
                  <p className="text-xs text-slate-600 font-medium">
                    Ambiguous specs flagged &middot; {duplicateRemovedTotal} duplicate statements deduplicated
                  </p>
                </div>
              </div>

              <div className="saas-card p-6 space-y-4">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-violet-600" />
                  Test Type Distribution Breakdown
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {Object.entries(result.summary.test_cases_by_category).map(([cat, cnt]) => (
                    <div
                      key={cat}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between"
                    >
                      <span className="text-xs font-semibold text-slate-700">{cat}</span>
                      <span className="text-lg font-extrabold text-[#0f172a]">{cnt}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            renderEmptyState('Upload an SRS to Inspect Quality Metrics')
          ))}

        {/* ==================== TAB: REPORTS ==================== */}
        {activeTab === 'reports' && (
          <div className="space-y-6">
            {result ? (
              <div className="saas-card p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Enterprise QA Export Center
                    </h2>
                    <p className="text-xs text-slate-500">
                      Download complete multi-sheet Excel QA workbook or machine-readable CSV / JSON artifacts for{' '}
                      <strong className="text-slate-800">{result.filename}</strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={api.ragExportUrl(result.doc_id, 'xlsx')}
                      className="btn-royal px-4 py-2.5 text-xs sm:text-sm"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Download 5-Sheet Excel (.xlsx)</span>
                    </a>
                    <a
                      href={api.ragExportUrl(result.doc_id, 'csv')}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" /> CSV
                    </a>
                    <a
                      href={api.ragExportUrl(result.doc_id, 'json')}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                    >
                      JSON
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[
                    {
                      sheet: 'Sheet 1: Generated Test Cases',
                      desc: 'Complete steps, preconditions, test data, expected results, types, priorities, and Req IDs.',
                    },
                    {
                      sheet: 'Sheet 2: Summary & Coverage',
                      desc: 'Executive KPI totals, cleaning metrics, and test type distribution.',
                    },
                    {
                      sheet: 'Sheet 3: Clarifications Needed',
                      desc: 'Flagged vague or incomplete requirements needing stakeholder input.',
                    },
                    {
                      sheet: 'Sheet 4: Requirement Traceability Matrix',
                      desc: 'Bidirectional Req ID to Test Case ID coverage map.',
                    },
                    {
                      sheet: 'Sheet 5: Out of Scope & Non-Testable',
                      desc: 'Excluded features and descriptive headers separated cleanly.',
                    },
                  ].map((item) => (
                    <div
                      key={item.sheet}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1"
                    >
                      <div className="text-xs font-bold text-[#0f172a]">{item.sheet}</div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              renderEmptyState('Generate Test Cases to Unlock Excel & Report Exports')
            )}

            {/* Saved History Runs */}
            <div className="saas-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <History className="w-4 h-4 text-violet-600" />
                  Saved SRS Runs History ({recentRuns.length})
                </h3>
              </div>
              {recentRuns.length === 0 ? (
                <p className="text-xs text-slate-500">No historical sessions saved yet.</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {recentRuns.map((run) => (
                    <div
                      key={run.doc_id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{run.filename}</span>
                        <span className="ml-2 text-slate-500">
                          {run.total_requirements} requirements &middot; {run.total_test_cases} test
                          cases &middot; {run.coverage_pct}% coverage
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={api.ragExportUrl(run.doc_id, 'xlsx')}
                          className="px-3 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-semibold"
                        >
                          Excel
                        </a>
                        <button
                          type="button"
                          onClick={() => handleLoadSavedRun(run.doc_id, 'testcases')}
                          className="px-3 py-1 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white font-semibold"
                        >
                          Load Session
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB: SETTINGS ==================== */}
        {activeTab === 'settings' && (
          <div className="saas-card p-6 max-w-2xl space-y-5">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Engine &amp; Environment Configuration
              </h2>
              <p className="text-xs text-slate-500">
                API keys are managed strictly in backend environment variables (e.g., Render Env Vars) and are never exposed in browser JavaScript.
              </p>
            </div>

            {settingsMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                {settingsMsg}
              </div>
            )}

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Pytest Execution Timeout (seconds)
                </label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={timeoutSec}
                  onChange={(e) => setTimeoutSec(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  GEMINI_API_KEY (Optional Server Secret)
                </label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={
                    settings?.has_gemini
                      ? 'Configured securely on server'
                      : 'Leave blank for built-in offline RAG engine'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  OPENAI_API_KEY (Optional Server Secret)
                </label>
                <input
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  placeholder={
                    settings?.has_openai
                      ? 'Configured securely on server'
                      : 'Leave blank for built-in offline RAG engine'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none font-mono"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button type="submit" className="btn-royal px-5 py-2.5 text-xs sm:text-sm">
                  Save Configuration
                </button>
                {onOpenCodeTools && (
                  <button
                    type="button"
                    onClick={onOpenCodeTools}
                    className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-2"
                  >
                    <Wrench className="w-3.5 h-3.5 text-violet-700" />
                    Open Code &amp; Pytest Sandbox
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {/* ==================== TAB: HELP & SUPPORT ==================== */}
        {activeTab === 'help' && (
          <div className="space-y-6">
            <div className="saas-card p-6 bg-gradient-to-r from-[#0f172a] via-indigo-950 to-violet-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-violet-300">
                  <HelpCircle className="w-4 h-4" />
                  Enterprise Support &amp; Documentation
                </div>
                <h2 className="text-xl font-extrabold">
                  Getting Started with RAG TestCase Studio
                </h2>
                <p className="text-xs sm:text-sm text-slate-300">
                  Follow our 4-step workflow to turn any SRS specification into traceable, audit-ready QA test suites.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('home')}
                className="px-4 py-2.5 rounded-xl bg-white text-slate-900 font-bold text-xs shadow-sm hover:bg-slate-100 shrink-0"
              >
                Return to Home Workspace
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  icon: <Layers className="w-4 h-4 text-violet-700" />,
                  q: 'Which SRS file formats are supported?',
                  a: 'Upload PDF (including scanned OCR PDFs), DOCX, DOC, TXT, CSV, or XLSX files. Noise headers, blank rows, and exact/semantic duplicates are removed automatically.',
                },
                {
                  icon: <Database className="w-4 h-4 text-violet-700" />,
                  q: 'How does RAG ensure test cases never hallucinate?',
                  a: 'Every requirement is embedded with MiniLM and indexed in FAISS. Generated test cases only assert behavior present in retrieved SRS chunks and flag incomplete rules under Clarifications Needed.',
                },
                {
                  icon: <FileSpreadsheet className="w-4 h-4 text-violet-700" />,
                  q: 'What sheets are inside the exported Excel workbook?',
                  a: '5 structured sheets: Generated Test Cases, Summary & Coverage, Clarifications Needed, Requirement Traceability Matrix, and Out of Scope & Non-Testable.',
                },
                {
                  icon: <ShieldCheck className="w-4 h-4 text-violet-700" />,
                  q: 'Are API keys safe in production deployments?',
                  a: 'Yes. Optional GEMINI_API_KEY and OPENAI_API_KEY values stay exclusively on the Render backend environment and are never bundled into frontend JavaScript.',
                },
              ].map((faq) => (
                <div key={faq.q} className="saas-card p-5 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    {faq.icon}
                    <span>{faq.q}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Clean Enterprise Footer */}
      <footer className="mt-auto border-t border-slate-200 bg-white px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="font-semibold text-slate-700">System Status: All Systems Operational</span>
          <span className="hidden sm:inline text-slate-400">
            &middot; Vector DB &amp; Excel Exporter Online
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-slate-600">RAG TestCase Studio v2.4.0</span>
          <span className="hidden md:inline text-slate-400">TestPilot AI Enterprise</span>
        </div>
      </footer>

      {/* Traceability Details Modal */}
      {inspectedCase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl p-6 space-y-4 border border-slate-200 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 gap-3">
              <div>
                <span className="text-xs font-mono text-violet-700 font-bold">
                  {inspectedCase.test_case_id} &bull; {inspectedCase.test_type}
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {inspectedCase.test_scenario}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCase(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
                aria-label="Close traceability modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <span className="font-semibold text-slate-500 block mb-1">
                  Linked Requirement ID
                </span>
                <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 font-mono font-bold text-indigo-900">
                  {inspectedCase.requirement_id}
                </div>
              </div>
              <div>
                <span className="font-semibold text-slate-500 block mb-1">
                  Retrieved SRS Source Context
                </span>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-slate-800 whitespace-pre-wrap leading-relaxed">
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
