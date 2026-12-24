import React, { useEffect, useMemo, useState } from 'react';
import {
  FileCode2,
  GitBranch,
  GitPullRequest,
  KeyRound,
  Loader2,
  Moon,
  Search,
  Settings,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { CodeViewer } from './components/CodeViewer';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import type {
  AgentTraceStep,
  RagAnswer,
  RepoSession,
  ReviewFinding,
  Severity,
  TestSuiteResult,
} from './types';

function computeHealthGrade(counts: {
  critical: number;
  high: number;
  medium: number;
  low: number;
}): { grade: string; score: number; color: string } {
  const penalty = counts.critical * 22 + counts.high * 10 + counts.medium * 4 + counts.low * 1;
  const score = Math.max(15, 100 - penalty);
  if (score >= 90) return { grade: 'A', score, color: 'text-emerald-600 dark:text-emerald-400' };
  if (score >= 75) return { grade: 'B', score, color: 'text-sky-600 dark:text-sky-400' };
  if (score >= 55) return { grade: 'C', score, color: 'text-amber-600 dark:text-amber-400' };
  return { grade: 'D', score, color: 'text-rose-600 dark:text-rose-400' };
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('repolens_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [repoInput, setRepoInput] = useState('');
  const [session, setSession] = useState<RepoSession | null>(null);
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [isIngesting, setIsIngesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [highlightedRange, setHighlightedRange] = useState<{ start: number; end: number } | null>(
    null
  );
  const [activeTab, setActiveTab] = useState<InspectorTab>('findings');
  const [sevFilter, setSevFilter] = useState<'all' | Severity>('all');
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(new Set());

  const [qaHistory, setQaHistory] = useState<RagAnswer[]>([]);
  const [isAsking, setIsAsking] = useState(false);

  const [testResult, setTestResult] = useState<TestSuiteResult | null>(null);
  const [isGeneratingTests, setIsGeneratingTests] = useState(false);

  const [showSettings, setShowSettings] = useState(false);
  const [geminiKey, setGeminiKey] = useState(() => localStorage.getItem('repolens_gemini_key') || '');
  const [githubToken, setGithubToken] = useState(
    () => localStorage.getItem('repolens_github_token') || ''
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('repolens_theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const runIngest = (opts: { repoUrl?: string; useSample?: boolean }) => {
    setIsIngesting(true);
    setError(null);
    setLiveTrace([]);
    setQaHistory([]);
    setTestResult(null);
    setHighlightedRange(null);
    setResolvedIds(new Set());
    setSevFilter('all');

    const params = new URLSearchParams();
    if (opts.useSample) params.set('useSample', 'true');
    if (opts.repoUrl) params.set('repoUrl', opts.repoUrl);
    if (geminiKey.trim()) params.set('geminiKey', geminiKey.trim());
    if (githubToken.trim()) params.set('githubToken', githubToken.trim());

    const es = new EventSource(`/api/repos/ingest-stream?${params.toString()}`);

    es.addEventListener('trace', (ev) => {
      const step = JSON.parse((ev as MessageEvent).data) as AgentTraceStep;
      setLiveTrace((prev) => {
        const idx = prev.findIndex((s) => s.node === step.node);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = step;
          return copy;
        }
        return [...prev, step];
      });
    });

    es.addEventListener('complete', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data) as RepoSession;
      setSession(data);
      setLiveTrace(data.trace);
      const firstIssueFile = data.findings[0]?.filePath || data.files[0]?.path || null;
      setSelectedFilePath(firstIssueFile);
      setIsIngesting(false);
      es.close();
    });

    es.addEventListener('error', (ev) => {
      const msgEvent = ev as MessageEvent;
      if (msgEvent.data) {
        try {
          const parsed = JSON.parse(msgEvent.data);
          setError(parsed.error || 'Repository analysis failed.');
        } catch {
          setError('Repository analysis failed.');
        }
      } else {
        setError('Connection to RepoLens API server failed. Make sure the backend is running.');
      }
      setIsIngesting(false);
      es.close();
    });
  };

  useEffect(() => {
    runIngest({ useSample: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAnalyzeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoInput.trim()) return;
    runIngest({ repoUrl: repoInput.trim() });
  };

  const handleJumpToLocation = (filePath: string, startLine: number, endLine: number) => {
    setSelectedFilePath(filePath);
    setHighlightedRange({ start: startLine, end: endLine });
  };

  const handleAskQuestion = async (question: string) => {
    if (!session) return;
    setIsAsking(true);
    setActiveTab('qa');
    try {
      const res = await fetch(`/api/repos/${session.id}/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(geminiKey.trim() ? { 'x-gemini-key': geminiKey.trim() } : {}),
        },
        body: JSON.stringify({ question }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to query codebase');
      setQaHistory((prev) => [...prev, data as RagAnswer]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Q&A request failed');
    } finally {
      setIsAsking(false);
    }
  };

  const handleGenerateTests = async (filePath: string, scenario?: string) => {
    if (!session) return;
    setIsGeneratingTests(true);
    setActiveTab('tests');
    try {
      const res = await fetch(`/api/repos/${session.id}/tests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(geminiKey.trim() ? { 'x-gemini-key': geminiKey.trim() } : {}),
        },
        body: JSON.stringify({ filePath, scenario }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate tests');
      setTestResult(data as TestSuiteResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test generation failed');
    } finally {
      setIsGeneratingTests(false);
    }
  };

  const handleApplyFix = (finding: ReviewFinding) => {
    if (session && finding.diffAfter) {
      setSession((prev) => {
        if (!prev) return prev;
        const updatedFiles = prev.files.map((f) => {
          if (f.path !== finding.filePath) return f;
          const lines = f.content.split('\n');
          const idx = Math.max(0, finding.startLine - 1);
          if (
            idx < lines.length &&
            finding.diffBefore &&
            lines[idx].includes(finding.diffBefore.slice(0, 18))
          ) {
            const indent = lines[idx].match(/^(\s*)/)?.[1] || '';
            const firstFixLine = finding.diffAfter!.split('\n')[0];
            lines[idx] = `${indent}${firstFixLine}`;
          }
          return { ...f, content: lines.join('\n') };
        });
        return { ...prev, files: updatedFiles };
      });
    }
    setResolvedIds((prev) => {
      const next = new Set(prev);
      next.add(finding.id);
      return next;
    });
  };

  const saveSettings = () => {
    localStorage.setItem('repolens_gemini_key', geminiKey.trim());
    localStorage.setItem('repolens_github_token', githubToken.trim());
    setShowSettings(false);
  };

  const selectedFile = useMemo(
    () => session?.files.find((f) => f.path === selectedFilePath) || null,
    [session, selectedFilePath]
  );

  const selectedFileFindings = useMemo(
    () => (session?.findings || []).filter((f) => f.filePath === selectedFilePath),
    [session, selectedFilePath]
  );

  const activeCounts = useMemo(() => {
    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of session?.findings || []) {
      if (!resolvedIds.has(f.id)) counts[f.severity]++;
    }
    return counts;
  }, [session, resolvedIds]);

  const issueCountsByFile = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of session?.findings || []) {
      if (!resolvedIds.has(f.id)) {
        map.set(f.filePath, (map.get(f.filePath) || 0) + 1);
      }
    }
    return map;
  }, [session, resolvedIds]);

  const health = useMemo(() => (session ? computeHealthGrade(activeCounts) : null), [
    session,
    activeCounts,
  ]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-zinc-900 dark:bg-[#09090B] dark:text-zinc-100">
      {/* Top Command Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 dark:border-zinc-800/90 dark:bg-[#0C0C0F]">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900">
            <Terminal className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" />
          </div>
          <span className="text-sm font-semibold tracking-tight">RepoLens</span>
        </div>

        <form onSubmit={handleAnalyzeSubmit} className="flex max-w-xl flex-1 items-center gap-2">
          <div className="flex flex-1 items-center gap-2 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 focus-within:border-zinc-500 dark:border-zinc-800 dark:bg-[#09090B] dark:focus-within:border-zinc-600">
            <Search className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
            <input
              id="github-repo-input"
              name="repoUrl"
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="Paste any public GitHub repo or PR (e.g. expressjs/express)"
              className="w-full bg-transparent font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>
          <button
            type="submit"
            disabled={isIngesting || !repoInput.trim()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white transition hover:bg-zinc-800 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            {isIngesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Analyze
          </button>
        </form>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              setRepoInput('expressjs/express');
              runIngest({ repoUrl: 'expressjs/express' });
            }}
            disabled={isIngesting}
            className="hidden rounded-md border border-zinc-200 bg-white px-2 py-1.5 font-mono text-[11px] text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-950 xl:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            title="Analyze live expressjs/express repo from GitHub"
          >
            expressjs/express
          </button>
          <button
            onClick={() => {
              setRepoInput('');
              runIngest({ useSample: true });
            }}
            disabled={isIngesting}
            className="hidden rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-950 md:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
          >
            Sample PR
          </button>

          {/* Day / Night Theme Toggle */}
          <button
            onClick={toggleTheme}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            title={theme === 'dark' ? 'Switch to Day Mode' : 'Switch to Night Mode'}
            aria-label="Toggle Day and Night theme"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            onClick={() => setShowSettings(true)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition ${
              geminiKey
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200'
            }`}
            title="Configure Gemini API key & GitHub token"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{geminiKey ? 'Gemini On' : 'API Keys'}</span>
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {error && (
        <div className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-700 dark:text-rose-300">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-rose-600 dark:text-rose-400">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Developer Workbench */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[252px_minmax(0,1fr)_410px]">
        {/* Left Sidebar: Repository Explorer */}
        <aside className="hidden flex-col overflow-hidden border-r border-zinc-200 bg-zinc-50 lg:flex dark:border-zinc-800/90 dark:bg-[#0C0C0F]">
          {session ? (
            <>
              <div className="border-b border-zinc-200 p-3 dark:border-zinc-800/90">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100">
                    {session.isPullRequest ? (
                      <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <GitBranch className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
                    )}
                    <span className="truncate">{session.name}</span>
                  </div>
                  {health && (
                    <span
                      className={`shrink-0 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-semibold dark:border-zinc-800 dark:bg-zinc-900 ${health.color}`}
                      title={`Code Health Score: ${health.score}/100`}
                    >
                      {health.grade} · {health.score}
                    </span>
                  )}
                </div>

                {session.prTitle && (
                  <p className="mt-1 line-clamp-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {session.prTitle}
                  </p>
                )}

                <div className="mt-2.5 grid grid-cols-4 gap-1 font-mono text-[10px]">
                  <button
                    onClick={() => {
                      setActiveTab('findings');
                      setSevFilter('critical');
                    }}
                    className="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-1 text-center text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
                  >
                    {activeCounts.critical} crit
                  </button>
                  <button
                    onClick={() => {
                      setActiveTab('findings');
                      setSevFilter('high');
                    }}
                    className="rounded border border-orange-500/25 bg-orange-500/10 px-1.5 py-1 text-center text-orange-700 transition hover:bg-orange-500/20 dark:text-orange-300"
                  >
                    {activeCounts.high} high
                  </button>
                  <button
                    onClick={() => {
                      setActiveTab('findings');
                      setSevFilter('medium');
                    }}
                    className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-1 text-center text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
                  >
                    {activeCounts.medium} med
                  </button>
                  <button
                    onClick={() => {
                      setActiveTab('findings');
                      setSevFilter('low');
                    }}
                    className="rounded border border-zinc-300 bg-zinc-200/70 px-1.5 py-1 text-center text-zinc-700 transition hover:bg-zinc-300/80 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  >
                    {activeCounts.low} low
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                <span>Files ({session.files.length})</span>
                <span>{session.telemetry.totalLines} LOC</span>
              </div>

              <nav className="flex-1 space-y-0.5 overflow-auto px-2 pb-3">
                {session.files.map((file) => {
                  const count = issueCountsByFile.get(file.path) || 0;
                  const active = file.path === selectedFilePath;
                  return (
                    <button
                      key={file.path}
                      onClick={() => {
                        setSelectedFilePath(file.path);
                        setHighlightedRange(null);
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-[11.5px] transition ${
                        active
                          ? 'bg-zinc-200/90 text-zinc-950 dark:bg-zinc-800/90 dark:text-zinc-100'
                          : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
                      <span className="flex-1 truncate">{file.path}</span>
                      {count > 0 && (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-600 dark:text-rose-400">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="flex items-center justify-between border-t border-zinc-200 px-3 py-2 font-mono text-[10px] text-zinc-500 dark:border-zinc-800/90">
                <span>{session.telemetry.llmMode}</span>
                <span>{session.telemetry.totalDurationMs}ms</span>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
              {isIngesting ? 'Fetching & indexing repo...' : 'No repository loaded'}
            </div>
          )}
        </aside>

        {/* Center Pane: Code Viewer with Inline Findings */}
        <main className="min-w-0 overflow-hidden">
          <CodeViewer
            file={selectedFile}
            findings={selectedFileFindings}
            resolvedIds={resolvedIds}
            highlightedRange={highlightedRange}
            onApplyFix={handleApplyFix}
            onGenerateTests={handleGenerateTests}
            isGeneratingTests={isGeneratingTests}
          />
        </main>

        {/* Right Pane: Review / Ask Repo / Unit Tests / Agent Trace */}
        <InspectorPanel
          session={session}
          resolvedIds={resolvedIds}
          sevFilter={sevFilter}
          onSevFilterChange={setSevFilter}
          liveTrace={liveTrace}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onJumpToLocation={handleJumpToLocation}
          qaHistory={qaHistory}
          onAskQuestion={handleAskQuestion}
          isAsking={isAsking}
          testResult={testResult}
          isGeneratingTests={isGeneratingTests}
          selectedFilePath={selectedFilePath}
          onGenerateTests={handleGenerateTests}
        />
      </div>

      {/* Engine Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-[#111114]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                <KeyRound className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                Engine & API Keys
              </div>
              <button
                onClick={() => setShowSettings(false)}
                className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              Add your free Gemini API key (from Google AI Studio) to enable deep LLM code reviews,
              natural-language RAG Q&A, and AI-written unit tests on any public GitHub repository.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                  GEMINI_API_KEY
                </label>
                <input
                  id="gemini-key-input"
                  name="geminiKey"
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="AIza..."
                  className="mt-1 w-full rounded-md border border-zinc-300 bg-zinc-50 px-3 py-1.5 font-mono text-xs text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-100 dark:focus:border-zinc-600"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                  GITHUB_TOKEN (optional — raises 60 req/hr limit)
                </label>
                <input
                  id="github-token-input"
                  name="githubToken"
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder="ghp_..."
                  className="mt-1 w-full rounded-md border border-zinc-300 bg-zinc-50 px-3 py-1.5 font-mono text-xs text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-100 dark:focus:border-zinc-600"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setShowSettings(false)}
                className="rounded-md border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Cancel
              </button>
              <button
                onClick={saveSettings}
                className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
              >
                Save Keys
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
