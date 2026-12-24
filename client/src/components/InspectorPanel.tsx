import React, { useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FlaskConical,
  Loader2,
  MessageSquareCode,
  Send,
  ShieldAlert,
  SkipForward,
} from 'lucide-react';
import type {
  AgentTraceStep,
  RagAnswer,
  RepoSession,
  ReviewFinding,
  Severity,
  TestSuiteResult,
} from '../types';

export type InspectorTab = 'findings' | 'qa' | 'tests' | 'trace';

interface InspectorPanelProps {
  session: RepoSession | null;
  resolvedIds: Set<string>;
  sevFilter: 'all' | Severity;
  onSevFilterChange: (sev: 'all' | Severity) => void;
  liveTrace: AgentTraceStep[];
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onJumpToLocation: (filePath: string, startLine: number, endLine: number) => void;
  qaHistory: RagAnswer[];
  onAskQuestion: (question: string) => Promise<void>;
  isAsking: boolean;
  testResult: TestSuiteResult | null;
  isGeneratingTests: boolean;
  selectedFilePath: string | null;
  onGenerateTests: (filePath: string, scenario?: string) => void;
}

const SEV_DOT: Record<Severity, string> = {
  critical: 'bg-rose-500',
  high: 'bg-orange-500',
  medium: 'bg-amber-400',
  low: 'bg-zinc-500',
};

function renderFormattedText(text: string): React.ReactNode {
  return text.split('\n').map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
    return (
      <div key={lineIdx} className={line.trim() === '' ? 'h-2' : ''}>
        {parts.map((part, i) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={i} className="font-semibold text-zinc-900 dark:text-zinc-100">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith('`') && part.endsWith('`')) {
            return (
              <code
                key={i}
                className="rounded bg-zinc-200/80 px-1 py-0.5 font-mono text-[11px] text-sky-700 dark:bg-zinc-900 dark:text-sky-300"
              >
                {part.slice(1, -1)}
              </code>
            );
          }
          if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
            return (
              <em key={i} className="italic text-zinc-500 dark:text-zinc-400">
                {part.slice(1, -1)}
              </em>
            );
          }
          return <React.Fragment key={i}>{part}</React.Fragment>;
        })}
      </div>
    );
  });
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  session,
  resolvedIds,
  sevFilter,
  onSevFilterChange,
  liveTrace,
  activeTab,
  onTabChange,
  onJumpToLocation,
  qaHistory,
  onAskQuestion,
  isAsking,
  testResult,
  isGeneratingTests,
  selectedFilePath,
  onGenerateTests,
}) => {
  const [question, setQuestion] = useState('');
  const [testScenario, setTestScenario] = useState('');
  const [copiedTest, setCopiedTest] = useState(false);

  const findings = session?.findings || [];
  const openFindings = findings.filter((f) => !resolvedIds.has(f.id));
  const filteredFindings =
    sevFilter === 'all' ? findings : findings.filter((f) => f.severity === sevFilter);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || isAsking) return;
    const q = question.trim();
    setQuestion('');
    await onAskQuestion(q);
  };

  const handleTestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFilePath || isGeneratingTests) return;
    onGenerateTests(selectedFilePath, testScenario.trim() || undefined);
  };

  const traceSteps = liveTrace.length > 0 ? liveTrace : session?.trace || [];

  return (
    <div className="flex h-full flex-col border-l border-zinc-200 bg-zinc-50 dark:border-zinc-800/90 dark:bg-[#0C0C0F]">
      {/* Inspector Tabs */}
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-zinc-200 px-2 dark:border-zinc-800/90">
        {(
          [
            { id: 'findings', label: 'Review', icon: ShieldAlert, count: openFindings.length },
            { id: 'qa', label: 'Ask Repo', icon: MessageSquareCode, count: qaHistory.length || undefined },
            { id: 'tests', label: 'Tests', icon: FlaskConical, count: testResult?.testCases.length },
            { id: 'trace', label: 'Trace', icon: Activity, count: traceSteps.length || undefined },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-zinc-200/90 text-zinc-950 dark:bg-zinc-800/80 dark:text-zinc-100'
                  : 'text-zinc-500 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`rounded px-1 font-mono text-[10px] ${
                    active
                      ? 'bg-white text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200'
                      : 'bg-zinc-200/70 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-500'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: REVIEW FINDINGS */}
      {activeTab === 'findings' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center gap-1.5 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800/70">
            {(['all', 'critical', 'high', 'medium', 'low'] as const).map((level) => (
              <button
                key={level}
                onClick={() => onSevFilterChange(level)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize transition ${
                  sevFilter === level
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'bg-zinc-200/70 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {level}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-2.5 overflow-auto p-3">
            {filteredFindings.length === 0 ? (
              <div className="rounded-md border border-zinc-200 bg-white p-4 text-center text-xs text-zinc-500 dark:border-zinc-800/80 dark:bg-zinc-950/60">
                No issues detected for this filter.
              </div>
            ) : (
              filteredFindings.map((f: ReviewFinding) => {
                const isResolved = resolvedIds.has(f.id);
                return (
                  <button
                    key={f.id}
                    onClick={() => onJumpToLocation(f.filePath, f.startLine, f.endLine)}
                    className={`w-full rounded-md border p-3 text-left transition ${
                      isResolved
                        ? 'border-emerald-500/30 bg-emerald-500/[0.05] opacity-75'
                        : 'border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800/90 dark:bg-[#111114] dark:hover:border-zinc-700 dark:hover:bg-[#151519]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isResolved ? 'bg-emerald-500' : SEV_DOT[f.severity]
                        }`}
                      />
                      <span
                        className={`truncate text-xs font-medium ${
                          isResolved
                            ? 'line-through text-zinc-500'
                            : 'text-zinc-900 dark:text-zinc-100'
                        }`}
                      >
                        {f.title}
                      </span>
                      <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-600" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[10.5px] text-zinc-500">
                      <span className="truncate text-zinc-600 dark:text-zinc-400">
                        {f.filePath}:{f.startLine}
                      </span>
                      {isResolved && (
                        <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1 text-[10px] text-emerald-600 dark:text-emerald-400">
                          FIXED
                        </span>
                      )}
                      {f.cwe && !isResolved && (
                        <span className="rounded border border-zinc-200 px-1 text-[10px] dark:border-zinc-800">
                          {f.cwe}
                        </span>
                      )}
                      <span className="ml-auto uppercase">{f.category}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {f.description}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ASK REPO (HYBRID RAG) */}
      {activeTab === 'qa' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-3 overflow-auto p-3">
            {qaHistory.length === 0 && (
              <div className="rounded-md border border-dashed border-zinc-300 bg-white/70 p-4 text-center dark:border-zinc-800 dark:bg-[#111114]/60">
                <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                  Ask your own question about{' '}
                  <span className="font-mono">{session?.name || 'this repo'}</span>
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Type any question below (e.g. how a specific route, function, or file works).
                  RepoLens searches the real indexed code and cites exact line numbers.
                </p>
              </div>
            )}

            {qaHistory.map((item, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800/90 dark:bg-[#111114]"
              >
                <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  {item.question}
                </div>
                <div className="space-y-0.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {renderFormattedText(item.answer)}
                </div>

                {item.citations.length > 0 && (
                  <div className="space-y-1.5 border-t border-zinc-200 pt-2 dark:border-zinc-800/80">
                    <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
                      <span>RETRIEVED CITATIONS (TOP-{item.citations.length})</span>
                      <span>
                        {item.retrievalLatencyMs}ms retrieval · {item.latencyMs}ms total
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {item.citations.map((hit) => (
                        <button
                          key={hit.chunkId}
                          onClick={() =>
                            onJumpToLocation(hit.filePath, hit.startLine, hit.endLine)
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[10.5px] text-sky-700 transition hover:border-sky-500/40 hover:bg-sky-500/10 dark:border-zinc-800 dark:bg-zinc-950 dark:text-sky-300"
                          title={`BM25: ${hit.bm25Score} | Vector: ${hit.vectorScore} | RRF: ${hit.rrfScore}`}
                        >
                          <span>
                            {hit.filePath}:{hit.startLine}-{hit.endLine}
                          </span>
                          <span className="text-[9.5px] text-zinc-500">
                            rrf {hit.rrfScore.toFixed(3)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleAsk} className="border-t border-zinc-200 p-3 dark:border-zinc-800/90">
            <div className="flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 focus-within:border-zinc-500 dark:border-zinc-800 dark:bg-[#09090B] dark:focus-within:border-zinc-600">
              <input
                id="rag-question-input"
                name="ragQuestion"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question about this codebase..."
                className="flex-1 bg-transparent text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
                disabled={!session || isAsking}
              />
              <button
                type="submit"
                disabled={!session || !question.trim() || isAsking}
                className="inline-flex h-6 w-6 items-center justify-center rounded bg-zinc-900 text-white transition hover:bg-zinc-800 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
              >
                {isAsking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: UNIT TEST GENERATOR */}
      {activeTab === 'tests' && (
        <div className="flex flex-1 flex-col gap-3 overflow-hidden p-3">
          <form
            onSubmit={handleTestSubmit}
            className="space-y-2 rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-[#111114]"
          >
            <div className="flex items-center justify-between font-mono text-[10.5px] text-zinc-500">
              <span>TARGET FILE</span>
              <span className="truncate text-zinc-800 dark:text-zinc-200">
                {selectedFilePath || 'Select a file'}
              </span>
            </div>
            <input
              id="test-scenario-input"
              name="testScenario"
              type="text"
              value={testScenario}
              onChange={(e) => setTestScenario(e.target.value)}
              placeholder="What do you want to test? (e.g. invalid input, SQLi guard...)"
              className="w-full rounded-md border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={!selectedFilePath || isGeneratingTests}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              {isGeneratingTests ? 'Generating...' : 'Generate Custom Unit Tests'}
            </button>
          </form>

          {isGeneratingTests && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-500 dark:text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Building unit test suite...
            </div>
          )}

          {testResult && !isGeneratingTests && (
            <div className="flex flex-1 flex-col gap-2.5 overflow-hidden">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    {testResult.testFileName}
                  </div>
                  <div className="font-mono text-[10.5px] text-zinc-500">
                    {testResult.framework} · {testResult.mode} · {testResult.latencyMs}ms
                  </div>
                </div>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(testResult.code);
                    setCopiedTest(true);
                    setTimeout(() => setCopiedTest(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {copiedTest ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedTest ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {testResult.testCases.map((tc, i) => (
                  <span
                    key={i}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      tc.type === 'security'
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                        : tc.type === 'edge-case'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {tc.type}: {tc.name}
                  </span>
                ))}
              </div>

              <pre className="flex-1 overflow-auto rounded-md border border-zinc-200 bg-white p-3 font-mono text-[11.5px] leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-200">
                {testResult.code}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: MULTI-AGENT TRACE & TELEMETRY */}
      {activeTab === 'trace' && (
        <div className="flex-1 space-y-3 overflow-auto p-3">
          {session && (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-[#111114]">
                <div className="font-mono text-[10px] text-zinc-500">TOTAL PIPELINE</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {session.telemetry.totalDurationMs} ms
                </div>
              </div>
              <div className="rounded-md border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-[#111114]">
                <div className="font-mono text-[10px] text-zinc-500">INDEXED CHUNKS</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {session.telemetry.chunksCreated} ({session.telemetry.totalLines} LOC)
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            {traceSteps.map((step) => (
              <div
                key={step.node}
                className="rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800/90 dark:bg-[#111114]"
              >
                <div className="flex items-center gap-2">
                  {step.status === 'completed' && (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                  )}
                  {step.status === 'running' && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500 dark:text-sky-400" />
                  )}
                  {step.status === 'skipped' && (
                    <SkipForward className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
                  )}
                  <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    {step.label}
                  </span>
                  <span className="ml-auto inline-flex items-center gap-1 font-mono text-[10.5px] text-zinc-500">
                    <Clock className="h-3 w-3" />
                    {step.durationMs}ms
                  </span>
                </div>
                <div className="mt-1 font-mono text-[10.5px] text-zinc-500">node: {step.node}</div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {step.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
