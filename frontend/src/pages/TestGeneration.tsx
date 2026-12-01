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
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
}

export const TestGeneration: React.FC<TestGenerationProps> = () => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RagPipelineResult | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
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

  const handleGenerate = async () => {
    if (!selectedFile) {
      setErrorMsg('Please upload a requirement document first.');
      return;
    }

    setErrorMsg(null);
    setIsProcessing(true);
    setStatusText('Extracting, cleaning, indexing in FAISS & generating test cases...');

    try {
      const data = await api.generateFromDocument(selectedFile);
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

  const handleAdjust = async (payload: { action?: 'increase' | 'decrease'; delta?: number; command?: string }) => {
    if (!result) return;
    try {
      setIsAdjusting(true);
      setErrorMsg(null);
      const updated = await api.adjustRagRun(result.doc_id, payload);
      setResult(updated);
      if (payload.command) setAdjustInput('');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update test cases.');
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

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* 1. Simple Upload Input Card */}
      <div className="glass-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white">
              AI-Based Test Case Generator Using RAG
            </h1>
            <p className="text-xs text-slate-400">
              Upload your requirements document (PDF, DOCX, TXT, CSV, XLSX) and click Generate.
            </p>
          </div>
          {result && (
            <button
              type="button"
              onClick={handleReset}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              New Upload
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`md:col-span-8 rounded-xl border-2 border-dashed p-5 flex flex-wrap items-center justify-between gap-4 transition-all ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30'
                : 'border-slate-700 bg-slate-950/60 hover:border-cyan-500/50'
            }`}
          >
            <div className="flex items-center gap-3">
              <Upload className="w-6 h-6 text-cyan-400 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">
                  {selectedFile ? selectedFile.name : 'Drop or choose requirements file'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(1)} KB ready`
                    : 'Supports PDF (incl. Scanned OCR), DOCX, DOC, TXT, CSV, XLSX'}
                </div>
              </div>
            </div>

            <label className="btn-secondary text-xs py-2 px-4 cursor-pointer shrink-0">
              <FileText className="w-3.5 h-3.5 text-cyan-400" />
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

          <div className="md:col-span-4">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isProcessing || !selectedFile}
              className="btn-primary text-sm py-3.5 px-5 w-full justify-center disabled:opacity-40"
            >
              <Sparkles className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
              {isProcessing ? 'Generating...' : 'Generate Test Cases'}
            </button>
          </div>
        </div>

        {statusText && (
          <div className="p-3 rounded-lg bg-cyan-950/40 border border-cyan-800/50 text-xs font-mono text-cyan-300 flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
            <span>{statusText}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-700/60 text-xs font-mono text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* 2. Simple Output & Test Cases Section */}
      {result && (
        <div className="space-y-4">
          {/* Summary + Increase / Decrease + Download Bar */}
          <div className="glass-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Counts */}
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                  Requirements: <strong className="text-white">{result.summary.total_requirements_identified}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-800/60 text-emerald-300">
                  Test Cases: <strong className="text-white">{result.summary.total_test_cases_generated}</strong>
                </span>
                {result.insufficient_requirements.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowClarifications((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-amber-950/50 border border-amber-800/50 text-amber-300 flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Clarifications: {result.insufficient_requirements.length}
                  </button>
                )}
              </div>

              {/* Quick Increase / Decrease & Downloads */}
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

                <span className="h-5 w-px bg-slate-800 mx-1 hidden sm:inline-block" />

                <a
                  href={api.ragExportUrl(result.doc_id, 'xlsx')}
                  download
                  className="btn-primary text-xs py-1.5 px-3"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </a>
                <a
                  href={api.ragExportUrl(result.doc_id, 'csv')}
                  download
                  className="btn-secondary text-xs py-1.5 px-3"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </a>
              </div>
            </div>

            {/* Simple Ask-to-Adjust Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (adjustInput.trim()) handleAdjust({ command: adjustInput.trim() });
              }}
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80"
            >
              <input
                type="text"
                value={adjustInput}
                onChange={(e) => setAdjustInput(e.target.value)}
                placeholder="Type here if you want to increase or decrease testcases (e.g. 'increase', 'add 5', 'decrease', 'reduce to 4')..."
                className="flex-1 min-w-[220px] p-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none font-mono"
              />
              <button
                type="submit"
                disabled={isAdjusting || !adjustInput.trim()}
                className="btn-primary text-xs py-2 px-4 disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                {isAdjusting ? 'Updating...' : 'Apply'}
              </button>
            </form>

            {/* Category filter pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2.5 py-1 rounded text-[11px] font-mono border ${
                  categoryFilter === 'all'
                    ? 'bg-cyan-950 text-cyan-300 border-cyan-600'
                    : 'bg-slate-900 text-slate-400 border-slate-800'
                }`}
              >
                All ({testCases.length})
              </button>
              {Object.entries(result.summary.test_cases_by_category).map(([cat, count]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono border ${
                    categoryFilter === cat
                      ? 'bg-cyan-950 text-cyan-300 border-cyan-600'
                      : 'bg-slate-900 text-slate-400 border-slate-800'
                  }`}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>
          </div>

          {/* Optional Clarifications Panel */}
          {showClarifications && result.insufficient_requirements.length > 0 && (
            <div className="glass-panel p-4 space-y-2 border border-amber-700/50">
              <div className="text-xs font-bold text-amber-300">
                Requirements Needing Clarification
              </div>
              {result.insufficient_requirements.map((item) => (
                <div key={item.req_id} className="p-2.5 rounded bg-slate-950 border border-slate-800 text-xs">
                  <span className="font-mono text-amber-300 font-bold">{item.req_id}:</span>{' '}
                  <span className="text-slate-200">{item.requirement_text}</span>
                  <div className="text-[11px] font-mono text-amber-400 mt-0.5">{item.reason}</div>
                </div>
              ))}
            </div>
          )}

          {/* Generated Test Cases Table */}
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
                    <th className="py-3 px-3 whitespace-nowrap">Source</th>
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
                          title="View source traceability"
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
              <button onClick={() => setInspectedCase(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <span className="font-mono text-slate-400 block mb-1">Requirement Source:</span>
                <div className="p-2.5 rounded bg-slate-950 border border-slate-800 font-mono text-cyan-300">
                  {inspectedCase.requirement_id}
                </div>
              </div>
              <div>
                <span className="font-mono text-slate-400 block mb-1">Source Traceability:</span>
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
