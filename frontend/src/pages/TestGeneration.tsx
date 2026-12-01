import React, { useState, useEffect } from 'react';
import { Project, TestCase, Requirement } from '../types';
import { api } from '../services/api';
import {
  Sparkles,
  Download,
  Filter,
  Copy,
  ChevronDown,
  ChevronUp,
  Link as LinkIcon,
  Search,
  Upload,
  FileText,
  Plus,
  Minus,
  Send,
  Trash2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';

interface TestGenerationProps {
  activeProject: Project | null;
  tests: TestCase[];
  onRefreshTests: () => void;
}

export const TestGeneration: React.FC<TestGenerationProps> = ({
  activeProject,
  tests,
  onRefreshTests,
}) => {
  const [selectedTypes, setSelectedTypes] = useState<string[]>([
    'positive',
    'boundary',
    'exception',
    'negative',
    'regression',
  ]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUploadingReq, setIsUploadingReq] = useState(false);
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Requirements upload & extracted preview
  const [reqText, setReqText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFormat, setUploadedFormat] = useState<string | null>(null);
  const [savedReqs, setSavedReqs] = useState<Requirement[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [targetCount, setTargetCount] = useState<number>(6);

  // Ask to increase / decrease command input
  const [adjustCommand, setAdjustCommand] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (activeProject) {
      loadRequirements(activeProject.id);
    }
  }, [activeProject]);

  useEffect(() => {
    if (tests.length > 0) {
      setTargetCount(tests.length);
    }
  }, [tests.length]);

  const loadRequirements = async (projectId: string) => {
    try {
      const reqs = await api.getRequirements(projectId);
      setSavedReqs(reqs || []);
    } catch (err) {
      console.error('Failed to load requirements', err);
    }
  };

  const showBanner = (type: 'success' | 'error', text: string) => {
    setStatusBanner({ type, text });
    setTimeout(() => setStatusBanner(null), 6000);
  };

  const toggleType = (t: string) => {
    setSelectedTypes((prev) =>
      prev.includes(t) ? prev.filter((item) => item !== t) : [...prev, t]
    );
  };

  const processRequirementUpload = async (file?: File | null, pastedText?: string) => {
    if (!activeProject) {
      showBanner('error', 'Please select or create a project first.');
      return;
    }
    if (!file && !(pastedText && pastedText.trim())) {
      showBanner('error', 'Please choose a requirements file (PDF, DOC, DOCX, TXT, etc.) or paste requirements.');
      return;
    }

    try {
      setIsUploadingReq(true);
      const res = await api.uploadRequirements(activeProject.id, {
        file: file || null,
        requirementsText: pastedText || '',
        replaceExisting: true,
        autoGenerate: true,
        targetCount,
        types: selectedTypes,
      });

      setUploadedFileName(res.filename);
      setUploadedFormat(res.format);
      setReqText(res.extracted_text);
      await loadRequirements(activeProject.id);
      await onRefreshTests();
      showBanner(
        'success',
        `Loaded "${res.filename}" (${res.format.toUpperCase()}, ${res.line_count} lines) and generated ${res.test_cases.length} test cases!`
      );
    } catch (err: any) {
      showBanner('error', `Upload failed: ${err.message}`);
    } finally {
      setIsUploadingReq(false);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processRequirementUpload(file, reqText);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processRequirementUpload(file, reqText);
    }
  };

  const handleGenerate = async () => {
    if (!activeProject) {
      showBanner('error', 'Please select or load a project first.');
      return;
    }
    try {
      setIsGenerating(true);
      if (reqText.trim() && savedReqs.length === 0) {
        await processRequirementUpload(null, reqText);
        return;
      }
      const generated = await api.generateTests(activeProject.id, selectedTypes, targetCount);
      await onRefreshTests();
      showBanner('success', `Generated ${generated.length} test cases.`);
    } catch (err: any) {
      showBanner('error', `Generation failed: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleQuickAdjust = async (action: 'increase' | 'decrease', delta: number) => {
    if (!activeProject) return;
    try {
      setIsAdjusting(true);
      const res = await api.adjustTests(activeProject.id, {
        action,
        delta,
        types: selectedTypes,
      });
      setTargetCount(res.new_count);
      await onRefreshTests();
      showBanner('success', res.message);
    } catch (err: any) {
      showBanner('error', `Adjustment failed: ${err.message}`);
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleCommandAdjust = async (e?: React.FormEvent, presetCommand?: string) => {
    if (e) e.preventDefault();
    if (!activeProject) return;
    const cmd = (presetCommand ?? adjustCommand).trim();
    if (!cmd) return;

    try {
      setIsAdjusting(true);
      const res = await api.adjustTests(activeProject.id, {
        command: cmd,
        types: selectedTypes,
      });
      setTargetCount(res.new_count);
      if (!presetCommand) setAdjustCommand('');
      await onRefreshTests();
      showBanner('success', res.message);
    } catch (err: any) {
      showBanner('error', `Adjustment failed: ${err.message}`);
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleDeleteSingleTest = async (testId: string) => {
    if (!activeProject) return;
    try {
      await api.deleteTest(activeProject.id, testId);
      await onRefreshTests();
    } catch (err: any) {
      showBanner('error', `Failed to remove test case: ${err.message}`);
    }
  };

  const handleCopyCode = (id: string, code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filteredTests = tests.filter((t) => {
    if (typeFilter !== 'all' && t.type !== typeFilter) return false;
    if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.objective.toLowerCase().includes(q) ||
        t.test_uid.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      {statusBanner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-mono flex items-center gap-2 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
              : 'bg-rose-950/60 border-rose-700/60 text-rose-300'
          }`}
        >
          {statusBanner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* 1. Any-Format Requirements Upload & Generator Panel */}
      <div className="glass-panel p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-cyan-400" />
              Requirements Upload &amp; Test Case Generator
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Upload project requirements in <strong className="text-slate-200">any format</strong> (PDF, DOC, DOCX, TXT, MD, CSV, JSON, RTF, HTML, XML) or paste text below to generate test cases immediately.
            </p>
          </div>

          {activeProject && tests.length > 0 && (
            <div className="flex items-center gap-2">
              <a
                href={api.exportUrl(activeProject.id, 'json')}
                download
                className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> JSON
              </a>
              <a
                href={api.exportUrl(activeProject.id, 'csv')}
                download
                className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </a>
              <a
                href={api.exportUrl(activeProject.id, 'pytest')}
                download
                className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Pytest (.py)
              </a>
            </div>
          )}
        </div>

        {/* Drag & Drop File Upload + Text Input Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* File Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`lg:col-span-5 rounded-xl border-2 border-dashed p-5 flex flex-col items-center justify-center text-center transition-all ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30'
                : 'border-slate-700/80 bg-slate-950/60 hover:border-cyan-500/50'
            }`}
          >
            <Upload className="w-8 h-8 text-cyan-400 mb-2" />
            <div className="text-sm font-semibold text-white">
              {isUploadingReq ? 'Parsing Requirements & Generating...' : 'Drop Requirements File Here'}
            </div>
            <p className="text-[11px] text-slate-400 mt-1 mb-3">
              Supports PDF, DOC, DOCX, TXT, MD, CSV, JSON, RTF, HTML, XML &amp; more
            </p>
            <label className="btn-primary text-xs py-2 px-4 cursor-pointer">
              <FileText className="w-3.5 h-3.5" />
              {isUploadingReq ? 'Uploading...' : 'Choose Any Requirement File'}
              <input
                type="file"
                onChange={handleFileInput}
                disabled={isUploadingReq || !activeProject}
                className="hidden"
              />
            </label>
            {uploadedFileName && (
              <div className="mt-3 px-2.5 py-1 rounded bg-cyan-950/70 border border-cyan-800/60 text-[11px] font-mono text-cyan-300">
                Active File: {uploadedFileName} ({uploadedFormat?.toUpperCase()})
              </div>
            )}
          </div>

          {/* Paste / Extracted Requirements Preview */}
          <div className="lg:col-span-7 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
              <span>Requirements Text (or extracted preview from uploaded file):</span>
              {savedReqs.length > 0 && !reqText && (
                <button
                  type="button"
                  onClick={() => setReqText(savedReqs.map((r) => r.content).join('\n\n'))}
                  className="text-cyan-400 hover:text-cyan-300 underline"
                >
                  Load saved requirements ({savedReqs.length})
                </button>
              )}
            </div>
            <textarea
              value={reqText}
              onChange={(e) => setReqText(e.target.value)}
              placeholder="Paste project requirements here OR upload any .pdf / .doc / .docx / .txt / .csv / .json file on the left..."
              className="w-full h-36 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none font-mono leading-relaxed"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                <span>Initial Count:</span>
                <button
                  type="button"
                  onClick={() => setTargetCount((c) => Math.max(1, c - 1))}
                  className="px-2 py-1 rounded bg-slate-900 border border-slate-700 hover:border-cyan-500"
                >
                  -
                </button>
                <span className="w-8 text-center font-bold text-cyan-400">{targetCount}</span>
                <button
                  type="button"
                  onClick={() => setTargetCount((c) => Math.min(50, c + 1))}
                  className="px-2 py-1 rounded bg-slate-900 border border-slate-700 hover:border-cyan-500"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  reqText.trim()
                    ? processRequirementUpload(null, reqText)
                    : handleGenerate()
                }
                disabled={isGenerating || isUploadingReq || !activeProject}
                className="btn-primary text-xs py-2 px-5"
              >
                <Sparkles className={`w-3.5 h-3.5 ${isGenerating || isUploadingReq ? 'animate-spin' : ''}`} />
                {isGenerating || isUploadingReq ? 'Generating Test Cases...' : 'Generate Test Cases'}
              </button>
            </div>
          </div>
        </div>

        {/* Test Type Selectors */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
          <span className="text-xs text-slate-400 mr-2 font-mono">Categories:</span>
          {[
            { id: 'positive', label: 'Positive' },
            { id: 'boundary', label: 'Boundary' },
            { id: 'negative', label: 'Negative' },
            { id: 'exception', label: 'Exception' },
            { id: 'regression', label: 'Regression' },
          ].map((cat) => {
            const isChecked = selectedTypes.includes(cat.id);
            return (
              <button
                key={cat.id}
                onClick={() => toggleType(cat.id)}
                className={`px-3 py-1 rounded-lg text-xs font-mono transition-all flex items-center gap-1.5 ${
                  isChecked
                    ? 'bg-cyan-950/80 text-cyan-300 border border-cyan-700/60'
                    : 'bg-slate-900/60 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isChecked ? 'bg-cyan-400' : 'bg-slate-600'
                  }`}
                />
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Output Control Bar: Increase / Decrease Test Cases */}
      <div className="glass-panel p-4 space-y-3 border border-cyan-900/50">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-bold text-white">Output Test Cases</span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-700/60">
              {tests.length} Total
            </span>
          </div>

          {/* Direct +/- Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleQuickAdjust('decrease', 3)}
              disabled={isAdjusting || tests.length <= 1 || !activeProject}
              className="btn-danger text-xs py-1.5 px-3 disabled:opacity-40"
              title="Decrease test cases by 3"
            >
              <Minus className="w-3.5 h-3.5" />
              Decrease (-3)
            </button>
            <button
              type="button"
              onClick={() => handleQuickAdjust('decrease', 1)}
              disabled={isAdjusting || tests.length <= 1 || !activeProject}
              className="btn-secondary text-xs py-1.5 px-2.5 disabled:opacity-40"
              title="Decrease test cases by 1"
            >
              -1
            </button>
            <button
              type="button"
              onClick={() => handleQuickAdjust('increase', 1)}
              disabled={isAdjusting || tests.length >= 50 || !activeProject}
              className="btn-secondary text-xs py-1.5 px-2.5 disabled:opacity-40"
              title="Increase test cases by 1"
            >
              +1
            </button>
            <button
              type="button"
              onClick={() => handleQuickAdjust('increase', 3)}
              disabled={isAdjusting || tests.length >= 50 || !activeProject}
              className="btn-success text-xs py-1.5 px-3 disabled:opacity-40"
              title="Increase test cases by 3"
            >
              <Plus className="w-3.5 h-3.5" />
              Increase (+3)
            </button>
          </div>
        </div>

        {/* Natural-Language Ask Input */}
        <form onSubmit={(e) => handleCommandAdjust(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={adjustCommand}
            onChange={(e) => setAdjustCommand(e.target.value)}
            placeholder="Ask to adjust output (e.g. 'increase the testcases', 'increase by 5', 'decrease the testcases', 'reduce to 4')..."
            className="flex-1 min-w-[240px] p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none font-mono"
          />
          <button
            type="submit"
            disabled={isAdjusting || !adjustCommand.trim() || !activeProject}
            className="btn-primary text-xs py-2 px-4 disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" />
            {isAdjusting ? 'Updating...' : 'Apply'}
          </button>
          <button
            type="button"
            onClick={() => handleCommandAdjust(undefined, 'increase the testcases')}
            disabled={isAdjusting || !activeProject}
            className="btn-secondary text-xs py-2 px-3"
          >
            &ldquo;Increase&rdquo;
          </button>
          <button
            type="button"
            onClick={() => handleCommandAdjust(undefined, 'decrease the testcases')}
            disabled={isAdjusting || tests.length <= 1 || !activeProject}
            className="btn-secondary text-xs py-2 px-3"
          >
            &ldquo;Decrease&rdquo;
          </button>
        </form>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 glass-panel p-3">
        <div className="flex items-center gap-2 flex-1 max-w-sm bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
          <Search className="w-4 h-4 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search generated tests..."
            className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
          />
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Filter className="w-3.5 h-3.5" />
            <span>Type:</span>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="positive">Positive</option>
              <option value="boundary">Boundary</option>
              <option value="negative">Negative</option>
              <option value="exception">Exception</option>
              <option value="regression">Regression</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span>Priority:</span>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
            >
              <option value="all">All Priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <span className="text-xs text-slate-500 font-mono">
            Showing {filteredTests.length} of {tests.length}
          </span>
        </div>
      </div>

      {/* 3. Test Cases Output List */}
      {tests.length === 0 ? (
        <div className="p-12 text-center text-slate-500 font-mono text-xs glass-panel">
          Upload any requirements file (.pdf, .doc, .docx, .txt, etc.) or click "Generate Test Cases" above to view test cases here.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTests.map((test) => {
            const isExpanded = expandedTestId === test.id;
            return (
              <div
                key={test.id}
                className="glass-panel p-5 space-y-3 border border-slate-800 hover:border-slate-700 transition-colors"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-cyan-950/80 text-cyan-400 border border-cyan-800/60">
                        {test.test_uid}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold ${
                          test.type === 'positive'
                            ? 'badge-glow-cyan'
                            : test.type === 'exception'
                            ? 'badge-glow-rose'
                            : test.type === 'boundary'
                            ? 'badge-glow-amber'
                            : 'badge-glow-emerald'
                        }`}
                      >
                        {test.type}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 uppercase">
                        Priority: <strong className="text-slate-300">{test.priority}</strong>
                      </span>
                      <span className="text-[10px] font-mono text-emerald-400">
                        Confidence: {Math.round(test.confidence * 100)}%
                      </span>
                    </div>

                    <h3 className="text-sm font-bold text-white tracking-tight">{test.title}</h3>
                    <p className="text-xs text-slate-400">{test.objective}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleDeleteSingleTest(test.id)}
                      className="text-slate-500 hover:text-rose-400 p-1.5 rounded hover:bg-rose-950/30 transition-colors"
                      title="Delete test case"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setExpandedTestId(isExpanded ? null : test.id)}
                      className="btn-secondary text-xs py-1 px-2.5 flex items-center gap-1"
                    >
                      {isExpanded ? (
                        <>
                          Less <ChevronUp className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <>
                          Details <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Expected Result & Steps */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-950/60 p-3 rounded-lg border border-slate-800/60">
                  <div>
                    <span className="text-slate-500 font-mono block mb-1">Expected Outcome:</span>
                    <span className="text-slate-200 font-mono">{test.expected_result}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-mono block mb-1">Test Steps:</span>
                    <span className="text-slate-300 whitespace-pre-line">{test.steps || test.preconditions || 'Standard execution'}</span>
                  </div>
                </div>

                {/* Expanded Details: Test Code & Evidence */}
                {isExpanded && (
                  <div className="space-y-4 pt-3 border-t border-slate-800">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                        <span>Pytest Executable Definition:</span>
                        <button
                          onClick={() => handleCopyCode(test.id, test.test_code)}
                          className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 text-[11px]"
                        >
                          <Copy className="w-3 h-3" />
                          {copiedId === test.id ? 'Copied!' : 'Copy Code'}
                        </button>
                      </div>
                      <div className="p-3 bg-slate-950 rounded-lg border border-slate-800/80 font-mono text-xs text-emerald-300 overflow-x-auto">
                        <pre>{test.test_code}</pre>
                      </div>
                    </div>

                    {test.evidence_snippets && test.evidence_snippets.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-mono text-slate-400 flex items-center gap-1.5">
                          <LinkIcon className="w-3.5 h-3.5 text-cyan-400" />
                          Retrieved Source Evidence (Grounding Context):
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {test.evidence_snippets.map((ev, i) => (
                            <div
                              key={i}
                              className="p-2.5 rounded bg-slate-900/60 border border-slate-800/80 text-[11px] font-mono space-y-1"
                            >
                              <div className="flex items-center justify-between text-cyan-400">
                                <span>
                                  {ev.file_path} (Lines {ev.start_line}-{ev.end_line})
                                </span>
                              </div>
                              <pre className="text-slate-300 whitespace-pre-wrap">{ev.content}</pre>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
