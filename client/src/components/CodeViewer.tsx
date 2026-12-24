import React, { useEffect, useRef } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, FlaskConical, ShieldAlert, Wrench } from 'lucide-react';
import type { RepoFile, ReviewFinding, Severity } from '../types';

interface CodeViewerProps {
  file: RepoFile | null;
  findings: ReviewFinding[];
  resolvedIds: Set<string>;
  highlightedRange: { start: number; end: number } | null;
  onApplyFix: (finding: ReviewFinding) => void;
  onGenerateTests: (filePath: string) => void;
  isGeneratingTests: boolean;
}

const SEVERITY_STYLES: Record<Severity, { border: string; badge: string; rowBg: string }> = {
  critical: {
    border: 'border-rose-500/40',
    badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    rowBg: 'bg-rose-500/[0.08] dark:bg-rose-500/[0.07]',
  },
  high: {
    border: 'border-orange-500/40',
    badge: 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30',
    rowBg: 'bg-orange-500/[0.08] dark:bg-orange-500/[0.06]',
  },
  medium: {
    border: 'border-amber-500/40',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    rowBg: 'bg-amber-500/[0.07] dark:bg-amber-500/[0.05]',
  },
  low: {
    border: 'border-zinc-300 dark:border-zinc-700',
    badge: 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700',
    rowBg: 'bg-zinc-200/40 dark:bg-zinc-800/40',
  },
};

function tokenizeLine(line: string): React.ReactNode[] {
  const regex =
    /(\/\/.*$|#.*$|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b(?:import|export|from|const|let|var|function|async|await|return|if|else|for|while|class|interface|type|new|throw|try|catch|def|elif|pass|None|True|False|func|package|defer|chan|go|struct|fn|pub|mut|impl|match|unsafe|use|mod|public|private|protected|static|void|final|extends|implements|int|float|double|char|bool|string|nullptr|echo|require|include|FROM|RUN|CMD|COPY|WORKDIR|USER|SELECT|INSERT|UPDATE|DELETE|WHERE|ORDER BY|VALUES|RETURNING)\b|\b\d+(?:_\d+)*\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'text-zinc-800 dark:text-zinc-200';
    if (token.startsWith('//') || token.startsWith('#')) {
      cls = 'text-zinc-400 dark:text-zinc-500 italic';
    } else if (token.startsWith("'") || token.startsWith('"') || token.startsWith('`')) {
      cls = 'text-emerald-700 dark:text-emerald-400/90';
    } else if (/^\d/.test(token)) {
      cls = 'text-amber-700 dark:text-amber-300/90';
    } else {
      cls = 'text-sky-700 dark:text-sky-300/90';
    }
    nodes.push(
      <span key={`${match.index}-${token}`} className={cls}>
        {token}
      </span>
    );
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes.length > 0 ? nodes : [' '];
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  file,
  findings,
  resolvedIds,
  highlightedRange,
  onApplyFix,
  onGenerateTests,
  isGeneratingTests,
}) => {
  const [copied, setCopied] = React.useState(false);
  const [copiedFixId, setCopiedFixId] = React.useState<string | null>(null);
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    if (highlightedRange && lineRefs.current[highlightedRange.start]) {
      lineRefs.current[highlightedRange.start]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [highlightedRange, file?.path]);

  if (!file) {
    return (
      <div className="flex h-full items-center justify-center bg-white text-sm text-zinc-500 dark:bg-[#09090B]">
        Select a file from the left sidebar to inspect code and review findings.
      </div>
    );
  }

  const lines = file.content.split('\n');
  const findingsByEndLine = new Map<number, ReviewFinding[]>();
  const lineSeverity = new Map<number, Severity>();

  for (const f of findings) {
    const existing = findingsByEndLine.get(f.endLine) || [];
    existing.push(f);
    findingsByEndLine.set(f.endLine, existing);
    for (let ln = f.startLine; ln <= f.endLine; ln++) {
      if (!lineSeverity.has(ln)) lineSeverity.set(ln, f.severity);
    }
  }

  const copySource = () => {
    navigator.clipboard.writeText(file.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-[#09090B]">
      {/* File Header */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-zinc-200 bg-zinc-50 px-4 dark:border-zinc-800/90 dark:bg-[#0E0E11]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100">
            {file.path}
          </span>
          <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            {file.language}
          </span>
          <span className="font-mono text-[11px] text-zinc-500">{file.lines} lines</span>
          {findings.length > 0 && (
            <span className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-600 dark:text-rose-400">
              {findings.length} {findings.length === 1 ? 'issue' : 'issues'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onGenerateTests(file.path)}
            disabled={isGeneratingTests}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
          >
            <FlaskConical className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            {isGeneratingTests ? 'Generating...' : 'Generate Tests'}
          </button>
          <button
            onClick={copySource}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-500 transition hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
            title="Copy file contents"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Code Lines + Inline PR Review Annotations */}
      <div className="flex-1 overflow-auto py-3 font-mono text-[12.5px] leading-[1.65]">
        {lines.map((line, index) => {
          const lineNo = index + 1;
          const sev = lineSeverity.get(lineNo);
          const isHighlighted =
            highlightedRange && lineNo >= highlightedRange.start && lineNo <= highlightedRange.end;
          const inlineFindings = findingsByEndLine.get(lineNo);

          return (
            <React.Fragment key={lineNo}>
              <div
                ref={(el) => {
                  lineRefs.current[lineNo] = el;
                }}
                className={`group flex px-4 transition-colors ${
                  isHighlighted
                    ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/30'
                    : sev
                    ? SEVERITY_STYLES[sev].rowBg
                    : 'hover:bg-zinc-100/80 dark:hover:bg-zinc-900/60'
                }`}
              >
                <span className="w-10 shrink-0 select-none pr-4 text-right text-[11px] text-zinc-400 group-hover:text-zinc-700 dark:text-zinc-600 dark:group-hover:text-zinc-400">
                  {lineNo}
                </span>
                <pre className="flex-1 whitespace-pre-wrap break-all text-zinc-800 dark:text-zinc-200">
                  {tokenizeLine(line)}
                </pre>
              </div>

              {inlineFindings?.map((finding) => {
                const st = SEVERITY_STYLES[finding.severity];
                const isResolved = resolvedIds.has(finding.id);
                return (
                  <div key={finding.id} className="my-2 mx-4 ml-14">
                    <div
                      className={`rounded-md border ${
                        isResolved ? 'border-emerald-500/40 bg-emerald-500/[0.06]' : `${st.border} bg-zinc-50 dark:bg-[#111114]`
                      } p-3 font-sans`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {isResolved ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        ) : finding.severity === 'critical' || finding.severity === 'high' ? (
                          <ShieldAlert className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                        )}
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                            isResolved
                              ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : st.badge
                          }`}
                        >
                          {isResolved ? 'fixed' : finding.severity}
                        </span>
                        {finding.cwe && (
                          <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                            {finding.cwe}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {finding.title}
                        </span>
                        <div className="ml-auto flex items-center gap-1.5">
                          {finding.diffAfter && (
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(finding.diffAfter || '');
                                setCopiedFixId(finding.id);
                                setTimeout(() => setCopiedFixId(null), 1500);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-2 py-0.5 text-[11px] text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              {copiedFixId === finding.id ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedFixId === finding.id ? 'Copied' : 'Copy Fix'}
                            </button>
                          )}
                          {!isResolved && (
                            <button
                              onClick={() => onApplyFix(finding)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white transition hover:bg-emerald-500"
                            >
                              <Wrench className="h-3 w-3" />
                              Apply Fix
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {finding.description}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-300">
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          How to fix:{' '}
                        </span>
                        {finding.suggestion}
                      </p>

                      {finding.diffBefore && finding.diffAfter && (
                        <div className="mt-2.5 overflow-hidden rounded border border-zinc-200 bg-white font-mono text-[11px] dark:border-zinc-800 dark:bg-[#09090B]">
                          <div className="bg-rose-500/10 px-2.5 py-1 text-rose-700 dark:text-rose-300">
                            - {finding.diffBefore}
                          </div>
                          <div className="border-t border-zinc-200 bg-emerald-500/10 px-2.5 py-1 whitespace-pre-wrap text-emerald-700 dark:border-zinc-800/80 dark:text-emerald-300">
                            + {finding.diffAfter}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
