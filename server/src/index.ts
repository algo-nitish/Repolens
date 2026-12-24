import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { fetchGitHubRepository, parseGitHubUrl } from './github.js';
import { chunkRepository, HybridRagIndex } from './rag.js';
import {
  runGeminiReviewAgent,
  runRagQaAgent,
  runStaticSecurityAgent,
  runTestGeneratorAgent,
} from './agents.js';
import { SAMPLE_REPO_FILES, SAMPLE_REPO_META } from './sampleRepo.js';
import type { AgentTraceStep, RepoSession } from './types.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const sessions = new Map<string, { session: RepoSession; rag: HybridRagIndex }>();

const IngestSchema = z.object({
  repoUrl: z.string().optional(),
  useSample: z.boolean().optional(),
  maxFiles: z.number().min(5).max(50).optional(),
});

const AskSchema = z.object({
  question: z.string().min(2).max(1000),
});

const TestGenSchema = z.object({
  filePath: z.string().min(1),
  scenario: z.string().max(500).optional(),
});

function getGeminiKey(req: express.Request): string | undefined {
  const headerKey = req.header('x-gemini-key')?.trim();
  return headerKey || process.env.GEMINI_API_KEY?.trim() || undefined;
}

function getGithubToken(req: express.Request): string | undefined {
  const headerTok = req.header('x-github-token')?.trim();
  return headerTok || process.env.GITHUB_TOKEN?.trim() || undefined;
}

async function executeAgentPipeline(params: {
  repoUrl?: string;
  useSample?: boolean;
  maxFiles?: number;
  geminiKey?: string;
  githubToken?: string;
  onStep?: (step: AgentTraceStep) => void;
}): Promise<RepoSession> {
  const totalStart = performance.now();
  const trace: AgentTraceStep[] = [];

  const emitStep = (step: AgentTraceStep) => {
    const idx = trace.findIndex((s) => s.node === step.node);
    if (idx >= 0) trace[idx] = step;
    else trace.push(step);
    params.onStep?.(step);
  };

  // Node 1: GitHub / Sample Ingestion
  const t1 = performance.now();
  emitStep({
    node: 'ingest_repo',
    label: 'Repository Ingestion',
    status: 'running',
    startedAt: Date.now(),
    durationMs: 0,
    detail: params.useSample
      ? `Loading built-in sample repository (${SAMPLE_REPO_META.owner}/${SAMPLE_REPO_META.repo})...`
      : `Fetching file tree and source blobs from GitHub...`,
  });

  let owner: string;
  let repo: string;
  let branch: string;
  let url: string;
  let isPullRequest = false;
  let prNumber: number | undefined;
  let prTitle: string | undefined;
  let files = SAMPLE_REPO_FILES;

  if (params.useSample || !params.repoUrl?.trim()) {
    owner = SAMPLE_REPO_META.owner;
    repo = SAMPLE_REPO_META.repo;
    branch = SAMPLE_REPO_META.branch;
    url = SAMPLE_REPO_META.url;
    isPullRequest = true;
    prNumber = 142;
    prTitle = SAMPLE_REPO_META.prTitle;
  } else {
    const parsed = parseGitHubUrl(params.repoUrl);
    owner = parsed.owner;
    repo = parsed.repo;
    url = parsed.url;
    isPullRequest = Boolean(parsed.prNumber);
    prNumber = parsed.prNumber;
    const fetched = await fetchGitHubRepository(parsed, {
      maxFiles: params.maxFiles ?? 28,
      githubToken: params.githubToken,
    });
    branch = fetched.branch;
    prTitle = fetched.prTitle;
    files = fetched.files;
  }

  const ingestDurationMs = Math.round(performance.now() - t1);
  const totalLines = files.reduce((acc, f) => acc + f.lines, 0);
  emitStep({
    node: 'ingest_repo',
    label: 'Repository Ingestion',
    status: 'completed',
    startedAt: Date.now(),
    durationMs: ingestDurationMs,
    detail: `Fetched ${files.length} source files (${totalLines.toLocaleString()} LOC) on branch ${branch}`,
    metadata: { files: files.length, lines: totalLines },
  });

  // Node 2: Semantic Chunking & Hybrid RAG Index
  const t2 = performance.now();
  emitStep({
    node: 'chunk_and_index',
    label: 'Hybrid RAG Indexer (BM25 + Vector)',
    status: 'running',
    startedAt: Date.now(),
    durationMs: 0,
    detail: 'Chunking files with line ranges and building inverted BM25 + TF-IDF vector index...',
  });

  const chunks = chunkRepository(files);
  const ragIndex = new HybridRagIndex(chunks);
  const chunkDurationMs = Math.round(performance.now() - t2);

  emitStep({
    node: 'chunk_and_index',
    label: 'Hybrid RAG Indexer (BM25 + Vector)',
    status: 'completed',
    startedAt: Date.now(),
    durationMs: chunkDurationMs,
    detail: `Indexed ${chunks.length} code chunks with exact file:line citations`,
    metadata: { chunks: chunks.length },
  });

  // Node 3: Static Security & Bug Reviewer Agent
  const t3 = performance.now();
  emitStep({
    node: 'static_security_agent',
    label: 'Security & Bug Analyzer Agent',
    status: 'running',
    startedAt: Date.now(),
    durationMs: 0,
    detail: 'Scanning AST patterns for OWASP Top 10, concurrency races, and reliability issues...',
  });

  const staticFindings = runStaticSecurityAgent(files);
  const staticDurationMs = Math.round(performance.now() - t3);

  emitStep({
    node: 'static_security_agent',
    label: 'Security & Bug Analyzer Agent',
    status: 'completed',
    startedAt: Date.now(),
    durationMs: staticDurationMs,
    detail: `Detected ${staticFindings.length} actionable issues across ${files.length} files`,
    metadata: { findings: staticFindings.length },
  });

  // Node 4: Optional Gemini Deep Review Agent
  const t4 = performance.now();
  let llmFindings = [] as typeof staticFindings;
  if (params.geminiKey) {
    emitStep({
      node: 'gemini_review_agent',
      label: 'Gemini 2.5 Deep Reviewer Agent',
      status: 'running',
      startedAt: Date.now(),
      durationMs: 0,
      detail: 'Running cross-file architectural and business-logic review with Gemini 2.5 Flash...',
    });
    llmFindings = await runGeminiReviewAgent(files, staticFindings, params.geminiKey);
    emitStep({
      node: 'gemini_review_agent',
      label: 'Gemini 2.5 Deep Reviewer Agent',
      status: 'completed',
      startedAt: Date.now(),
      durationMs: Math.round(performance.now() - t4),
      detail: `Added ${llmFindings.length} deep architectural findings`,
      metadata: { findings: llmFindings.length },
    });
  } else {
    emitStep({
      node: 'gemini_review_agent',
      label: 'Gemini 2.5 Deep Reviewer Agent',
      status: 'skipped',
      startedAt: Date.now(),
      durationMs: 0,
      detail: 'Running in zero-key local engine mode (add Gemini key in Settings for LLM pass)',
    });
  }

  const allFindings = [...staticFindings, ...llmFindings];
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of allFindings) counts[f.severity]++;

  const totalDurationMs = Math.round(performance.now() - totalStart);
  const session: RepoSession = {
    id: crypto.randomUUID().slice(0, 10),
    name: `${owner}/${repo}`,
    owner,
    repo,
    branch,
    url,
    isPullRequest,
    prNumber,
    prTitle,
    indexedAt: new Date().toISOString(),
    files,
    chunks,
    findings: allFindings,
    trace,
    telemetry: {
      ingestDurationMs,
      chunkDurationMs,
      auditDurationMs: staticDurationMs + (params.geminiKey ? Math.round(performance.now() - t4) : 0),
      totalDurationMs,
      filesIndexed: files.length,
      totalLines,
      chunksCreated: chunks.length,
      findingsCount: counts,
      llmMode: params.geminiKey ? 'gemini-2.5-flash' : 'local-engine',
    },
  };

  sessions.set(session.id, { session, rag: ragIndex });
  return session;
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'repolens-server',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    sessionsCached: sessions.size,
  });
});

app.get('/api/repos', (_req, res) => {
  const list = Array.from(sessions.values()).map(({ session }) => ({
    id: session.id,
    name: session.name,
    branch: session.branch,
    indexedAt: session.indexedAt,
    filesIndexed: session.telemetry.filesIndexed,
    findingsCount: session.telemetry.findingsCount,
  }));
  res.json({ repos: list });
});

app.post('/api/repos/ingest', async (req, res) => {
  const parsed = IngestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payload' });
  }
  try {
    const session = await executeAgentPipeline({
      repoUrl: parsed.data.repoUrl,
      useSample: parsed.data.useSample,
      maxFiles: parsed.data.maxFiles,
      geminiKey: getGeminiKey(req),
      githubToken: getGithubToken(req),
    });
    res.json(session);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to ingest repository';
    res.status(400).json({ error: message });
  }
});

// Server-Sent Events endpoint for live node-by-node pipeline progress
app.get('/api/repos/ingest-stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const repoUrl = typeof req.query.repoUrl === 'string' ? req.query.repoUrl : undefined;
  const useSample = req.query.useSample === 'true';
  const geminiKey =
    (typeof req.query.geminiKey === 'string' && req.query.geminiKey.trim()) ||
    process.env.GEMINI_API_KEY?.trim() ||
    undefined;
  const githubToken =
    (typeof req.query.githubToken === 'string' && req.query.githubToken.trim()) ||
    process.env.GITHUB_TOKEN?.trim() ||
    undefined;

  try {
    const session = await executeAgentPipeline({
      repoUrl,
      useSample,
      geminiKey,
      githubToken,
      onStep: (step) => {
        res.write(`event: trace\ndata: ${JSON.stringify(step)}\n\n`);
      },
    });
    res.write(`event: complete\ndata: ${JSON.stringify(session)}\n\n`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Pipeline failed';
    res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
  } finally {
    res.end();
  }
});

app.get('/api/repos/:id', (req, res) => {
  const entry = sessions.get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Repository session not found' });
  res.json(entry.session);
});

app.post('/api/repos/:id/ask', async (req, res) => {
  const entry = sessions.get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Repository session not found' });

  const parsed = AskSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Question must be at least 2 characters.' });
  }

  const answer = await runRagQaAgent(parsed.data.question, entry.rag, getGeminiKey(req));
  res.json(answer);
});

app.post('/api/repos/:id/tests', async (req, res) => {
  const entry = sessions.get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Repository session not found' });

  const parsed = TestGenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'filePath is required.' });
  }

  const file = entry.session.files.find((f) => f.path === parsed.data.filePath);
  if (!file) return res.status(404).json({ error: 'File not found in indexed session.' });

  const fileFindings = entry.session.findings.filter((f) => f.filePath === file.path);
  const result = await runTestGeneratorAgent(
    file,
    fileFindings,
    getGeminiKey(req),
    parsed.data.scenario
  );
  res.json(result);
});

// Serve built React frontend in production (single-URL deployment, zero CORS/env needed)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistPath = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 4000);
app.listen(PORT, () => {
  console.log(`RepoLens running on http://localhost:${PORT}`);
});
