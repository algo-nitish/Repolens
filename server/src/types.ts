export type Severity = 'critical' | 'high' | 'medium' | 'low';

export interface RepoFile {
  path: string;
  language: string;
  size: number;
  lines: number;
  content: string;
  patch?: string;
}

export interface CodeChunk {
  id: string;
  filePath: string;
  language: string;
  startLine: number;
  endLine: number;
  symbol?: string;
  content: string;
  tokens: string[];
}

export interface ReviewFinding {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  severity: Severity;
  category: 'security' | 'bug' | 'performance' | 'reliability' | 'maintainability';
  cwe?: string;
  title: string;
  description: string;
  suggestion: string;
  diffBefore?: string;
  diffAfter?: string;
  agent: 'static-analyzer' | 'gemini-reviewer';
}

export interface AgentTraceStep {
  node: string;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'error';
  startedAt: number;
  durationMs: number;
  detail: string;
  metadata?: Record<string, string | number>;
}

export interface RetrievalHit {
  chunkId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  symbol?: string;
  bm25Score: number;
  vectorScore: number;
  rrfScore: number;
  snippet: string;
}

export interface RagAnswer {
  question: string;
  answer: string;
  citations: RetrievalHit[];
  mode: 'gemini' | 'local-hybrid-rag';
  latencyMs: number;
  retrievalLatencyMs: number;
  estimatedTokens: number;
}

export interface TestSuiteResult {
  filePath: string;
  framework: 'vitest' | 'jest' | 'pytest' | 'junit5' | 'go-test' | 'cargo-test';
  testFileName: string;
  code: string;
  testCases: { name: string; type: 'happy-path' | 'edge-case' | 'security' }[];
  mode: 'gemini' | 'local-ast';
  latencyMs: number;
}

export interface TelemetryMetrics {
  ingestDurationMs: number;
  chunkDurationMs: number;
  auditDurationMs: number;
  totalDurationMs: number;
  filesIndexed: number;
  totalLines: number;
  chunksCreated: number;
  findingsCount: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  llmMode: 'gemini-2.5-flash' | 'local-engine';
}

export interface RepoSession {
  id: string;
  name: string;
  owner: string;
  repo: string;
  branch: string;
  url: string;
  isPullRequest: boolean;
  prNumber?: number;
  prTitle?: string;
  indexedAt: string;
  files: RepoFile[];
  chunks: CodeChunk[];
  findings: ReviewFinding[];
  trace: AgentTraceStep[];
  telemetry: TelemetryMetrics;
}
