import React, { useState } from 'react';
import { Project, TestCase, RagPipelineResult, RagGeneratedTestCase } from '../types';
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
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
}

const SAMPLE_REQUIREMENTS_CONTENT = `Software Requirements Specification - E-Commerce Checkout
1. Users must authenticate with a valid email and password before accessing checkout.
2. Password length must be between 8 and 24 characters.
3. Discount codes must apply a percentage between 0 and 100.
4. System must reject negative item quantities or discount percentages above 100 with a clear error message.
5. Order confirmation email must be triggered automatically after successful payment.
6. Checkout page should load fast and look user-friendly.
`;

export const TestGeneration: React.FC<TestGenerationProps> = () => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RagPipelineResult | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [inspectedCase, setInspectedCase] = useState<RagGeneratedTestCase | null>(null);
  const [showClarifications, setShowClarifications] = useState<boolean>(false);
  const [isAdjusting, setIsAdjusting] = useState<boolean>(false);
  const [adjustInput, setAdjustInput] = useState<string>('');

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
    setStatusText('Reading document, cleaning requirements, indexing with FAISS & generating test cases...');

    try {
      const data = await api.generateFromDocument(fileToProcess);
      setResult(data);
      setCategoryFilter('all');
      setShowClarifications(false);
      setStatusText(null);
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
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to adjust test cases.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setResult(null);
    setErrorMsg(null);
    setStatusText(null);
    setCategoryFilter('all');
    setAdjustInput('');
  };

  const testCases = result?.test_cases || [];
  const filteredCases =
    categoryFilter === 'all'
      ? testCases
      : testCases.filter((tc) => tc.test_type === categoryFilter);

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

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Hero & Simple 3-Step Flow */}
      <div className="glass-panel p-6 md:p-7 relative overflow-hidden">
        <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              Upload Requirements. Get Ready-to-Use Test Cases.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Drop your requirements document in any format — our RAG engine cleans, extracts, and creates traceable test cases automatically. Increase or decrease test cases anytime.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0">
            <span className="px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-cyan-300">
              1. Upload File
            </span>
            <span className="text-slate-600">&rarr;</span>
            <span className="px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-sky-300">
              2. Generate
            </span>
            <span className="text-slate-600">&rarr;</span>
            <span className="px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-emerald-300">
              3. Adjust &amp; Export
            </span>
          </div>
        </div>
      </div>

      {/* Upload Input Card */}
      <div className="glass-panel p-6 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Drag & Drop Box */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`lg:col-span-8 rounded-2xl border-2 border-dashed p-6 flex flex-col sm:flex-row items-center justify-between gap-4 transition-all ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30 scale-[1.01]'
                : selectedFile
                ? 'border-emerald-500/50 bg-emerald-950/10'
                : 'border-slate-700/80 bg-slate-950/60 hover:border-cyan-500/60'
            }`}
          >
            <div className="flex items-center gap-4">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                  selectedFile
                    ? 'bg-emerald-950/70 border-emerald-700/50 text-emerald-400'
                    : 'bg-cyan-950/70 border-cyan-800/50 text-cyan-400'
                }`}
              >
                {selectedFile ? <CheckCircle2 className="w-6 h-6" /> : <Upload className="w-6 h-6" />}
              </div>

              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  {selectedFile ? selectedFile.name : 'Drag & drop your requirements file here'}
                </div>
                <div className="text-xs text-slate-400">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(1)} KB selected — ready to generate`
                    : 'Supported: PDF (incl. Scanned OCR), DOCX, DOC, TXT, CSV, XLSX'}
                </div>
                {!selectedFile && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {['PDF', 'Scanned OCR', 'DOCX', 'TXT', 'CSV', 'XLSX'].map((fmt) => (
                      <span
                        key={fmt}
                        className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-slate-900 border border-slate-800 text-slate-300"
                      >
                        {fmt}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <label className="btn-secondary text-xs py-2.5 px-4 cursor-pointer shrink-0">
              <FileText className="w-4 h-4 text-cyan-400" />
              {selectedFile ? 'Change File' : 'Choose File'}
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
          </div>

          {/* Primary Actions */}
          <div className="lg:col-span-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isProcessing || !selectedFile}
              className="btn-primary text-sm py-3.5 px-6 w-full justify-center rounded-xl disabled:opacity-40"
            >
              <Sparkles className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
              {isProcessing ? 'Generating Test Cases...' : 'Generate Test Cases'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTrySample}
                disabled={isProcessing}
                className="btn-secondary text-xs py-2 px-3 flex-1 justify-center"
              >
                Try Sample File
              </button>
              {result && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="btn-secondary text-xs py-2 px-3 justify-center"
                  title="Clear and start fresh"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Status / Error Feedback */}
        {statusText && (
          <div className="p-3.5 rounded-xl bg-cyan-950/40 border border-cyan-800/50 text-xs font-mono text-cyan-300 flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
            <span>{statusText}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-700/60 text-xs font-mono text-rose-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Output Area */}
      {result && (
        <div className="space-y-5">
          {/* 4 Clean Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-panel p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-400">Requirements Found</div>
                <div className="text-2xl font-extrabold text-white mt-0.5">
                  {result.summary.total_requirements_identified}
                </div>
                <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{result.filename}</div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-cyan-950/70 border border-cyan-800/40 flex items-center justify-center">
                <Layers className="w-5 h-5 text-cyan-400" />
              </div>
            </div>

            <div className="glass-panel p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-400">Test Cases Ready</div>
                <div className="text-2xl font-extrabold text-emerald-400 mt-0.5">
                  {result.summary.total_test_cases_generated}
                </div>
                <div className="text-[11px] text-slate-500">Traceable &amp; deduplicated</div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-950/70 border border-emerald-800/40 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              </div>
            </div>

            <div className="glass-panel p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-400">Categories Covered</div>
                <div className="text-2xl font-extrabold text-sky-400 mt-0.5">
                  {Object.keys(result.summary.test_cases_by_category).length}
                </div>
                <div className="text-[11px] text-slate-500">
                  {result.insufficient_requirements.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowClarifications((v) => !v)}
                      className="text-amber-400 hover:underline flex items-center gap-1"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      {result.insufficient_requirements.length} need clarification
                    </button>
                  ) : (
                    'All requirements clear'
                  )}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-sky-950/70 border border-sky-800/40 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-sky-400" />
              </div>
            </div>

            <div className="glass-panel p-4 flex flex-col justify-between gap-2">
              <div className="text-xs text-slate-400">Download Test Cases</div>
              <div className="flex items-center gap-2">
                <a
                  href={api.ragExportUrl(result.doc_id, 'xlsx')}
                  download
                  className="btn-success text-xs py-2 px-3 flex-1 justify-center"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </a>
                <a
                  href={api.ragExportUrl(result.doc_id, 'csv')}
                  download
                  className="btn-secondary text-xs py-2 px-3 flex-1 justify-center"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </a>
              </div>
            </div>
          </div>

          {/* Increase / Decrease Controls Card */}
          <div className="glass-panel p-5 space-y-3 border border-cyan-900/40">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
                <span className="text-sm font-bold text-white">
                  Adjust Number of Test Cases
                </span>
                <span className="text-xs text-slate-400">
                  (Currently {testCases.length})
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
                className="flex-1 min-w-[220px] p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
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

          {/* Clarifications Alert (Collapsible) */}
          {showClarifications && result.insufficient_requirements.length > 0 && (
            <div className="glass-panel p-5 space-y-2.5 border border-amber-700/50 bg-amber-950/10">
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  Requirements Needing Clarification ({result.insufficient_requirements.length})
                </div>
                <button
                  type="button"
                  onClick={() => setShowClarifications(false)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Hide
                </button>
              </div>
              {result.insufficient_requirements.map((item) => (
                <div key={item.req_id} className="p-3 rounded-xl bg-slate-950/80 border border-amber-800/40 text-xs space-y-1">
                  <div className="font-mono text-amber-300 font-bold">
                    {item.req_id} &bull; {item.source_reference}
                  </div>
                  <div className="text-slate-200">{item.requirement_text}</div>
                  <div className="text-amber-400/90 text-[11px]">{item.reason}</div>
                </div>
              ))}
            </div>
          )}

          {/* Filter Pills + Card/Table View Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  categoryFilter === 'all'
                    ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                    : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                All ({testCases.length})
              </button>
              {Object.entries(result.summary.test_cases_by_category).map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    categoryFilter === cat
                      ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                      : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>

            {/* View Toggle */}
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-1 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`px-3 py-1 rounded-md flex items-center gap-1.5 transition-colors ${
                  viewMode === 'cards' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-3 py-1 rounded-md flex items-center gap-1.5 transition-colors ${
                  viewMode === 'table' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Table
              </button>
            </div>
          </div>

          {/* Cards View (Easy to Read Default) */}
          {viewMode === 'cards' ? (
            <div className="grid grid-cols-1 gap-4">
              {filteredCases.map((tc) => (
                <div
                  key={tc.test_case_id}
                  className={`glass-panel p-5 space-y-3 border transition-colors ${
                    tc.needs_clarification
                      ? 'border-amber-700/50 bg-amber-950/5'
                      : 'border-slate-800 hover:border-cyan-500/40'
                  }`}
                >
                  {/* Top Badges & Title */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-cyan-950/90 text-cyan-300 border border-cyan-700/50">
                          {tc.test_case_id}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-[11px] font-mono font-bold uppercase ${badgeStyleForType(
                            tc.test_type
                          )}`}
                        >
                          {tc.test_type}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border ${priorityBadge(
                            tc.priority
                          )}`}
                        >
                          {tc.priority} Priority
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {tc.requirement_id}
                        </span>
                      </div>

                      <h3 className="text-base font-bold text-white leading-snug">
                        {tc.test_scenario}
                      </h3>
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

                  {/* Clean 3-Column Details */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                      <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">
                        Test Steps
                      </div>
                      <div className="text-xs text-slate-200 whitespace-pre-line leading-relaxed">
                        {tc.test_steps}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                      <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">
                        Test Data &amp; Preconditions
                      </div>
                      <div className="text-xs text-sky-300 font-mono">{tc.test_data}</div>
                      <div className="text-[11px] text-slate-400 pt-1">{tc.preconditions}</div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                      <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold">
                        Expected Result
                      </div>
                      <div
                        className={`text-xs leading-relaxed ${
                          tc.needs_clarification ? 'text-amber-300 font-medium' : 'text-emerald-300'
                        }`}
                      >
                        {tc.expected_result}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Table View (Spreadsheet Mode) */
            <div className="glass-panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-900/90 text-slate-300 font-mono text-[11px] border-b border-slate-800">
                    <tr>
                      <th className="py-3 px-3 whitespace-nowrap">ID</th>
                      <th className="py-3 px-3 whitespace-nowrap">Requirement</th>
                      <th className="py-3 px-3 min-w-[190px]">Test Scenario</th>
                      <th className="py-3 px-3 min-w-[200px]">Description</th>
                      <th className="py-3 px-3 min-w-[150px]">Preconditions</th>
                      <th className="py-3 px-3 min-w-[200px]">Test Steps</th>
                      <th className="py-3 px-3 min-w-[150px]">Test Data</th>
                      <th className="py-3 px-3 min-w-[190px]">Expected Result</th>
                      <th className="py-3 px-3 whitespace-nowrap">Type</th>
                      <th className="py-3 px-3 whitespace-nowrap">Priority</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredCases.map((tc) => (
                      <tr key={tc.test_case_id} className="hover:bg-slate-900/50 align-top">
                        <td className="py-3 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">
                          {tc.test_case_id}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {tc.requirement_id}
                        </td>
                        <td className="py-3 px-3 font-semibold text-white">{tc.test_scenario}</td>
                        <td className="py-3 px-3 text-slate-300">{tc.description}</td>
                        <td className="py-3 px-3 text-slate-400">{tc.preconditions}</td>
                        <td className="py-3 px-3 text-slate-300 whitespace-pre-line font-mono text-[11px]">
                          {tc.test_steps}
                        </td>
                        <td className="py-3 px-3 text-sky-300 font-mono text-[11px]">{tc.test_data}</td>
                        <td
                          className={`py-3 px-3 ${
                            tc.needs_clarification ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {tc.expected_result}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold ${badgeStyleForType(
                              tc.test_type
                            )}`}
                          >
                            {tc.test_type}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono font-bold text-slate-200">
                          {tc.priority}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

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
