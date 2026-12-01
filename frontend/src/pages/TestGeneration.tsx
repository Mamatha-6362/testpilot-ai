import React, { useState } from 'react';
import { Project, TestCase, RagPipelineResult, RagGeneratedTestCase } from '../types';
import { api } from '../services/api';
import {
  Sparkles,
  Download,
  Filter,
  Search,
  Upload,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Database,
  FileSpreadsheet,
  RefreshCw,
  Layers,
  Eye,
  X,
  Plus,
  Minus,
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
}

const PROCESSING_STEPS = [
  'Extracting document text (PyMuPDF / OCR / DOCX / XLSX / CSV)',
  'Cleaning noise & detecting exact + semantic duplicates',
  'Generating embeddings & indexing in FAISS vector store',
  'Retrieving context & generating traceable test cases',
];

export const TestGeneration: React.FC<TestGenerationProps> = () => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState<number>(-1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RagPipelineResult | null>(null);

  // Table filters
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [inspectedCase, setInspectedCase] = useState<RagGeneratedTestCase | null>(null);
  const [showCleaningLogs, setShowCleaningLogs] = useState<boolean>(false);
  const [isAdjusting, setIsAdjusting] = useState<boolean>(false);

  const handleAdjustCount = async (action: 'increase' | 'decrease') => {
    if (!result) return;
    try {
      setIsAdjusting(true);
      const updated = await api.adjustRagRun(result.doc_id, action, 3);
      setResult(updated);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to adjust test case count.');
    } finally {
      setIsAdjusting(false);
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

  const handleGenerate = async () => {
    if (!selectedFile) {
      setErrorMsg('Please upload a software requirement document first.');
      return;
    }

    setErrorMsg(null);
    setIsProcessing(true);
    setActiveStepIdx(0);

    const timer1 = setTimeout(() => setActiveStepIdx(1), 350);
    const timer2 = setTimeout(() => setActiveStepIdx(2), 750);
    const timer3 = setTimeout(() => setActiveStepIdx(3), 1200);

    try {
      const data = await api.generateFromDocument(selectedFile);
      setResult(data);
      setCategoryFilter('all');
      setPriorityFilter('all');
      setSearchQuery('');
      setActiveStepIdx(4);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to process requirements document.');
      setActiveStepIdx(-1);
    } finally {
      clearTimeout(timer1);
      clearTimeout(timer2);
      clearTimeout(timer3);
      setIsProcessing(false);
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setResult(null);
    setErrorMsg(null);
    setActiveStepIdx(-1);
    setCategoryFilter('all');
    setPriorityFilter('all');
    setSearchQuery('');
  };

  const testCases = result?.test_cases || [];
  const filteredCases = testCases.filter((tc) => {
    if (categoryFilter !== 'all' && tc.test_type !== categoryFilter) return false;
    if (priorityFilter !== 'all' && tc.priority !== priorityFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        tc.test_case_id.toLowerCase().includes(q) ||
        tc.requirement_id.toLowerCase().includes(q) ||
        tc.test_scenario.toLowerCase().includes(q) ||
        tc.description.toLowerCase().includes(q) ||
        tc.expected_result.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const categories = result ? Object.keys(result.summary.test_cases_by_category) : [];

  return (
    <div className="space-y-6">
      {/* Header & Workflow Banner */}
      <div className="glass-panel p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-cyan-950/70 border border-cyan-800/50 text-cyan-300">
              <Database className="w-3 h-3 text-cyan-400" />
              Sentence-Transformers + FAISS RAG Architecture
            </div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">
              AI-Based Test Case Generator Using RAG
            </h1>
            <p className="text-xs text-slate-400 max-w-3xl">
              Upload your software requirement document and click <strong className="text-slate-200">Generate Test Cases</strong>. The RAG pipeline automatically extracts, cleans, embeds, indexes, and generates traceable test cases without requiring keywords or prompts.
            </p>
          </div>

          {result && (
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={api.ragExportUrl(result.doc_id, 'xlsx')}
                download
                className="btn-success text-xs py-2 px-3.5 flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Download Excel (.xlsx)
              </a>
              <a
                href={api.ragExportUrl(result.doc_id, 'csv')}
                download
                className="btn-secondary text-xs py-2 px-3.5 flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                Download CSV
              </a>
              <button
                type="button"
                onClick={handleReset}
                className="btn-secondary text-xs py-2 px-3 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Upload Another Document
              </button>
            </div>
          )}
        </div>

        {/* Visual 5-Step Workflow Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-800/80 text-[11px] font-mono">
          {[
            { num: '1', label: 'Upload Document', active: Boolean(selectedFile) || Boolean(result) },
            { num: '2', label: 'Process Requirements', active: activeStepIdx >= 1 || Boolean(result) },
            { num: '3', label: 'Generate Test Cases', active: activeStepIdx >= 3 || Boolean(result) },
            { num: '4', label: 'View Results', active: Boolean(result) },
            { num: '5', label: 'Download Test Cases', active: Boolean(result) },
          ].map((step) => (
            <div
              key={step.num}
              className={`px-3 py-2 rounded-lg border flex items-center gap-2 ${
                step.active
                  ? 'bg-cyan-950/50 border-cyan-700/60 text-cyan-300'
                  : 'bg-slate-950/60 border-slate-800 text-slate-500'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                  step.active ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {step.num}
              </span>
              <span className="truncate">{step.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Upload & Generate Card */}
      <div className="glass-panel p-6 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`lg:col-span-8 rounded-xl border-2 border-dashed p-6 flex flex-col sm:flex-row items-center justify-between gap-4 transition-all ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30'
                : 'border-slate-700/80 bg-slate-950/60 hover:border-cyan-500/50'
            }`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-cyan-950/80 border border-cyan-800/60 flex items-center justify-center shrink-0">
                <Upload className="w-6 h-6 text-cyan-400" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  {selectedFile ? selectedFile.name : 'Upload Software Requirement Document'}
                </div>
                <div className="text-xs text-slate-400">
                  {selectedFile
                    ? `Selected (${(selectedFile.size / 1024).toFixed(1)} KB) — ready to process`
                    : 'Drag and drop your file here, or click Upload Requirements'}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {['PDF (incl. Scanned OCR)', 'DOCX', 'TXT', 'CSV', 'XLSX'].map((fmt) => (
                    <span
                      key={fmt}
                      className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-900 border border-slate-700 text-slate-300"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <label className="btn-secondary text-xs py-2.5 px-4 cursor-pointer shrink-0">
              <FileText className="w-4 h-4 text-cyan-400" />
              Upload Requirements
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

          {/* Generate Action Box */}
          <div className="lg:col-span-4 flex flex-col gap-3">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isProcessing || !selectedFile}
              className="btn-primary text-sm py-3.5 px-6 w-full justify-center disabled:opacity-40"
            >
              <Sparkles className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
              {isProcessing ? 'Processing RAG Pipeline...' : 'Generate Test Cases'}
            </button>
            <p className="text-[11px] text-slate-400 text-center font-mono">
              Automatic extraction, cleaning, FAISS indexing &amp; generation — zero prompts required.
            </p>
          </div>
        </div>

        {/* Processing Status Progress */}
        {(isProcessing || activeStepIdx >= 0) && (
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
            <div className="text-xs font-mono font-bold text-cyan-400 uppercase">
              Processing Status
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {PROCESSING_STEPS.map((label, idx) => {
                const done = activeStepIdx > idx || (!isProcessing && result !== null);
                const active = isProcessing && activeStepIdx === idx;
                return (
                  <div
                    key={idx}
                    className={`flex items-center gap-2 text-xs font-mono px-2.5 py-1.5 rounded ${
                      done
                        ? 'text-emerald-300 bg-emerald-950/30'
                        : active
                        ? 'text-cyan-300 bg-cyan-950/40 animate-pulse'
                        : 'text-slate-500'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        done ? 'text-emerald-400' : active ? 'text-cyan-400' : 'text-slate-600'
                      }`}
                    />
                    <span>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-4 rounded-xl bg-rose-950/50 border border-rose-700/60 text-xs font-mono text-rose-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <strong className="block text-rose-300">Document Processing Error</strong>
              <span>{errorMsg}</span>
            </div>
          </div>
        )}
      </div>

      {/* Results & Analytics Section */}
      {result && (
        <div className="space-y-6">
          {/* Warnings (e.g. Scanned PDF OCR applied) */}
          {result.warnings && result.warnings.length > 0 && (
            <div className="p-3 rounded-xl bg-cyan-950/40 border border-cyan-800/50 text-xs font-mono text-cyan-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>{result.warnings.join(' ')}</span>
            </div>
          )}

          {/* Summary Metrics Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-panel p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Requirements Identified</span>
                <Layers className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-2xl font-extrabold text-white">
                {result.summary.total_requirements_identified}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                {result.summary.cleaning_stats.exact_duplicates_removed +
                  result.summary.cleaning_stats.semantic_duplicates_removed}{' '}
                duplicates &amp; {result.summary.cleaning_stats.noise_removed} noise lines cleaned
              </div>
            </div>

            <div className="glass-panel p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Test Cases Generated</span>
                <Sparkles className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-extrabold text-emerald-400">
                {result.summary.total_test_cases_generated}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                100% deduplicated &amp; traceable
              </div>
            </div>

            <div className="glass-panel p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Insufficient Information</span>
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-extrabold text-amber-400">
                {result.summary.insufficient_info_count}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                Flagged for clarification (no hallucination)
              </div>
            </div>

            <div className="glass-panel p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>RAG Vector Index</span>
                <Database className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-sm font-bold text-white truncate">
                {result.vector_store}
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {result.encoder_backend}
              </div>
            </div>
          </div>

          {/* Test Cases by Category + Cleaning Details */}
          <div className="glass-panel p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">Test Cases by Category</h2>
              <button
                type="button"
                onClick={() => setShowCleaningLogs((v) => !v)}
                className="text-xs font-mono text-cyan-400 hover:text-cyan-300"
              >
                {showCleaningLogs ? 'Hide Cleaning Logs' : `View Cleaning Logs (${result.cleaning_logs.length})`}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(result.summary.test_cases_by_category).map(([cat, count]) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                    categoryFilter === cat
                      ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                      : 'bg-slate-900/80 text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {cat}: <strong className="text-white">{count}</strong>
                </button>
              ))}
            </div>

            {showCleaningLogs && (
              <div className="mt-3 p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-400 max-h-48 overflow-y-auto space-y-1">
                {result.cleaning_logs.length === 0 ? (
                  <div>All extracted requirement lines were clean and valid.</div>
                ) : (
                  result.cleaning_logs.map((log, i) => <div key={i}>• {log}</div>)
                )}
              </div>
            )}
          </div>

          {/* Requirements with Insufficient Information */}
          {result.insufficient_requirements.length > 0 && (
            <div className="glass-panel p-5 space-y-3 border border-amber-700/50 bg-amber-950/10">
              <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                Requirements with Insufficient / Ambiguous Information ({result.insufficient_requirements.length})
              </div>
              <div className="space-y-2">
                {result.insufficient_requirements.map((item) => (
                  <div
                    key={item.req_id}
                    className="p-3 rounded-lg bg-slate-950/80 border border-amber-800/40 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-amber-300 font-bold">{item.req_id}</span>
                      <span className="text-slate-400 text-[11px]">{item.source_reference}</span>
                    </div>
                    <div className="text-slate-200">{item.requirement_text}</div>
                    <div className="text-amber-400/90 font-mono text-[11px]">
                      Missing Info: {item.reason}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 glass-panel p-3">
            <div className="flex items-center gap-2 flex-1 max-w-md bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
              <Search className="w-4 h-4 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by ID, requirement, scenario, or expected result..."
                className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Filter className="w-3.5 h-3.5" />
                <span>Category:</span>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
                >
                  <option value="all">All Categories</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Priority:</span>
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
                >
                  <option value="all">All</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>

              <span className="text-xs font-mono text-slate-400">
                Showing {filteredCases.length} of {testCases.length}
              </span>
            </div>
          </div>

          {/* Generated Test Cases Structured Table */}
          <div className="glass-panel overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-white">
                Generated Test Cases ({filteredCases.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAdjustCount('decrease')}
                  disabled={isAdjusting || testCases.length <= 1}
                  className="btn-danger text-xs py-1.5 px-3 disabled:opacity-40"
                >
                  <Minus className="w-3.5 h-3.5" />
                  Decrease
                </button>
                <button
                  type="button"
                  onClick={() => handleAdjustCount('increase')}
                  disabled={isAdjusting || testCases.length >= 60}
                  className="btn-success text-xs py-1.5 px-3 disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Increase
                </button>
                <a
                  href={api.ragExportUrl(result.doc_id, 'xlsx')}
                  download
                  className="btn-primary text-xs py-1.5 px-3"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel (.xlsx)
                </a>
                <a
                  href={api.ragExportUrl(result.doc_id, 'csv')}
                  download
                  className="btn-secondary text-xs py-1.5 px-3"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV (.csv)
                </a>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-900/90 text-slate-300 font-mono text-[11px] border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-3 whitespace-nowrap">Test Case ID</th>
                    <th className="py-3 px-3 whitespace-nowrap">Requirement ID / Source</th>
                    <th className="py-3 px-3 min-w-[200px]">Test Scenario</th>
                    <th className="py-3 px-3 min-w-[220px]">Description</th>
                    <th className="py-3 px-3 min-w-[160px]">Preconditions</th>
                    <th className="py-3 px-3 min-w-[220px]">Test Steps</th>
                    <th className="py-3 px-3 min-w-[160px]">Test Data</th>
                    <th className="py-3 px-3 min-w-[210px]">Expected Result</th>
                    <th className="py-3 px-3 whitespace-nowrap">Test Type</th>
                    <th className="py-3 px-3 whitespace-nowrap">Priority</th>
                    <th className="py-3 px-3 whitespace-nowrap">Trace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredCases.map((tc) => (
                    <tr
                      key={tc.test_case_id}
                      className={`hover:bg-slate-900/50 align-top ${
                        tc.needs_clarification ? 'bg-amber-950/10' : ''
                      }`}
                    >
                      <td className="py-3 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">
                        {tc.test_case_id}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                        {tc.requirement_id}
                      </td>
                      <td className="py-3 px-3 font-semibold text-white">
                        {tc.test_scenario}
                      </td>
                      <td className="py-3 px-3 text-slate-300">{tc.description}</td>
                      <td className="py-3 px-3 text-slate-400">{tc.preconditions}</td>
                      <td className="py-3 px-3 text-slate-300 whitespace-pre-line font-mono text-[11px]">
                        {tc.test_steps}
                      </td>
                      <td className="py-3 px-3 text-sky-300 font-mono text-[11px]">
                        {tc.test_data}
                      </td>
                      <td
                        className={`py-3 px-3 ${
                          tc.needs_clarification ? 'text-amber-300 font-medium' : 'text-emerald-300'
                        }`}
                      >
                        {tc.expected_result}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold ${
                            tc.test_type === 'Positive' || tc.test_type === 'Functional'
                              ? 'badge-glow-cyan'
                              : tc.test_type === 'Negative' || tc.test_type === 'Exception Handling'
                              ? 'badge-glow-rose'
                              : tc.test_type === 'Boundary Value'
                              ? 'badge-glow-amber'
                              : 'badge-glow-emerald'
                          }`}
                        >
                          {tc.test_type}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap font-mono font-bold text-slate-200">
                        {tc.priority}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setInspectedCase(tc)}
                          className="text-cyan-400 hover:text-cyan-300 p-1"
                          title="Inspect source traceability"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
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
              <button
                onClick={() => setInspectedCase(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <span className="font-mono text-slate-400 block mb-1">Requirement Source Reference:</span>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800 font-mono text-cyan-300">
                  {inspectedCase.requirement_id}
                </div>
              </div>
              <div>
                <span className="font-mono text-slate-400 block mb-1">Retrieved RAG Traceability Context:</span>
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
