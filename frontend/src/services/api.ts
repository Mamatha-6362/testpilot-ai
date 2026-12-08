import {
  Project,
  ProjectFile,
  Requirement,
  RagChunk,
  RagIndexStatus,
  TestCase,
  TestRun,
  Patch,
  EvaluationMetric,
  AppSettings,
  RagPipelineResult,
  RagRunSummaryItem,
  RagGeneratedTestCase,
} from '../types';

const envApiBase = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL;
export const API_BASE = (envApiBase ? envApiBase.replace(/\/+$/, '') : '/api');

async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  retries = 2,
  delayMs = 2000
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Backend server is unreachable or starting up.');
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const res = await fetchWithRetry(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let errorDetail = res.statusText;
    try {
      const errJson = await res.json();
      errorDetail = errJson.detail || JSON.stringify(errJson);
    } catch {
      // ignore
    }
    throw new Error(errorDetail || `HTTP Error ${res.status}`);
  }

  return res.json();
}

export const api = {
  // Health
  getHealth: () => request<{ status: string; app: string; timestamp: string; provider: any }>('/health'),

  // Projects
  getProjects: () => request<Project[]>('/projects'),
  getProject: (id: string) => request<Project>(`/projects/${id}`),
  createProject: (data: { name: string; language?: string; description?: string }) =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify(data) }),
  deleteProject: (id: string) => request<{ status: string; id: string }>(`/projects/${id}`, { method: 'DELETE' }),
  loadDemoProject: () => request<Project>('/projects/demo/load', { method: 'POST' }),

  // Files & Uploads
  getFiles: (projectId: string) => request<{ files: ProjectFile[] }>(`/projects/${projectId}/files`),
  getFileContent: (projectId: string, path: string) =>
    request<{ path: string; content: string }>(`/projects/${projectId}/file-content?path=${encodeURIComponent(path)}`),
  uploadFiles: async (projectId: string, files: FileList | File[]) => {
    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
      formData.append('files', files[i]);
    }
    const res = await fetch(`${API_BASE}/projects/${projectId}/upload-files`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) throw new Error('File upload failed');
    return res.json();
  },
  uploadZip: async (projectId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE}/projects/${projectId}/upload-zip`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) throw new Error('ZIP upload failed');
    return res.json();
  },

  // Requirements
  getRequirements: (projectId: string) => request<Requirement[]>(`/projects/${projectId}/requirements`),
  addRequirement: (projectId: string, content: string, sourceType = 'text') =>
    request<Requirement>(`/projects/${projectId}/requirements`, {
      method: 'POST',
      body: JSON.stringify({ content, source_type: sourceType }),
    }),
  clearRequirements: (projectId: string) =>
    request<{ status: string; project_id: string }>(`/projects/${projectId}/requirements`, {
      method: 'DELETE',
    }),
  uploadRequirements: async (
    projectId: string,
    opts: {
      file?: File | null;
      requirementsText?: string;
      replaceExisting?: boolean;
      autoGenerate?: boolean;
      targetCount?: number;
      types?: string[];
    }
  ) => {
    const formData = new FormData();
    if (opts.file) {
      formData.append('file', opts.file);
    }
    formData.append('requirements_text', opts.requirementsText || '');
    formData.append('replace_existing', String(opts.replaceExisting ?? true));
    formData.append('auto_generate', String(opts.autoGenerate ?? true));
    formData.append('target_count', String(opts.targetCount ?? 6));
    formData.append('types', (opts.types || ['positive', 'boundary', 'negative', 'exception', 'regression']).join(','));

    const res = await fetch(`${API_BASE}/projects/${projectId}/upload-requirements`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const err = await res.json();
        detail = err.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail || 'Requirement upload failed');
    }
    return res.json() as Promise<{
      status: string;
      filename: string;
      format: string;
      char_count: number;
      line_count: number;
      extracted_text: string;
      requirement: Requirement;
      test_cases: TestCase[];
    }>;
  },

  // Screenshots
  uploadScreenshot: async (projectId: string, file: File, description = '') => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('description', description);
    const res = await fetch(`${API_BASE}/projects/${projectId}/screenshot`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) throw new Error('Screenshot upload failed');
    return res.json();
  },

  // RAG & Indexing
  indexProject: (projectId: string) =>
    request<RagIndexStatus>(`/projects/${projectId}/index`, { method: 'POST' }),
  getChunks: (projectId: string, query?: string) => {
    const url = query
      ? `/projects/${projectId}/chunks?query=${encodeURIComponent(query)}`
      : `/projects/${projectId}/chunks`;
    return request<{ chunks: RagChunk[]; query?: string }>(url);
  },

  // Test Cases
  generateTests: (
    projectId: string,
    types: string[] = ['positive', 'boundary', 'negative', 'exception', 'regression'],
    targetCount = 6,
    customInstruction = ''
  ) =>
    request<TestCase[]>(`/projects/${projectId}/generate-tests`, {
      method: 'POST',
      body: JSON.stringify({ types, target_count: targetCount, custom_instruction: customInstruction }),
    }),
  adjustTests: (
    projectId: string,
    payload: {
      command?: string;
      action?: 'increase' | 'decrease' | 'set';
      delta?: number;
      target_count?: number;
      types?: string[];
    }
  ) =>
    request<{
      previous_count: number;
      new_count: number;
      action_taken: string;
      message: string;
      test_cases: TestCase[];
    }>(`/projects/${projectId}/adjust-tests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTests: (projectId: string) => request<TestCase[]>(`/projects/${projectId}/tests`),
  updateTest: (projectId: string, testId: string, data: Partial<TestCase>) =>
    request<TestCase>(`/projects/${projectId}/tests/${testId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteTest: (projectId: string, testId: string) =>
    request<{ status: string; id: string }>(`/projects/${projectId}/tests/${testId}`, {
      method: 'DELETE',
    }),

  // Test Runs
  runTests: (projectId: string, specificTest?: string, runType = 'initial') =>
    request<TestRun>(
      `/projects/${projectId}/runs?run_type=${runType}${specificTest ? `&specific_test=${encodeURIComponent(specificTest)}` : ''}`,
      { method: 'POST' }
    ),
  getRuns: (projectId: string) => request<TestRun[]>(`/projects/${projectId}/runs`),
  getRun: (projectId: string, runId: string) => request<TestRun>(`/projects/${projectId}/runs/${runId}`),

  // Patches
  generatePatch: (projectId: string, failedTestName?: string) =>
    request<Patch>(`/projects/${projectId}/generate-patch`, {
      method: 'POST',
      body: JSON.stringify({ failed_test_name: failedTestName }),
    }),
  getPatches: (projectId: string) => request<Patch[]>(`/projects/${projectId}/patches`),
  applyPatch: (projectId: string, patchId: string) =>
    request<{ status: string; patch_id: string; backup_name: string; message: string }>(
      `/projects/${projectId}/apply-patch?patch_id=${patchId}`,
      { method: 'POST' }
    ),
  rejectPatch: (projectId: string, patchId: string) =>
    request<{ status: string; patch_id: string }>(
      `/projects/${projectId}/reject-patch?patch_id=${patchId}`,
      { method: 'POST' }
    ),

  // Evaluation
  getEvaluationMetrics: () => request<EvaluationMetric[]>('/evaluation/metrics'),

  // Settings
  getSettings: () => request<AppSettings>('/settings'),
  updateSettings: (data: Partial<AppSettings & { gemini_api_key?: string; openai_api_key?: string }>) =>
    request<AppSettings>('/settings', { method: 'POST', body: JSON.stringify(data) }),

  // Exports
  exportUrl: (projectId: string, format: 'json' | 'csv' | 'pytest') =>
    `${API_BASE}/projects/${projectId}/export/${format}`,

  // Zero-Prompt & Configurable RAG Document / Text -> Test Case Pipeline
  generateFromDocument: async (
    file: File,
    targetCount?: number,
    selectedReqIds?: string[],
    selectedTypes?: string[]
  ): Promise<RagPipelineResult> => {
    const formData = new FormData();
    formData.append('file', file);
    if (targetCount !== undefined) {
      formData.append('target_count', String(targetCount));
    }
    if (selectedReqIds && selectedReqIds.length > 0) {
      formData.append('selected_req_ids', JSON.stringify(selectedReqIds));
    }
    if (selectedTypes && selectedTypes.length > 0) {
      formData.append('selected_types', JSON.stringify(selectedTypes));
    }
    const res = await fetchWithRetry(`${API_BASE}/rag/generate`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const err = await res.json();
        detail = err.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail || 'Failed to process uploaded requirements document');
    }
    return res.json();
  },
  generateFromText: (payload: {
    title?: string;
    requirements_text: string;
    target_count?: number;
    selected_types?: string[];
  }) =>
    request<RagPipelineResult>('/rag/generate-text', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ragExportUrl: (docId: string, format: 'xlsx' | 'csv' | 'pdf' | 'docx' | 'json', selectedIds?: string[]) => {
    const base = `${API_BASE}/rag/export/${docId}/${format}`;
    if (selectedIds && selectedIds.length > 0) {
      return `${base}?selected_ids=${encodeURIComponent(selectedIds.join(','))}`;
    }
    return base;
  },
  getRagRuns: () => request<RagRunSummaryItem[]>('/rag/runs'),
  getRagRun: (docId: string) => request<RagPipelineResult>(`/rag/runs/${docId}`),
  deleteRagRun: (docId: string) =>
    request<{ status: string; doc_id: string }>(`/rag/runs/${docId}`, { method: 'DELETE' }),
  searchRagRun: (docId: string, query: string, topK = 6) =>
    request<{
      doc_id: string;
      query: string;
      vector_store: string;
      matches: Array<{
        req_id: string;
        source_file: string;
        location: string;
        clean_text: string;
        importance_score: number;
        is_ambiguous: boolean;
        ambiguity_reason: string;
        score: number;
      }>;
    }>(`/rag/search/${docId}?query=${encodeURIComponent(query)}&top_k=${topK}`, {
      method: 'POST',
    }),
  askRagQuestion: (docId: string, question: string, topK = 5) =>
    request<{
      doc_id: string;
      question: string;
      grounded: boolean;
      answer: string;
      citations: Array<{
        req_id: string;
        source_file: string;
        location: string;
        clean_text: string;
        importance_score: number;
        is_ambiguous: boolean;
        ambiguity_reason: string;
        score: number;
      }>;
      related_test_cases: Array<{
        test_case_id: string;
        title: string;
        test_type: string;
        priority: string;
        requirement_id: string;
      }>;
      encoder_backend: string;
    }>(`/rag/qa/${docId}`, {
      method: 'POST',
      body: JSON.stringify({ question, top_k: topK }),
    }),
  adjustRagRun: (
    docId: string,
    payload: {
      action?: 'increase' | 'decrease' | 'set';
      delta?: number;
      target_count?: number;
      keep_ids?: string[];
      remove_ids?: string[];
      command?: string;
    }
  ) =>
    request<RagPipelineResult>(`/rag/adjust/${docId}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  regenerateSelectedRagTestCases: (docId: string, testCaseIds: string[]) =>
    request<RagPipelineResult>(`/rag/runs/${docId}/testcases/regenerate-selected`, {
      method: 'POST',
      body: JSON.stringify({ test_case_ids: testCaseIds }),
    }),
  regenerateRagRun: (
    docId: string,
    payload: { target_count?: number; selected_req_ids?: string[]; selected_types?: string[] } = {}
  ) =>
    request<RagPipelineResult>(`/rag/runs/${docId}/regenerate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRagTestCase: (
    docId: string,
    tcId: string,
    payload: Partial<RagGeneratedTestCase>
  ) =>
    request<RagPipelineResult>(`/rag/runs/${docId}/testcases/${encodeURIComponent(tcId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRagTestCase: (docId: string, tcId: string) =>
    request<RagPipelineResult>(`/rag/runs/${docId}/testcases/${encodeURIComponent(tcId)}`, {
      method: 'DELETE',
    }),
  bulkDeleteRagTestCases: (docId: string, testCaseIds: string[]) =>
    request<RagPipelineResult>(`/rag/runs/${docId}/testcases/bulk-delete`, {
      method: 'POST',
      body: JSON.stringify({ test_case_ids: testCaseIds }),
    }),
};
