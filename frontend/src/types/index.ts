export interface Project {
  id: string;
  name: string;
  language: string;
  description: string;
  root_path: string;
  indexed_at?: string;
  file_count: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  path: string;
  name: string;
  size: number;
  is_test: boolean;
}

export interface Requirement {
  id: string;
  project_id: string;
  content: string;
  source_type: string;
  created_at: string;
}

export interface RagChunk {
  id?: string;
  project_id?: string;
  file_path: string;
  start_line: number;
  end_line: number;
  content: string;
  score?: number;
  is_filtered?: boolean;
  filter_reason?: string;
  created_at?: string;
}

export interface RagIndexStatus {
  project_id: string;
  indexed_chunks: number;
  filtered_chunks: number;
  total_files: number;
  indexed_at: string;
  cleaning_logs: string[];
}

export interface TestCase {
  id: string;
  project_id: string;
  test_uid: string;
  title: string;
  objective: string;
  type: 'positive' | 'boundary' | 'negative' | 'exception' | 'regression';
  priority: 'high' | 'medium' | 'low';
  preconditions: string;
  steps: string;
  expected_result: string;
  test_code: string;
  rationale: string;
  confidence: number;
  evidence_snippets: RagChunk[];
  status: string;
  created_at: string;
}

export interface TestResult {
  id: string;
  run_id: string;
  project_id: string;
  test_name: string;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  duration: number;
  error_category: string;
  expected_value: string;
  actual_value: string;
  explanation: string;
  traceback: string;
  source_file: string;
  source_line: number;
  created_at: string;
}

export interface TestRun {
  id: string;
  project_id: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'timed_out';
  passed_count: number;
  failed_count: number;
  error_count: number;
  skipped_count: number;
  total_count: number;
  duration_seconds: number;
  stdout: string;
  stderr: string;
  run_type: 'initial' | 'verification';
  created_at: string;
  results: TestResult[];
}

export interface Patch {
  id: string;
  project_id: string;
  run_id?: string;
  title: string;
  root_cause_explanation: string;
  diff_content: string;
  target_file: string;
  status: 'pending' | 'applied' | 'rejected';
  backup_id?: string;
  created_at: string;
}

export interface EvaluationMetric {
  fraction: string;
  method: string;
  requirement_coverage_pct: number;
  valid_test_rate_pct: number;
  failure_localization_pct: number;
  patch_acceptance_pct: number;
  runs_count: number;
  notes: string;
}

export interface AppSettings {
  active_engine: string;
  provider_message: string;
  has_gemini: boolean;
  has_openai: boolean;
  pytest_timeout_seconds: number;
}

export interface RagGeneratedTestCase {
  test_case_id: string;
  requirement_id: string;
  requirement_source_ref?: string;
  title?: string;
  module_name?: string;
  test_scenario: string;
  description: string;
  preconditions: string;
  test_steps: string;
  test_data: string;
  expected_result: string;
  actual_result?: string;
  test_type: string;
  priority: string;
  execution_status?: string;
  needs_clarification?: boolean;
  clarification_note?: string;
  source_traceability?: string;
  test_code?: string;
}

export interface RagInsufficientRequirement {
  req_id: string;
  source_reference: string;
  requirement_text: string;
  reason: string;
}

export interface RagOutOfScopeItem {
  item_id: string;
  classification: string;
  source_file: string;
  location: string;
  text: string;
  reason: string;
}

export interface RagTraceabilityRow {
  req_id: string;
  category: string;
  location: string;
  requirement_text: string;
  importance_score: number;
  mapped_test_case_ids: string[];
  test_count: number;
  test_types_covered: string[];
  coverage_status: string;
}

export interface RagQualityEvaluation {
  requirement_coverage_pct: number;
  covered_requirements: number;
  total_testable_requirements: number;
  traceability_completeness_pct: number;
  grounding_score_pct: number;
  duplicates_removed: number;
  out_of_scope_excluded_count: number;
  requirement_categories: Record<string, number>;
}

export interface RagRunSummaryItem {
  doc_id: string;
  filename: string;
  format: string;
  total_requirements: number;
  total_test_cases: number;
  coverage_pct: number;
  grounding_score_pct: number;
  created_at: string;
}

export interface RagPipelineResult {
  doc_id: string;
  filename: string;
  format: string;
  used_ocr: boolean;
  warnings: string[];
  encoder_backend: string;
  vector_store: string;
  summary: {
    total_requirements_identified: number;
    total_test_cases_generated: number;
    test_cases_by_category: Record<string, number>;
    insufficient_info_count: number;
    out_of_scope_and_non_testable_count?: number;
    cleaning_stats: {
      raw_lines: number;
      noise_removed: number;
      empty_removed: number;
      exact_duplicates_removed: number;
      semantic_duplicates_removed: number;
      irrelevant_filtered: number;
      out_of_scope_count?: number;
      non_testable_count?: number;
    };
    quality_evaluation?: RagQualityEvaluation;
  };
  cleaning_logs: string[];
  requirements: Array<{
    req_id: string;
    category?: string;
    source_file: string;
    location: string;
    clean_text: string;
    importance_score: number;
    has_constraints: boolean;
    has_negative_rule: boolean;
    has_security_context: boolean;
    is_ambiguous: boolean;
    ambiguity_reason: string;
  }>;
  insufficient_requirements: RagInsufficientRequirement[];
  out_of_scope_and_non_testable?: RagOutOfScopeItem[];
  traceability_matrix?: RagTraceabilityRow[];
  test_cases: RagGeneratedTestCase[];
  extracted_text: string;
}
