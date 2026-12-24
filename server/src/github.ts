import type { RepoFile } from './types.js';

export interface ParsedGitHubTarget {
  owner: string;
  repo: string;
  prNumber?: number;
  url: string;
}

const ALLOWED_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'py', 'go', 'rs', 'java', 'kt', 'rb', 'php', 'cs', 'cpp', 'c', 'h',
  'sql', 'prisma', 'graphql', 'yaml', 'yml', 'json', 'dockerfile', 'sh', 'md',
]);

const IGNORED_SEGMENTS = [
  'node_modules/', 'dist/', 'build/', '.next/', '.git/', 'vendor/',
  '__pycache__/', 'coverage/', '.venv/', 'venv/', 'target/',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  '.min.js', '.min.css', '.map', '.snap',
];

export function parseGitHubUrl(input: string): ParsedGitHubTarget {
  const trimmed = input.trim().replace(/\/+$/, '');

  // Handle "owner/repo" shorthand
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    const [owner, repo] = trimmed.split('/');
    return { owner, repo: repo.replace(/\.git$/, ''), url: `https://github.com/${owner}/${repo}` };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('Invalid GitHub URL. Use format: https://github.com/owner/repo or owner/repo');
  }

  if (!parsed.hostname.includes('github.com')) {
    throw new Error('Only github.com repository or Pull Request URLs are supported.');
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new Error('Could not find owner/repo in the provided GitHub URL.');
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/, '');
  let prNumber: number | undefined;

  if (segments[2] === 'pull' && segments[3] && /^\d+$/.test(segments[3])) {
    prNumber = parseInt(segments[3], 10);
  }

  return {
    owner,
    repo,
    prNumber,
    url: prNumber
      ? `https://github.com/${owner}/${repo}/pull/${prNumber}`
      : `https://github.com/${owner}/${repo}`,
  };
}

export function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('dockerfile')) return 'dockerfile';
  const ext = lower.split('.').pop() || '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
    rb: 'ruby', php: 'php', cs: 'csharp', cpp: 'cpp', c: 'c', h: 'c',
    sql: 'sql', json: 'json', yml: 'yaml', yaml: 'yaml', sh: 'bash', md: 'markdown',
  };
  return map[ext] || 'text';
}

function isIndexableFile(path: string, size?: number): boolean {
  const lower = path.toLowerCase();
  if (IGNORED_SEGMENTS.some((seg) => lower.includes(seg))) return false;
  if (size !== undefined && (size === 0 || size > 120_000)) return false;

  const base = lower.split('/').pop() || '';
  if (base === 'dockerfile') return true;
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  return ALLOWED_EXTENSIONS.has(ext);
}

function filePriority(path: string): number {
  const lower = path.toLowerCase();
  let score = 0;
  if (/^(src|lib|app|server|api|pkg|internal|core|backend|frontend)\//.test(lower)) score += 45;
  if (/(auth|security|jwt|login|route|router|controller|service|db|query|middleware|webhook|payment|agent|rag|response|request|application|utils)/.test(lower)) score += 30;
  if (/\.(ts|tsx|py|go|rs|java|js|jsx)$/.test(lower)) score += 20;
  if (/(^|\/)(test|tests|__tests__|spec|examples|benchmarks|fixtures)\//.test(lower) || /\.(test|spec)\./.test(lower)) score -= 50;
  if (lower.endsWith('.md') || lower.endsWith('.json')) score -= 25;
  return score;
}

function buildHeaders(githubToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoLens-Code-Reviewer/1.0',
  };
  const token = githubToken || process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function fetchGitHubRepository(
  target: ParsedGitHubTarget,
  options: { maxFiles?: number; githubToken?: string } = {}
): Promise<{ branch: string; prTitle?: string; files: RepoFile[] }> {
  const maxFiles = options.maxFiles ?? 30;
  const headers = buildHeaders(options.githubToken);

  if (target.prNumber) {
    return fetchPullRequestFiles(target, headers, maxFiles);
  }

  // 1. Get repo metadata for default branch
  const repoRes = await fetch(`https://api.github.com/repos/${target.owner}/${target.repo}`, { headers });
  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error(`Repository "${target.owner}/${target.repo}" not found or is private.`);
    }
    if (repoRes.status === 403) {
      throw new Error('GitHub API rate limit reached. Add a GitHub token in Settings or try the Sample Repo.');
    }
    throw new Error(`GitHub API error (${repoRes.status}) while loading repository metadata.`);
  }
  const repoMeta = (await repoRes.json()) as { default_branch: string };
  const branch = repoMeta.default_branch || 'main';

  // 2. Get recursive git tree
  const treeRes = await fetch(
    `https://api.github.com/repos/${target.owner}/${target.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers }
  );
  if (!treeRes.ok) {
    throw new Error(`Failed to fetch repository file tree (${treeRes.status}).`);
  }
  const treeData = (await treeRes.json()) as {
    tree: Array<{ path: string; type: string; size?: number }>;
  };

  const candidates = (treeData.tree || [])
    .filter((item) => item.type === 'blob' && isIndexableFile(item.path, item.size))
    .sort((a, b) => filePriority(b.path) - filePriority(a.path))
    .slice(0, maxFiles);

  if (candidates.length === 0) {
    throw new Error('No supported source code files found in this repository.');
  }

  // 3. Fetch raw contents in parallel (batches of 8)
  const files: RepoFile[] = [];
  const batchSize = 8;
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (item): Promise<RepoFile | null> => {
        const rawUrl = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodeURIComponent(branch)}/${item.path
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
        const res = await fetch(rawUrl, { headers: { 'User-Agent': 'RepoLens-Code-Reviewer/1.0' } });
        if (!res.ok) return null;
        const content = await res.text();
        if (!content.trim()) return null;
        return {
          path: item.path,
          language: detectLanguage(item.path),
          size: content.length,
          lines: content.split('\n').length,
          content,
        };
      })
    );
    for (const f of results) {
      if (f) files.push(f);
    }
  }

  return { branch, files };
}

async function fetchPullRequestFiles(
  target: ParsedGitHubTarget,
  headers: Record<string, string>,
  maxFiles: number
): Promise<{ branch: string; prTitle?: string; files: RepoFile[] }> {
  const prRes = await fetch(
    `https://api.github.com/repos/${target.owner}/${target.repo}/pulls/${target.prNumber}`,
    { headers }
  );
  if (!prRes.ok) {
    throw new Error(`Could not fetch Pull Request #${target.prNumber} (${prRes.status}).`);
  }
  const prMeta = (await prRes.json()) as { title: string; head: { ref: string; sha: string } };

  const filesRes = await fetch(
    `https://api.github.com/repos/${target.owner}/${target.repo}/pulls/${target.prNumber}/files?per_page=50`,
    { headers }
  );
  if (!filesRes.ok) {
    throw new Error(`Could not fetch changed files for PR #${target.prNumber}.`);
  }
  const prFiles = (await filesRes.json()) as Array<{
    filename: string;
    status: string;
    raw_url?: string;
    patch?: string;
  }>;

  const selected = prFiles
    .filter((f) => f.status !== 'removed' && isIndexableFile(f.filename))
    .slice(0, maxFiles);

  const files: RepoFile[] = [];
  for (const pf of selected) {
    if (!pf.raw_url) continue;
    const rawRes = await fetch(pf.raw_url, { headers: { 'User-Agent': 'RepoLens-Code-Reviewer/1.0' } });
    if (!rawRes.ok) continue;
    const content = await rawRes.text();
    files.push({
      path: pf.filename,
      language: detectLanguage(pf.filename),
      size: content.length,
      lines: content.split('\n').length,
      content,
      patch: pf.patch,
    });
  }

  return {
    branch: prMeta.head?.ref || 'pr',
    prTitle: `PR #${target.prNumber}: ${prMeta.title}`,
    files,
  };
}
