import React, { useState, useEffect, useMemo } from 'react';
import {
  Project,
  TestCase,
  RagPipelineResult,
  RagGeneratedTestCase,
  RagRunSummaryItem,
  AppSettings,
} from '../types';
import { api } from '../services/api';
import { StudioSidebar, StudioTab, TAB_TO_PATH, pathToStudioTab } from '../components/StudioSidebar';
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
  SlidersHorizontal,
  GitBranch,
  BarChart3,
  History,
  Search,
  Database,
  ShieldCheck,
  HelpCircle,
  Check,
  ArrowRight,
  Wrench,
  BookOpen,
  Trash2,
  RefreshCw,
  Edit3,
  ChevronLeft,
  ChevronRight,
  FileType2,
  MessageSquareText,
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

const ALL_TEST_TYPES = [
  'Positive',
  'Negative',
  'Functional',
  'Boundary Value',
  'Equivalence Partitioning',
  'Validation',
  'Integration',
  'Security',
  'Exception Handling',
  'Non-functional',
  'Edge Case',
];

const SAMPLE_REQUIREMENTS_CONTENT = `Software Requirements Specification - E-Commerce Checkout
1. Users must register with full name, valid email, phone number, and password before checkout.
2. Password length must be between 8 and 24 characters.
3. Discount coupon codes must apply a valid percentage between 0 and 100.
4. System must reject negative item quantities or discount percentages above 100 with a clear error message.
5. Order confirmation email must be triggered automatically after successful payment.
6. Administrative catalog and order controls must be restricted to authorized admin users.
7. Checkout page should load fast and look user-friendly.
8. Out of Scope: Multi-vendor marketplace features and loyalty points are excluded from initial release.
`;

export const TestGeneration: React.FC<TestGenerationProps> = ({
  settings,
  onRefreshSettings,
  onActiveDocumentChange,
  onOpenCodeTools,
  mobileNavOpen = false,
  onCloseMobileNav = () => {},
}) => {
  const [activeTab, setActiveTabState] = useState<StudioTab>(() =>
    typeof window !== 'undefined' ? pathToStudioTab(window.location.pathname) : 'home'
  );

  const setActiveTab = (next: Exclude<StudioTab, 'not_found'>) => {
    setActiveTabState(next);
    const targetPath = TAB_TO_PATH[next];
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({ tab: next }, '', targetPath);
    }
  };

  useEffect(() => {
    const onPopState = () => {
      setActiveTabState(pathToStudioTab(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreviewText, setFilePreviewText] = useState<string>('');
  const [uploadMode, setUploadMode] = useState<'file' | 'paste'>('file');
  const [pastedTitle, setPastedTitle] = useState<string>('custom_requirements.txt');
  const [pastedText, setPastedText] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [result, setResult] = useState<RagPipelineResult | null>(null);
  const [recentRuns, setRecentRuns] = useState<RagRunSummaryItem[]>([]);

  // Generation Quantity & Filter Config (Section 5 & 6C)
  const [desiredCount, setDesiredCount] = useState<string>(''); // empty = Auto comprehensive
  const [customCountInput, setCustomCountInput] = useState<string>('20');
  const [selectedTypes, setSelectedTypes] = useState<string[]>([...ALL_TEST_TYPES]);
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>([]);

  // Requirements & RAG Retrieval tab state
  const [reqFilter, setReqFilter] = useState<string>('all');
  const [reqSearch, setReqSearch] = useState<string>('');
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
  const [ragQuestion, setRagQuestion] = useState<string>('');
  const [isAskingAi, setIsAskingAi] = useState(false);
  const [ragAnswer, setRagAnswer] = useState<{
    answer: string;
    grounded: boolean;
    citations: Array<{ req_id: string; location: string; clean_text: string; score: number }>;
    related_test_cases: Array<{ test_case_id: string; title: string; test_type: string; priority: string }>;
  } | null>(null);

  // Test Cases Management Table state (Section 6D & 6E)
  const [tcSearch, setTcSearch] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'id' | 'priority' | 'type' | 'req' | 'module'>('id');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 12;

  const [selectedTcIds, setSelectedTcIds] = useState<string[]>([]);
  const [detailCase, setDetailCase] = useState<RagGeneratedTestCase | null>(null);
  const [editForm, setEditForm] = useState<Partial<RagGeneratedTestCase>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);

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

  useEffect(() => {
    if (result?.requirements) {
      setSelectedReqIds(result.requirements.map((r) => r.req_id));
    } else {
      setSelectedReqIds([]);
    }
    setSelectedTcIds([]);
    setCurrentPage(1);
  }, [result?.doc_id]);

  const showToast = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 5000);
  };

  const loadRecentRuns = async (autoLoadLatest = false) => {
    try {
      const runs = await api.getRagRuns();
      setRecentRuns(runs || []);
      if (autoLoadLatest && runs && runs.length > 0 && !result) {
        const latest = await api.getRagRun(runs[0].doc_id);
        setResult(latest);
        setCustomCountInput(String(latest.test_cases.length));
      }
    } catch {
      // ignore if empty on initial startup
    }
  };

  const handleLoadSavedRun = async (docId: string, jumpToTab?: Exclude<StudioTab, 'not_found'>) => {
    if (!docId) return;
    try {
      setIsProcessing(true);
      setErrorMsg(null);
      const data = await api.getRagRun(docId);
      setResult(data);
      setCategoryFilter('all');
      setPriorityFilter('all');
      setStatusFilter('all');
      setRagMatches([]);
      if (jumpToTab) setActiveTab(jumpToTab);
      showToast(`Loaded saved session "${data.filename}" (${data.test_cases.length} test cases).`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to load saved session.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteRun = async (docId: string, filename: string) => {
    try {
      await api.deleteRagRun(docId);
      if (result?.doc_id === docId) {
        setResult(null);
      }
      await loadRecentRuns(false);
      showToast(`Deleted saved project "${filename}".`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete saved project.');
    }
  };

  const handleFileChosen = (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    setSelectedFile(file);
    if (/\.(txt|csv|md|json)$/i.test(file.name) && file.size < 250000) {
      file.text().then((txt) => setFilePreviewText(txt.slice(0, 3000))).catch(() => setFilePreviewText(''));
    } else {
      setFilePreviewText('');
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileChosen(file);
    }
  };

  const parsedTargetCount = (): number | undefined => {
    const val = parseInt(desiredCount, 10);
    return Number.isFinite(val) && val > 0 ? Math.min(200, val) : undefined;
  };

  const runGeneration = async (fileToProcess: File, jumpToTestCases = true) => {
    setErrorMsg(null);
    setIsProcessing(true);
    setStatusText(
      'Extracting document content, cleaning & deduplicating, generating embeddings, indexing in FAISS, and validating test cases...'
    );

    try {
      const targetCnt = parsedTargetCount();
      const typesArg =
        selectedTypes.length > 0 && selectedTypes.length < ALL_TEST_TYPES.length
          ? selectedTypes
          : undefined;
      const data = await api.generateFromDocument(fileToProcess, targetCnt, undefined, typesArg);
      setResult(data);
      setCategoryFilter('all');
      setPriorityFilter('all');
      setStatusFilter('all');
      setRagMatches([]);
      setStatusText(null);
      await loadRecentRuns(false);
      showToast(`Generated ${data.test_cases.length} validated test cases from ${data.filename}.`);
      if (jumpToTestCases) setActiveTab('testcases');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to process requirements document.');
      setStatusText(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleGenerate = async () => {
    if (uploadMode === 'paste') {
      if (!pastedText.trim() || pastedText.trim().length < 5) {
        setErrorMsg('Please paste your software requirements text first.');
        return;
      }
      setErrorMsg(null);
      setIsProcessing(true);
      setStatusText('Indexing pasted requirements in FAISS & generating traceable test cases...');
      try {
        const typesArg =
          selectedTypes.length > 0 && selectedTypes.length < ALL_TEST_TYPES.length
            ? selectedTypes
            : undefined;
        const data = await api.generateFromText({
          title: pastedTitle.trim() || 'pasted_requirements.txt',
          requirements_text: pastedText,
          target_count: parsedTargetCount(),
          selected_types: typesArg,
        });
        setResult(data);
        setCategoryFilter('all');
        setStatusText(null);
        await loadRecentRuns(false);
        showToast(`Generated ${data.test_cases.length} validated test cases from pasted text.`);
        setActiveTab('testcases');
      } catch (err: any) {
        setErrorMsg(err.message || 'Failed to process pasted requirements.');
        setStatusText(null);
      } finally {
        setIsProcessing(false);
      }
      return;
    }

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
    setUploadMode('file');
    handleFileChosen(sampleFile);
    await runGeneration(sampleFile);
  };

  const handleRegenerateCurrent = async (overrideCount?: number) => {
    if (!result) return;
    setErrorMsg(null);
    setIsProcessing(true);
    setStatusText('Regenerating test cases from FAISS-indexed requirements with quality validation...');
    try {
      const data = await api.regenerateRagRun(result.doc_id, {
        target_count: overrideCount ?? parsedTargetCount(),
        selected_req_ids:
          selectedReqIds.length > 0 && selectedReqIds.length < result.requirements.length
            ? selectedReqIds
            : undefined,
        selected_types:
          selectedTypes.length > 0 && selectedTypes.length < ALL_TEST_TYPES.length
            ? selectedTypes
            : undefined,
      });
      setResult(data);
      setStatusText(null);
      await loadRecentRuns(false);
      showToast(`Regenerated ${data.test_cases.length} validated test cases.`);
      setActiveTab('testcases');
    } catch (err: any) {
      setErrorMsg(err.message || 'Regeneration failed.');
      setStatusText(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAdjust = async (payload: {
    action?: 'increase' | 'decrease' | 'set';
    delta?: number;
    target_count?: number;
    keep_ids?: string[];
    remove_ids?: string[];
    command?: string;
  }) => {
    if (!result) return;
    const prevCount = result.test_cases.length;
    try {
      setIsAdjusting(true);
      setErrorMsg(null);
      const updated = await api.adjustRagRun(result.doc_id, {
        ...payload,
        keep_ids: payload.keep_ids ?? (selectedTcIds.length > 0 ? selectedTcIds : undefined),
      });
      setResult(updated);
      setCustomCountInput(String(updated.test_cases.length));
      if (payload.command) setAdjustInput('');
      await loadRecentRuns(false);
      const diff = updated.test_cases.length - prevCount;
      if (diff > 0) {
        showToast(
          `Added ${diff} unique test case(s) preserving existing ${prevCount}; total is now ${updated.test_cases.length}.`
        );
      } else if (diff < 0) {
        showToast(
          `Reduced test suite from ${prevCount} to ${updated.test_cases.length} while preserving requirement coverage.`
        );
      } else {
        showToast(`Test suite count verified at ${updated.test_cases.length} test cases.`);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to adjust test case quantity.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleRegenerateSelected = async () => {
    if (!result) return;
    if (selectedTcIds.length === 0) {
      await handleRegenerateCurrent();
      return;
    }
    try {
      setIsAdjusting(true);
      setErrorMsg(null);
      const updated = await api.regenerateSelectedRagTestCases(result.doc_id, selectedTcIds);
      setResult(updated);
      await loadRecentRuns(false);
      showToast(`Regenerated ${selectedTcIds.length} selected test case(s) with alternate RAG perspectives.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to regenerate selected test cases.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleOpenDetails = (tc: RagGeneratedTestCase) => {
    setDetailCase(tc);
    setEditForm({
      title: tc.title || tc.test_scenario,
      module_name: tc.module_name || 'General',
      test_scenario: tc.test_scenario,
      preconditions: tc.preconditions,
      test_data: tc.test_data,
      test_steps: tc.test_steps,
      expected_result: tc.expected_result,
      actual_result: tc.actual_result || '',
      priority: tc.priority,
      test_type: tc.test_type,
      execution_status: tc.execution_status || 'Not Run',
    });
  };

  const handleSaveCaseEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result || !detailCase) return;
    try {
      setIsSavingEdit(true);
      setErrorMsg(null);
      const updated = await api.updateRagTestCase(result.doc_id, detailCase.test_case_id, editForm);
      setResult(updated);
      const refreshed = updated.test_cases.find((c) => c.test_case_id === detailCase.test_case_id) || null;
      setDetailCase(refreshed);
      await loadRecentRuns(false);
      showToast(`Saved edits to ${detailCase.test_case_id}.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save test case edits.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteSingleCase = async (tcId: string) => {
    if (!result) return;
    try {
      setIsAdjusting(true);
      const updated = await api.deleteRagTestCase(result.doc_id, tcId);
      setResult(updated);
      setSelectedTcIds((prev) => prev.filter((id) => id !== tcId));
      if (detailCase?.test_case_id === tcId) setDetailCase(null);
      await loadRecentRuns(false);
      showToast(`Deleted test case ${tcId}.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete test case.');
    } finally {
      setIsAdjusting(false);
    }
  };

  const handleBulkDeleteCases = async () => {
    if (!result || selectedTcIds.length === 0) return;
    try {
      setIsAdjusting(true);
      const updated = await api.bulkDeleteRagTestCases(result.doc_id, selectedTcIds);
      setResult(updated);
      showToast(`Deleted ${selectedTcIds.length} selected test cases.`);
      setSelectedTcIds([]);
      await loadRecentRuns(false);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete selected test cases.');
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

  const handleAskRagQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result || !ragQuestion.trim()) return;
    try {
      setIsAskingAi(true);
      setErrorMsg(null);
      const res = await api.askRagQuestion(result.doc_id, ragQuestion.trim(), 5);
      setRagAnswer(res);
    } catch (err: any) {
      setErrorMsg(err.message || 'RAG Question Answering failed.');
    } finally {
      setIsAskingAi(false);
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
      setSettingsMsg('Server configuration saved securely.');
      if (onRefreshSettings) await onRefreshSettings();
      setTimeout(() => setSettingsMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update server settings.');
    }
  };

  const testCases = result?.test_cases || [];
  const quality = result?.summary.quality_evaluation;
  const oosItems = result?.out_of_scope_and_non_testable || [];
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

  // Search, filter & sort generated test cases
  const filteredAndSortedCases = useMemo(() => {
    const q = tcSearch.trim().toLowerCase();
    const list = testCases.filter((tc) => {
      if (categoryFilter !== 'all' && tc.test_type !== categoryFilter) return false;
      if (priorityFilter !== 'all' && tc.priority !== priorityFilter) return false;
      const execStatus = tc.execution_status || 'Not Run';
      if (statusFilter !== 'all' && execStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        tc.test_case_id.toLowerCase().includes(q) ||
        (tc.title || '').toLowerCase().includes(q) ||
        (tc.module_name || '').toLowerCase().includes(q) ||
        tc.requirement_id.toLowerCase().includes(q) ||
        tc.test_scenario.toLowerCase().includes(q) ||
        tc.expected_result.toLowerCase().includes(q) ||
        tc.test_data.toLowerCase().includes(q)
      );
    });

    const prioRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
    return [...list].sort((a, b) => {
      if (sortBy === 'priority') return (prioRank[a.priority] ?? 1) - (prioRank[b.priority] ?? 1);
      if (sortBy === 'type') return a.test_type.localeCompare(b.test_type);
      if (sortBy === 'req') return a.requirement_id.localeCompare(b.requirement_id);
      if (sortBy === 'module') return (a.module_name || '').localeCompare(b.module_name || '');
      return a.test_case_id.localeCompare(b.test_case_id);
    });
  }, [testCases, categoryFilter, priorityFilter, statusFilter, tcSearch, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedCases.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pagedCases = filteredAndSortedCases.slice((safePage - 1) * pageSize, safePage * pageSize);

  const duplicateRemovedTotal =
    (result?.summary.cleaning_stats?.exact_duplicates_removed ?? 0) +
    (result?.summary.cleaning_stats?.semantic_duplicates_removed ?? 0);
  const totalStoredTestsAcrossRuns = recentRuns.reduce((acc, r) => acc + r.total_test_cases, 0);

  const toggleTypeSelection = (t: string) => {
    setSelectedTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  };

  const toggleTcSelection = (tcId: string) => {
    setSelectedTcIds((prev) =>
      prev.includes(tcId) ? prev.filter((x) => x !== tcId) : [...prev, tcId]
    );
  };

  const toggleSelectAllFiltered = () => {
    const ids = filteredAndSortedCases.map((c) => c.test_case_id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedTcIds.includes(id));
    if (allSelected) {
      setSelectedTcIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedTcIds(Array.from(new Set([...selectedTcIds, ...ids])));
    }
  };

  const typePillClass = (type: string) => {
    if (type === 'Positive' || type === 'Functional')
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    if (type === 'Negative' || type === 'Exception Handling')
      return 'bg-rose-50 text-rose-700 border-rose-200';
    if (type === 'Boundary Value' || type === 'Equivalence Partitioning')
      return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  };

  const priorityPillClass = (priority: string) => {
    if (priority === 'High') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (priority === 'Medium') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const statusPillClass = (status: string) => {
    if (status === 'Passed') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status === 'Failed') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (status === 'Blocked') return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  };

  const renderEmptyState = (title: string, subtitle?: string) => (
    <div className="saas-card p-10 text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-violet-50 border border-violet-200 flex items-center justify-center mx-auto">
        <UploadCloud className="w-6 h-6 text-violet-700" />
      </div>
      <div className="space-y-1">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
          {subtitle ||
            'Upload or paste software requirements first, or try our sample SRS document.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => setActiveTab('upload')}
          className="btn-royal px-4 py-2 text-xs sm:text-sm"
        >
          Upload / Paste Requirements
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
      <StudioSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        requirementsCount={requirements.length}
        testCasesCount={testCases.length}
        historyCount={recentRuns.length}
        mobileOpen={mobileNavOpen}
        onCloseMobile={onCloseMobileNav}
        onOpenCodeTools={onOpenCodeTools}
      />

      <div className="flex-1 px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* Colourful Horizontal Tab Strip (Quick Jump on All Viewports) */}
        <div className="flex flex-wrap items-center gap-1.5 bg-white p-2 rounded-2xl border border-slate-200/90 shadow-sm">
          {(
            [
              { id: 'home', label: 'Dashboard' },
              { id: 'upload', label: 'Upload & Paste' },
              { id: 'generate', label: 'Generate & Qty' },
              { id: 'requirements', label: 'Requirements & RAG' },
              { id: 'testcases', label: 'Test Cases' },
              { id: 'traceability', label: 'Traceability' },
              { id: 'reports', label: 'Downloads' },
              { id: 'history', label: 'History' },
              { id: 'settings', label: 'Settings & Help' },
            ] as const
          ).map((t) => {
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 text-white shadow-sm shadow-indigo-500/30'
                    : 'text-slate-600 hover:text-indigo-700 hover:bg-indigo-50/80'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Notifications */}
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

        {successMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm text-emerald-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">{successMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="text-emerald-600 hover:text-emerald-900 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {statusText && (
          <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-3 text-xs sm:text-sm text-violet-900 flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 animate-spin text-violet-600 shrink-0" />
            <span className="font-medium">{statusText}</span>
          </div>
        )}

        {/* ==================== 6A. DASHBOARD (HOME) ==================== */}
        {activeTab === 'home' && (
          <div className="space-y-6">
            {/* Welcome & Quick Actions Banner */}
            <div className="saas-card p-6 sm:p-7 bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-700 border-transparent text-white shadow-xl shadow-indigo-600/20 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2 max-w-2xl">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-white/15 text-white border border-white/25 backdrop-blur-sm">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                  Retrieval-Augmented QA Generation Platform
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  Welcome to RAG TestCase Studio
                </h2>
                <p className="text-xs sm:text-sm text-blue-100 leading-relaxed">
                  Upload or paste software requirements, retrieve grounded context via FAISS, dynamically scale test counts, edit steps, and export to Excel, CSV, PDF, or Word.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('upload')}
                  className="px-4 py-2.5 rounded-xl bg-white text-indigo-900 hover:bg-blue-50 text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-md transition-all"
                >
                  <UploadCloud className="w-4 h-4 text-blue-600" />
                  Upload / Paste SRS
                </button>
                <button
                  type="button"
                  onClick={handleTrySample}
                  disabled={isProcessing}
                  className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/30 text-xs sm:text-sm font-bold inline-flex items-center gap-2 backdrop-blur-sm transition-all disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  Run Sample SRS
                </button>
              </div>
            </div>

            {/* Workflow Stepper */}
            <WorkflowStepper
              hasFile={Boolean(selectedFile || pastedText.trim())}
              isConfigured={selectedTypes.length > 0}
              isGenerating={isProcessing}
              hasResult={Boolean(result)}
              onStepClick={(step) => {
                if (step === 1) setActiveTab('upload');
                if (step === 2) setActiveTab('generate');
                if (step === 3) setActiveTab('testcases');
                if (step === 4) setActiveTab('reports');
              }}
            />

            {/* Colourful Dashboard KPI Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="saas-card saas-card-hover p-5 border-t-4 border-t-blue-600">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-blue-700">Saved Documents</div>
                  <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                    <FileText className="w-4 h-4" />
                  </span>
                </div>
                <div className="text-3xl font-extrabold text-slate-900 mt-2">{recentRuns.length}</div>
                <div className="text-[11px] text-slate-500 mt-1">Persisted SRS sessions</div>
              </div>
              <div className="saas-card saas-card-hover p-5 border-t-4 border-t-violet-600">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-violet-700">Stored Test Cases</div>
                  <span className="w-8 h-8 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </span>
                </div>
                <div className="text-3xl font-extrabold text-violet-950 mt-2">
                  {totalStoredTestsAcrossRuns || testCases.length}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Active suite: {testCases.length} test cases
                </div>
              </div>
              <div className="saas-card saas-card-hover p-5 border-t-4 border-t-emerald-600">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">Coverage &amp; Grounding</div>
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                </div>
                <div className="text-3xl font-extrabold text-emerald-700 mt-2">
                  {result ? `${quality?.requirement_coverage_pct ?? 100}%` : '—'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {result ? `${quality?.grounding_score_pct ?? 100}% RAG grounded` : 'Run an SRS to measure'}
                </div>
              </div>
              <div className="saas-card saas-card-hover p-5 border-t-4 border-t-amber-500">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-700">Clarifications &amp; Hygiene</div>
                  <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                </div>
                <div className="text-3xl font-extrabold text-amber-700 mt-2">
                  {result ? result.summary.insufficient_info_count : 0}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {result ? `${duplicateRemovedTotal} duplicates removed` : 'Zero hallucinations'}
                </div>
              </div>
            </div>

            {/* Recent Sessions + Category Stats + About Card */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <div className="xl:col-span-7 saas-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <History className="w-4 h-4 text-violet-600" />
                    Recent Projects &amp; Uploaded SRS Activity
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="text-xs font-semibold text-violet-700 hover:underline"
                  >
                    View All History
                  </button>
                </div>

                {recentRuns.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No sessions yet. Upload a document or paste requirements to begin.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {recentRuns.slice(0, 5).map((run) => (
                      <div
                        key={run.doc_id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{run.filename}</div>
                          <div className="text-slate-500">
                            {run.total_requirements} reqs &middot; {run.total_test_cases} TCs &middot;{' '}
                            {run.coverage_pct}% coverage
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedRun(run.doc_id, 'testcases')}
                            className="px-3 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white font-semibold"
                          >
                            Open
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {result && (
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div className="text-xs font-bold text-slate-700">
                      Active Session Generation Breakdown ({result.filename})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {Object.entries(result.summary.test_cases_by_category).map(([cat, cnt]) => (
                        <div
                          key={cat}
                          className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                        >
                          <span className="font-medium text-slate-700">{cat}</span>
                          <strong className="text-violet-800">{cnt}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="xl:col-span-5 saas-card p-6 space-y-4 bg-gradient-to-br from-white via-white to-indigo-50/40">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <BarChart3 className="w-5 h-5 text-violet-600" />
                    <h3 className="text-sm font-bold text-slate-900">Coverage Charts &amp; Quick Actions</h3>
                  </div>
                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full">
                    {result ? `${testCases.length} Cases` : 'Ready'}
                  </span>
                </div>

                {result ? (
                  <div className="space-y-2.5">
                    {Object.entries(result.summary.test_cases_by_category)
                      .slice(0, 6)
                      .map(([cat, cnt]) => {
                        const pct = Math.max(6, Math.round((cnt / Math.max(1, testCases.length)) * 100));
                        return (
                          <div key={cat} className="space-y-1">
                            <div className="flex justify-between text-xs font-semibold text-slate-700">
                              <span>{cat}</span>
                              <span className="font-mono text-indigo-800">{cnt} ({pct}%)</span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-violet-600"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                    Upload an SRS file or run the Sample SRS to populate live coverage charts.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setActiveTab('requirements')}
                    className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageSquareText className="w-3.5 h-3.5" /> Ask RAG AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('testcases')}
                    className="px-3 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Scale Quantity
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 6B. UPLOAD & PASTE REQUIREMENTS ==================== */}
        {activeTab === 'upload' && (
          <div className="space-y-6">
            <div className="saas-card p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Provide Software Requirements
                  </h2>
                  <p className="text-xs text-slate-500">
                    Upload a requirement document (PDF, DOCX, DOC, TXT, CSV, XLSX) or paste requirement specifications directly.
                  </p>
                </div>

                <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setUploadMode('file')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      uploadMode === 'file' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Upload Document
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploadMode('paste')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      uploadMode === 'paste' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Paste Requirements Text
                  </button>
                </div>
              </div>

              {uploadMode === 'file' ? (
                <div className="space-y-4">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    className={`rounded-2xl border-2 border-dashed px-6 py-10 text-center space-y-3 transition-all ${
                      isDragging
                        ? 'border-violet-600 bg-violet-50/70'
                        : 'border-slate-300 bg-slate-50/80 hover:border-violet-400'
                    }`}
                  >
                    <UploadCloud className="w-10 h-10 text-violet-700 mx-auto" />
                    <div className="text-base font-bold text-slate-900">
                      Drag and drop your SRS document here
                    </div>
                    <p className="text-xs text-slate-500">
                      Supported: PDF (including scanned OCR), DOCX, DOC, TXT, CSV, XLSX (max 25MB)
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 pt-1">
                      <label className="px-4 py-2.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-2">
                        <FileText className="w-4 h-4 text-violet-300" />
                        Browse Files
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
                        className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-2"
                      >
                        <Sparkles className="w-4 h-4 text-violet-600" />
                        Try Sample SRS
                      </button>
                    </div>
                  </div>

                  {selectedFile && (
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-4 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="w-5 h-5 text-emerald-700 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {(selectedFile.size / 1024).toFixed(1)} KB &middot; Ready for RAG Pipeline
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFile(null);
                          setFilePreviewText('');
                        }}
                        className="text-slate-500 hover:text-slate-900"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {(filePreviewText || result?.extracted_text) && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-700">Document Content Preview</div>
                      <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-200 text-[11px] font-mono max-h-48 overflow-y-auto whitespace-pre-wrap">
                        {filePreviewText || result?.extracted_text?.slice(0, 3000)}
                      </pre>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Specification Name
                    </label>
                    <input
                      type="text"
                      value={pastedTitle}
                      onChange={(e) => setPastedTitle(e.target.value)}
                      placeholder="e.g. shopping_checkout_srs.txt"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      Paste Software Requirements
                    </label>
                    <textarea
                      rows={9}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder="Paste numbered or bulleted software requirements here..."
                      className="w-full p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 font-mono focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Quick Quantity + Main Generate Action */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700">Target Quantity:</span>
                  {['', '10', '20', '50', '5'].map((preset) => (
                    <button
                      key={preset || 'auto'}
                      type="button"
                      onClick={() => setDesiredCount(preset)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                        desiredCount === preset
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset ? preset : 'Auto'}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={desiredCount}
                    onChange={(e) => setDesiredCount(e.target.value)}
                    placeholder="Custom"
                    className="w-20 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('generate')}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    Advanced Options
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isProcessing || (uploadMode === 'file' ? !selectedFile : !pastedText.trim())}
                    className="btn-royal px-6 py-2.5 text-xs sm:text-sm"
                  >
                    <Sparkles className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
                    <span>{isProcessing ? 'Generating...' : 'Generate Test Cases'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 6C. TEST CASE GENERATION & QUANTITY CONTROL ==================== */}
        {activeTab === 'generate' && (
          <div className="space-y-6">
            <div className="saas-card p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Test Case Generation &amp; Quantity Control
                  </h2>
                  <p className="text-xs text-slate-500">
                    Choose target test case count, select specific requirement IDs, filter test types, and generate or regenerate.
                  </p>
                </div>
                {result && (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                    Current Suite: {testCases.length} Test Cases
                  </span>
                )}
              </div>

              {/* Quantity Presets & Custom Input */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 block">
                  Test Case Quantity Selector (Presets or Custom 1–100)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { label: 'Auto (All Coverage)', val: '' },
                    { label: '5 Test Cases', val: '5' },
                    { label: '10 Test Cases', val: '10' },
                    { label: '20 Test Cases', val: '20' },
                    { label: '50 Test Cases', val: '50' },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setDesiredCount(p.val);
                        if (p.val) setCustomCountInput(p.val);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all ${
                        desiredCount === p.val
                          ? 'bg-[#0f172a] text-white border-[#0f172a]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}

                  <div className="flex items-center gap-1.5 ml-1">
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={customCountInput}
                      onChange={(e) => {
                        setCustomCountInput(e.target.value);
                        setDesiredCount(e.target.value);
                      }}
                      className="w-20 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
                    />
                    {result && (
                      <button
                        type="button"
                        disabled={isAdjusting}
                        onClick={() => {
                          const target = Math.max(1, Math.min(200, parseInt(customCountInput, 10) || 10));
                          handleAdjust({ action: 'set', target_count: target });
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-40"
                      >
                        Apply Exact Count
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Test Type Selection */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">
                    Test Types to Include ({selectedTypes.length}/{ALL_TEST_TYPES.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedTypes(
                        selectedTypes.length === ALL_TEST_TYPES.length ? ['Positive', 'Negative'] : [...ALL_TEST_TYPES]
                      )
                    }
                    className="text-xs font-semibold text-violet-700 hover:underline"
                  >
                    {selectedTypes.length === ALL_TEST_TYPES.length ? 'Select Minimal' : 'Select All Types'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ALL_TEST_TYPES.map((t) => {
                    const active = selectedTypes.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => toggleTypeSelection(t)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all inline-flex items-center gap-1.5 ${
                          active
                            ? 'bg-violet-50 text-violet-800 border-violet-400'
                            : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                        <span>{t}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Requirement Selection Checkboxes (when SRS loaded) */}
              {result && requirements.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">
                      Target Requirements ({selectedReqIds.length}/{requirements.length} selected)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedReqIds(
                          selectedReqIds.length === requirements.length
                            ? []
                            : requirements.map((r) => r.req_id)
                        )
                      }
                      className="text-xs font-semibold text-violet-700 hover:underline"
                    >
                      {selectedReqIds.length === requirements.length ? 'Clear All' : 'Select All Requirements'}
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    {requirements.map((r) => {
                      const checked = selectedReqIds.includes(r.req_id);
                      return (
                        <label
                          key={r.req_id}
                          className="flex items-start gap-2.5 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer hover:border-violet-300 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedReqIds((prev) =>
                                checked ? prev.filter((id) => id !== r.req_id) : [...prev, r.req_id]
                              )
                            }
                            className="mt-0.5 accent-violet-700"
                          />
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-indigo-800 mr-1.5">{r.req_id}</span>
                            <span className="text-slate-700 line-clamp-2">{r.clean_text}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                {result ? (
                  <button
                    type="button"
                    onClick={() => handleRegenerateCurrent()}
                    disabled={isProcessing}
                    className="btn-royal px-6 py-3 text-sm"
                  >
                    <RefreshCw className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
                    <span>
                      {isProcessing ? 'Regenerating via RAG...' : 'Regenerate Test Cases'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab('upload')}
                    className="btn-royal px-6 py-3 text-sm"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>Upload / Paste Requirements First</span>
                  </button>
                )}

                {selectedFile && (
                  <button
                    type="button"
                    onClick={() => runGeneration(selectedFile)}
                    disabled={isProcessing}
                    className="px-4 py-2.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-semibold"
                  >
                    Re-process Uploaded File ({selectedFile.name})
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== RAG QUESTION ANSWERING & REQUIREMENTS ==================== */}
        {activeTab === 'requirements' &&
          (result ? (
            <div className="space-y-6">
              {/* Context-Grounded Ask AI Panel */}
              <div className="saas-card p-6 space-y-4 border-t-4 border-t-violet-600">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                      <MessageSquareText className="w-4 h-4 text-violet-600" />
                      RAG Question Answering (Ask AI)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Ask questions strictly answered from FAISS-retrieved chunks of <strong className="text-slate-700">{result.filename}</strong>
                    </p>
                  </div>
                </div>

                <form onSubmit={handleAskRagQuestion} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={ragQuestion}
                    onChange={(e) => setRagQuestion(e.target.value)}
                    placeholder="Ask anything about the SRS (e.g. 'What password rules apply?', 'How does checkout validate stock?')..."
                    className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isAskingAi || !ragQuestion.trim()}
                    className="btn-royal px-5 py-2.5 text-xs sm:text-sm"
                  >
                    <Sparkles className={`w-4 h-4 ${isAskingAi ? 'animate-spin' : ''}`} />
                    <span>{isAskingAi ? 'Analyzing...' : 'Ask AI'}</span>
                  </button>
                </form>

                {ragAnswer && (
                  <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-indigo-950">Grounded Answer</span>
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${ragAnswer.grounded ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {ragAnswer.grounded ? 'Citation Verified' : 'Insufficient Context'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {ragAnswer.answer}
                    </p>
                    {ragAnswer.related_test_cases.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-indigo-200/80">
                        <span className="text-[11px] font-semibold text-indigo-900 mr-1">Linked Tests:</span>
                        {ragAnswer.related_test_cases.map((tc) => (
                          <button
                            key={tc.test_case_id}
                            type="button"
                            onClick={() => setActiveTab('testcases')}
                            className="px-2 py-0.5 rounded bg-white border border-indigo-200 font-mono text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                          >
                            {tc.test_case_id}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Live FAISS Search Panel */}
              <div className="saas-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                      <Database className="w-4 h-4 text-violet-600" />
                      Semantic RAG Vector Retrieval
                    </h2>
                    <p className="text-xs text-slate-500">
                      Encoder: <span className="font-mono font-semibold text-violet-700">{result.encoder_backend}</span>{' '}
                      &bull; Index: <span className="font-mono font-semibold text-emerald-700">{result.vector_store}</span>
                    </p>
                  </div>
                </div>

                <form onSubmit={handleRagSearch} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    placeholder="Query FAISS embeddings (e.g. 'payment security', 'discount coupon', 'admin role')..."
                    className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isSearchingRag || !ragQuery.trim()}
                    className="btn-royal px-5 py-2.5 text-xs sm:text-sm"
                  >
                    <Search className="w-4 h-4" />
                    <span>{isSearchingRag ? 'Searching...' : 'Retrieve Context'}</span>
                  </button>
                </form>

                {ragMatches.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                    {ragMatches.map((m) => (
                      <div key={m.req_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="font-bold text-indigo-800">{m.req_id} &bull; {m.location}</span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            {(m.score * 100).toFixed(1)}% Match
                          </span>
                        </div>
                        <p className="text-xs text-slate-700">{m.clean_text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Cleaned Requirements List */}
              <div className="saas-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Cleaned Requirements ({filteredReqs.length}/{requirements.length})
                  </h3>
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

                <div className="flex flex-wrap gap-2">
                  {['all', 'Functional', 'Business Rule', 'Security', 'Acceptance Criteria', 'clarification'].map(
                    (f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setReqFilter(f)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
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

                <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                  {filteredReqs.map((r) => (
                    <div
                      key={r.req_id}
                      className={`p-4 rounded-xl bg-slate-50 border border-slate-200 border-l-4 space-y-1.5 ${
                        r.is_ambiguous ? 'border-l-amber-500' : 'border-l-violet-600'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 font-mono font-bold">
                            {r.req_id}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                            {r.category || 'Functional'}
                          </span>
                          <span className="font-mono text-slate-500">{r.location}</span>
                          {r.is_ambiguous && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold text-[11px]">
                              Clarification Needed
                            </span>
                          )}
                        </div>
                        <span className="text-slate-500 font-medium">
                          Priority: <strong className="text-slate-900">{Math.round(r.importance_score * 100)}%</strong>
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-800">{r.clean_text}</p>
                      {r.is_ambiguous && r.ambiguity_reason && (
                        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                          {r.ambiguity_reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            renderEmptyState('No Requirements Extracted Yet')
          ))}

        {/* ==================== 6D & 6E. GENERATED TEST CASES + DETAILS EDITOR ==================== */}
        {activeTab === 'testcases' &&
          (result ? (
            <div className="space-y-5">
              {/* Colourful Interactive Quantity Control Panel */}
              <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-violet-50/90 to-fuchsia-50/70 p-5 shadow-sm space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-violet-700">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Intelligent Quantity Control &amp; Coverage Manager
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <div className="px-3.5 py-2 rounded-xl bg-white border border-indigo-200 shadow-sm">
                        <span className="text-[11px] font-semibold text-slate-500 block">
                          Current Test Cases
                        </span>
                        <span className="text-xl font-extrabold text-[#0f172a]">
                          {testCases.length}
                        </span>
                      </div>

                      <div className="px-3.5 py-1.5 rounded-xl bg-white border border-violet-200 shadow-sm flex items-center gap-2.5">
                        <div>
                          <label
                            htmlFor="target-tc-input"
                            className="text-[11px] font-semibold text-violet-700 block"
                          >
                            Target Test Cases
                          </label>
                          <input
                            id="target-tc-input"
                            type="number"
                            min={1}
                            max={200}
                            value={customCountInput}
                            onChange={(e) => setCustomCountInput(e.target.value)}
                            className="w-24 font-extrabold text-lg text-violet-900 bg-transparent focus:outline-none"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {[30, 55, 75, 100].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setCustomCountInput(String(preset))}
                              className="px-2 py-1 rounded-lg text-[11px] font-bold bg-violet-100 hover:bg-violet-200 text-violet-800"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 5 Colorful Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isAdjusting || testCases.length >= 200}
                      onClick={() => {
                        const target = parseInt(customCountInput, 10);
                        if (Number.isFinite(target) && target > testCases.length) {
                          handleAdjust({ action: 'set', target_count: Math.min(200, target) });
                        } else {
                          handleAdjust({ action: 'increase', delta: 5 });
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-45"
                    >
                      <Plus className="w-3.5 h-3.5" /> Increase Test Cases
                    </button>

                    <button
                      type="button"
                      disabled={isAdjusting || testCases.length <= 1}
                      onClick={() => {
                        const target = parseInt(customCountInput, 10);
                        if (Number.isFinite(target) && target >= 1 && target < testCases.length) {
                          handleAdjust({ action: 'set', target_count: target });
                        } else {
                          handleAdjust({ action: 'decrease', delta: 5 });
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-45"
                    >
                      <Minus className="w-3.5 h-3.5" /> Decrease Test Cases
                    </button>

                    <button
                      type="button"
                      disabled={isAdjusting || testCases.length >= 200}
                      onClick={() => {
                        const target = parseInt(customCountInput, 10);
                        const addDelta =
                          Number.isFinite(target) && target > testCases.length
                            ? target - testCases.length
                            : 10;
                        handleAdjust({ action: 'increase', delta: addDelta });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-45"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Generate Additional
                    </button>

                    <button
                      type="button"
                      onClick={handleRegenerateSelected}
                      disabled={isProcessing || isAdjusting}
                      className="px-3.5 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-45"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isProcessing || isAdjusting ? 'animate-spin' : ''}`}
                      />
                      <span>
                        {selectedTcIds.length > 0
                          ? `Regenerate Selected (${selectedTcIds.length})`
                          : 'Regenerate All'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isAdjusting || selectedTcIds.length === 0}
                      onClick={handleBulkDeleteCases}
                      className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove Selected ({selectedTcIds.length})
                    </button>
                  </div>
                </div>

                {/* Natural language command + Filters + Sort */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 pt-2 border-t border-indigo-200/70">
                  <div className="lg:col-span-4 flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-indigo-200/80">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={tcSearch}
                      onChange={(e) => {
                        setTcSearch(e.target.value);
                        setCurrentPage(1);
                      }}
                      placeholder="Search ID, title, module, scenario, data..."
                      className="bg-transparent text-xs text-slate-900 focus:outline-none w-full"
                    />
                  </div>

                  <div className="lg:col-span-8 flex flex-wrap items-center gap-2">
                    <select
                      value={categoryFilter}
                      onChange={(e) => {
                        setCategoryFilter(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="px-3 py-2 rounded-xl bg-white border border-indigo-200/80 text-xs font-medium text-slate-800"
                    >
                      <option value="all">All Types ({testCases.length})</option>
                      {Object.entries(result.summary.test_cases_by_category).map(([cat, cnt]) => (
                        <option key={cat} value={cat}>
                          {cat} ({cnt})
                        </option>
                      ))}
                    </select>

                    <select
                      value={priorityFilter}
                      onChange={(e) => {
                        setPriorityFilter(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="px-3 py-2 rounded-xl bg-white border border-indigo-200/80 text-xs font-medium text-slate-800"
                    >
                      <option value="all">All Priorities</option>
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>

                    <select
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="px-3 py-2 rounded-xl bg-white border border-indigo-200/80 text-xs font-medium text-slate-800"
                    >
                      <option value="all">All Statuses</option>
                      <option value="Not Run">Not Run</option>
                      <option value="Passed">Passed</option>
                      <option value="Failed">Failed</option>
                      <option value="Blocked">Blocked</option>
                    </select>

                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as any)}
                      className="px-3 py-2 rounded-xl bg-white border border-indigo-200/80 text-xs font-medium text-slate-800"
                    >
                      <option value="id">Sort: TC ID</option>
                      <option value="priority">Sort: Priority</option>
                      <option value="type">Sort: Test Type</option>
                      <option value="req">Sort: Requirement</option>
                      <option value="module">Sort: Module</option>
                    </select>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (adjustInput.trim()) handleAdjust({ command: adjustInput.trim() });
                      }}
                      className="flex flex-1 min-w-[200px] gap-1.5"
                    >
                      <input
                        type="text"
                        value={adjustInput}
                        onChange={(e) => setAdjustInput(e.target.value)}
                        placeholder="Command (e.g. 'set 100', 'reduce to 30')..."
                        className="flex-1 px-3 py-2 rounded-xl bg-white border border-indigo-200/80 text-xs text-slate-900"
                      />
                      <button
                        type="submit"
                        disabled={isAdjusting || !adjustInput.trim()}
                        className="btn-royal px-3 py-2 text-xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                </div>

                {/* Bulk Selection Action Bar */}
                {selectedTcIds.length > 0 && (
                  <div className="p-3 rounded-xl bg-violet-50 border border-violet-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-violet-900">
                      {selectedTcIds.length} test case(s) selected
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={api.ragExportUrl(result.doc_id, 'xlsx', selectedTcIds)}
                        className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                      >
                        Export Selected Excel
                      </a>
                      <a
                        href={api.ragExportUrl(result.doc_id, 'pdf', selectedTcIds)}
                        className="px-3 py-1 rounded-lg bg-[#0f172a] text-white font-semibold"
                      >
                        Selected PDF
                      </a>
                      <button
                        type="button"
                        onClick={handleBulkDeleteCases}
                        disabled={isAdjusting}
                        className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete Selected
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedTcIds([])}
                        className="text-slate-600 hover:underline px-2"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Paginated Enterprise Table */}
              <div className="saas-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-3 w-8">
                          <input
                            type="checkbox"
                            checked={
                              filteredAndSortedCases.length > 0 &&
                              filteredAndSortedCases.every((c) => selectedTcIds.includes(c.test_case_id))
                            }
                            onChange={toggleSelectAllFiltered}
                            className="accent-violet-700"
                            aria-label="Select all filtered test cases"
                          />
                        </th>
                        <th className="p-3">TC ID</th>
                        <th className="p-3">Req ID</th>
                        <th className="p-3">Module &amp; Title</th>
                        <th className="p-3">Test Data &amp; Expected Result</th>
                        <th className="p-3">Type</th>
                        <th className="p-3">Priority</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {pagedCases.map((tc) => {
                        const checked = selectedTcIds.includes(tc.test_case_id);
                        return (
                          <tr
                            key={tc.test_case_id}
                            className={`hover:bg-slate-50 transition-colors ${checked ? 'bg-violet-50/40' : ''}`}
                          >
                            <td className="p-3 align-top">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTcSelection(tc.test_case_id)}
                                className="accent-violet-700 mt-0.5"
                              />
                            </td>
                            <td className="p-3 align-top font-mono font-bold text-slate-900 whitespace-nowrap">
                              {tc.test_case_id}
                            </td>
                            <td className="p-3 align-top font-mono text-violet-700 whitespace-nowrap">
                              {tc.requirement_id.split(' ')[0]}
                            </td>
                            <td className="p-3 align-top max-w-xs space-y-1">
                              <div className="text-[11px] font-semibold text-slate-500">
                                {tc.module_name || 'General'}
                              </div>
                              <div className="font-bold text-slate-900 leading-snug">
                                {tc.title || tc.test_scenario}
                              </div>
                            </td>
                            <td className="p-3 align-top max-w-md space-y-1">
                              <div className="text-[11px] font-mono text-violet-800 bg-violet-50 px-1.5 py-0.5 rounded inline-block">
                                {tc.test_data}
                              </div>
                              <div className="text-slate-700 leading-snug">{tc.expected_result}</div>
                            </td>
                            <td className="p-3 align-top whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${typePillClass(
                                  tc.test_type
                                )}`}
                              >
                                {tc.test_type}
                              </span>
                            </td>
                            <td className="p-3 align-top whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${priorityPillClass(
                                  tc.priority
                                )}`}
                              >
                                {tc.priority}
                              </span>
                            </td>
                            <td className="p-3 align-top whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusPillClass(
                                  tc.execution_status || 'Not Run'
                                )}`}
                              >
                                {tc.execution_status || 'Not Run'}
                              </span>
                            </td>
                            <td className="p-3 align-top text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                onClick={() => handleOpenDetails(tc)}
                                className="p-1.5 rounded-lg text-violet-700 hover:bg-violet-50"
                                title="View Details & Edit"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSingleCase(tc.test_case_id)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                                title="Delete Test Case"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    Showing {filteredAndSortedCases.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
                    {Math.min(safePage * pageSize, filteredAndSortedCases.length)} of{' '}
                    {filteredAndSortedCases.length} matching test cases
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Prev
                    </button>
                    <span className="font-mono px-2">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            renderEmptyState('No Test Cases Generated Yet')
          ))}

        {/* ==================== TRACEABILITY & QUALITY REVIEW ==================== */}
        {activeTab === 'traceability' &&
          (result ? (
            <div className="space-y-6">
              {/* Quality Metrics */}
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
                    {quality?.covered_requirements ?? 0} of {quality?.total_testable_requirements ?? 0} requirements mapped.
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
                    Semantic grounding verified against retrieved SRS chunks.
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
                    Vague rules flagged &middot; {duplicateRemovedTotal} duplicates removed &middot; {oosItems.length} OOS excluded
                  </p>
                </div>
              </div>

              {/* RTM Matrix Table */}
              <div className="saas-card overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                      <GitBranch className="w-5 h-5 text-violet-600" />
                      Requirement Traceability Matrix (RTM)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Identifies covered, uncovered, and clarification-pending requirements
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="p-3">Req ID</th>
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
                                  : row.coverage_status === 'Not Covered'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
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
                    Out of Scope &amp; Non-Testable Items ({oosItems.length})
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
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

        {/* ==================== 6F. DOWNLOAD & EXPORT PAGE ==================== */}
        {activeTab === 'reports' &&
          (result ? (
            <div className="space-y-6">
              <div className="saas-card p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      Download &amp; Multi-Format Export Center
                    </h2>
                    <p className="text-xs text-slate-500">
                      Download formatted QA deliverables for <strong className="text-slate-800">{result.filename}</strong> ({testCases.length} total, {selectedTcIds.length} selected)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('testcases')}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    Select Specific Test Cases ({selectedTcIds.length})
                  </button>
                </div>

                {/* All Test Cases Export Cards */}
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                    Download All Test Cases ({testCases.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      {
                        fmt: 'xlsx' as const,
                        title: 'Excel Workbook (.xlsx)',
                        desc: '5 formatted sheets: Test Cases, Summary, Clarifications, RTM & Out-of-Scope.',
                        badge: 'Recommended QA Sheet',
                      },
                      {
                        fmt: 'csv' as const,
                        title: 'CSV Flat Table (.csv)',
                        desc: 'UTF-8 spreadsheet export compatible with Excel, Jira & TestRail import.',
                        badge: 'Tabular Export',
                      },
                      {
                        fmt: 'pdf' as const,
                        title: 'PDF Report (.pdf)',
                        desc: 'Print-ready multi-page QA audit & IEEE test specification document.',
                        badge: 'Presentation / Print',
                      },
                      {
                        fmt: 'docx' as const,
                        title: 'Word Document (.docx)',
                        desc: 'Structured Microsoft Word test tables with full 13-field traceability.',
                        badge: 'Editable Spec',
                      },
                    ].map((card) => (
                      <div key={card.fmt} className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-4">
                        <div className="space-y-1.5">
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800">
                            {card.badge}
                          </span>
                          <div className="text-sm font-bold text-slate-900">{card.title}</div>
                          <p className="text-xs text-slate-500 leading-relaxed">{card.desc}</p>
                        </div>
                        <a
                          href={api.ragExportUrl(result.doc_id, card.fmt)}
                          className="btn-royal w-full py-2 px-3 text-xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download All ({card.fmt.toUpperCase()})
                        </a>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Selected Subset Export Row */}
                <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-indigo-950">
                      Download Selected Test Cases ({selectedTcIds.length} chosen)
                    </div>
                    <div className="text-[11px] text-indigo-700">
                      {selectedTcIds.length > 0
                        ? `Exporting subset: ${selectedTcIds.slice(0, 5).join(', ')}${selectedTcIds.length > 5 ? '...' : ''}`
                        : 'Check rows on the Test Cases tab to export only a specific subset.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(['xlsx', 'csv', 'pdf', 'docx'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => {
                          if (selectedTcIds.length === 0) {
                            setActiveTab('testcases');
                          } else {
                            window.location.assign(api.ragExportUrl(result.doc_id, fmt, selectedTcIds));
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          selectedTcIds.length > 0
                            ? 'bg-white border-indigo-300 text-indigo-900 hover:bg-indigo-100'
                            : 'bg-white/60 border-slate-200 text-slate-500 hover:bg-white'
                        }`}
                      >
                        Selected {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            renderEmptyState('Generate Test Cases to Download Reports')
          ))}

        {/* ==================== 6G. PROJECT HISTORY ==================== */}
        {activeTab === 'history' && (
          <div className="saas-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <History className="w-5 h-5 text-violet-600" />
                  Saved Projects &amp; Session History ({recentRuns.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Reopen previously uploaded SRS documents, resume editing test cases, or export stored deliverables.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('upload')}
                className="btn-royal px-4 py-2 text-xs"
              >
                New Upload
              </button>
            </div>

            {recentRuns.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No saved SRS runs yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200">
                {recentRuns.map((run) => (
                  <div
                    key={run.doc_id}
                    className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm truncate">{run.filename}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                          {run.format.toUpperCase()}
                        </span>
                        {result?.doc_id === run.doc_id && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-[10px]">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500">
                        {run.total_requirements} requirements &middot; {run.total_test_cases} test cases &middot;{' '}
                        {run.coverage_pct}% coverage &middot; Grounding {run.grounding_score_pct}%
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={api.ragExportUrl(run.doc_id, 'xlsx')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold"
                      >
                        Excel
                      </a>
                      <a
                        href={api.ragExportUrl(run.doc_id, 'pdf')}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold"
                      >
                        PDF
                      </a>
                      <button
                        type="button"
                        onClick={() => handleLoadSavedRun(run.doc_id, 'testcases')}
                        className="px-3 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white font-semibold"
                      >
                        Reopen Session
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRun(run.doc_id, run.filename)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                        title="Delete Session"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================== SETTINGS & HELP ==================== */}
        {activeTab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 saas-card p-6 space-y-5">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  Engine &amp; API Configuration
                </h2>
                <p className="text-xs text-slate-500">
                  API secrets remain strictly in server environment variables and are never exposed in frontend code.
                </p>
              </div>

              {settingsMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                  {settingsMsg}
                </div>
              )}

              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Pytest Sandbox Timeout (seconds)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={timeoutSec}
                    onChange={(e) => setTimeoutSec(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    GEMINI_API_KEY (Optional Server Secret)
                  </label>
                  <input
                    type="password"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder={settings?.has_gemini ? 'Configured securely on server' : 'Built-in offline RAG engine active'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    OPENAI_API_KEY (Optional Server Secret)
                  </label>
                  <input
                    type="password"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                    placeholder={settings?.has_openai ? 'Configured securely on server' : 'Built-in offline RAG engine active'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 font-mono"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button type="submit" className="btn-royal px-5 py-2.5 text-xs">
                    Save Settings
                  </button>
                  {onOpenCodeTools && (
                    <button
                      type="button"
                      onClick={onOpenCodeTools}
                      className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <Wrench className="w-3.5 h-3.5 text-violet-700" />
                      Open Code &amp; Pytest Sandbox
                    </button>
                  )}
                </div>
              </form>
            </div>

            <div className="lg:col-span-6 saas-card p-6 space-y-4">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-violet-600" />
                Help &amp; Architecture Reference
              </h3>
              <div className="space-y-3 text-xs text-slate-600">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block mb-0.5">RAG Pipeline Flow</strong>
                  Document Upload &rarr; Extraction &rarr; Cleaning &amp; Deduplication &rarr; Embeddings &rarr; FAISS Vector DB &rarr; Context Retrieval &rarr; Grounded Synthesis &rarr; Schema Validation.
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block mb-0.5">Supported Export Deliverables</strong>
                  5-Sheet Excel (.xlsx), UTF-8 CSV (.csv), Print-ready PDF (.pdf), Formatted Word (.docx), and JSON Bundle.
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block mb-0.5">Dynamic Quantity Control</strong>
                  Choose preset quantities (5, 10, 20, 50) or enter custom counts (1–100); increase without duplicates or decrease while preserving pinned/high-priority rows.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 404 UNKNOWN ROUTE FALLBACK ==================== */}
        {activeTab === 'not_found' && (
          <div className="saas-card p-10 text-center space-y-4 max-w-xl mx-auto">
            <div className="text-4xl font-extrabold text-indigo-700 font-mono">404</div>
            <h2 className="text-lg font-bold text-slate-900">Page Not Found</h2>
            <p className="text-xs sm:text-sm text-slate-500">
              The requested workspace route does not exist. Use the sidebar or button below to return cleanly.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="btn-royal px-5 py-2.5 text-xs sm:text-sm"
            >
              Return to Dashboard
            </button>
          </div>
        )}
      </div>

      {/* Enterprise Footer */}
      <footer className="mt-auto border-t border-slate-200 bg-white px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="font-semibold text-slate-700">System Status: All Systems Operational</span>
          <span className="hidden sm:inline text-slate-400">
            &middot; FAISS Vector Store &amp; Multi-Format Exporters Ready
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-slate-600">RAG TestCase Studio v2.5.0</span>
          <span className="hidden md:inline text-slate-400">TestPilot AI</span>
        </div>
      </footer>

      {/* ==================== 6E. TEST CASE DETAILS & EDITOR MODAL ==================== */}
      {detailCase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4">
          <form
            onSubmit={handleSaveCaseEdit}
            className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-[#0f172a] text-white font-mono text-xs font-bold">
                    {detailCase.test_case_id}
                  </span>
                  <span className="text-xs font-mono text-violet-700 font-semibold">
                    {detailCase.requirement_id}
                  </span>
                </div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 mt-1">
                  Test Case Details &amp; Traceability Editor
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailCase(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Test Case Title</label>
                  <input
                    type="text"
                    value={editForm.title || ''}
                    onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Module Name</label>
                  <input
                    type="text"
                    value={editForm.module_name || ''}
                    onChange={(e) => setEditForm({ ...editForm, module_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Test Type</label>
                  <select
                    value={editForm.test_type || 'Functional'}
                    onChange={(e) => setEditForm({ ...editForm, test_type: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  >
                    {ALL_TEST_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Priority</label>
                  <select
                    value={editForm.priority || 'Medium'}
                    onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  >
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Execution Status</label>
                  <select
                    value={editForm.execution_status || 'Not Run'}
                    onChange={(e) => setEditForm({ ...editForm, execution_status: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  >
                    <option value="Not Run">Not Run</option>
                    <option value="Passed">Passed</option>
                    <option value="Failed">Failed</option>
                    <option value="Blocked">Blocked</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Test Scenario</label>
                <input
                  type="text"
                  value={editForm.test_scenario || ''}
                  onChange={(e) => setEditForm({ ...editForm, test_scenario: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Preconditions</label>
                  <input
                    type="text"
                    value={editForm.preconditions || ''}
                    onChange={(e) => setEditForm({ ...editForm, preconditions: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Test Data</label>
                  <input
                    type="text"
                    value={editForm.test_data || ''}
                    onChange={(e) => setEditForm({ ...editForm, test_data: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-violet-900"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Step-by-Step Test Steps</label>
                <textarea
                  rows={4}
                  value={editForm.test_steps || ''}
                  onChange={(e) => setEditForm({ ...editForm, test_steps: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-emerald-700 block mb-1">Expected Result</label>
                  <textarea
                    rows={2}
                    value={editForm.expected_result || ''}
                    onChange={(e) => setEditForm({ ...editForm, expected_result: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Actual Result (Editable)</label>
                  <textarea
                    rows={2}
                    value={editForm.actual_result || ''}
                    onChange={(e) => setEditForm({ ...editForm, actual_result: e.target.value })}
                    placeholder="Record observed test output..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-500 block mb-1">Retrieved RAG Source Traceability</label>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-slate-700 whitespace-pre-wrap">
                  {detailCase.source_traceability}
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleDeleteSingleCase(detailCase.test_case_id)}
                className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Test Case
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDetailCase(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                >
                  Close
                </button>
                <button type="submit" disabled={isSavingEdit} className="btn-royal px-5 py-2 text-xs">
                  {isSavingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
