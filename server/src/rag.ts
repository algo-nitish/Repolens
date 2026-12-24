import type { CodeChunk, RepoFile, RetrievalHit } from './types.js';

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'of', 'to', 'in',
  'for', 'with', 'from', 'by', 'as', 'this', 'that', 'it', 'be', 'are', 'was',
  'were', 'how', 'does', 'do', 'where', 'what', 'when', 'why', 'can', 'if',
]);

export function tokenizeCode(text: string): string[] {
  // Split camelCase, snake_case, punctuation, and paths into searchable code tokens
  const expanded = text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-/.:()[\]{}<>,;'"`=+*&|!?\\]/g, ' ')
    .toLowerCase();

  return expanded
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function detectSymbol(lines: string[]): string | undefined {
  for (const line of lines.slice(0, 6)) {
    const match =
      line.match(/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/) ||
      line.match(/(?:export\s+)?class\s+([A-Za-z0-9_]+)/) ||
      line.match(/(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(/) ||
      line.match(/def\s+([A-Za-z0-9_]+)\s*\(/) ||
      line.match(/([a-zA-Z0-9_]+Router)\.(get|post|put|delete|patch)\s*\(\s*['"`]([^'"`]+)/);

    if (match) {
      if (match[3]) return `${match[2].toUpperCase()} ${match[3]}`;
      return match[1];
    }
  }
  return undefined;
}

export function chunkRepository(files: RepoFile[]): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  const WINDOW = 38;
  const OVERLAP = 8;

  for (const file of files) {
    const lines = file.content.split('\n');
    if (lines.length <= WINDOW) {
      const symbol = detectSymbol(lines);
      chunks.push({
        id: `${file.path}:1-${lines.length}`,
        filePath: file.path,
        language: file.language,
        startLine: 1,
        endLine: lines.length,
        symbol,
        content: file.content,
        tokens: tokenizeCode(`${file.path} ${symbol || ''} ${file.content}`),
      });
      continue;
    }

    let start = 0;
    while (start < lines.length) {
      const end = Math.min(start + WINDOW, lines.length);
      const slice = lines.slice(start, end);
      const content = slice.join('\n');
      const symbol = detectSymbol(slice);
      chunks.push({
        id: `${file.path}:${start + 1}-${end}`,
        filePath: file.path,
        language: file.language,
        startLine: start + 1,
        endLine: end,
        symbol,
        content,
        tokens: tokenizeCode(`${file.path} ${symbol || ''} ${content}`),
      });
      if (end === lines.length) break;
      start = end - OVERLAP;
    }
  }

  return chunks;
}

export class HybridRagIndex {
  private chunks: CodeChunk[];
  private df: Map<string, number> = new Map();
  private avgDocLen = 1;
  private tfMaps: Map<string, number>[] = [];
  private norms: number[] = [];

  constructor(chunks: CodeChunk[]) {
    this.chunks = chunks;
    this.build();
  }

  private build() {
    const N = this.chunks.length;
    if (N === 0) return;

    let totalLen = 0;
    for (const chunk of this.chunks) {
      totalLen += chunk.tokens.length;
      const tf = new Map<string, number>();
      for (const tok of chunk.tokens) {
        tf.set(tok, (tf.get(tok) || 0) + 1);
      }
      this.tfMaps.push(tf);
      for (const tok of tf.keys()) {
        this.df.set(tok, (this.df.get(tok) || 0) + 1);
      }
    }
    this.avgDocLen = Math.max(1, totalLen / N);

    // Precompute TF-IDF L2 norms for cosine similarity
    for (let i = 0; i < N; i++) {
      let sumSq = 0;
      for (const [tok, count] of this.tfMaps[i].entries()) {
        const idf = Math.log((N + 1) / ((this.df.get(tok) || 0) + 1)) + 1;
        const w = (1 + Math.log(count)) * idf;
        sumSq += w * w;
      }
      this.norms.push(Math.sqrt(sumSq) || 1);
    }
  }

  public search(query: string, topK = 6): RetrievalHit[] {
    const qTokens = tokenizeCode(query);
    if (qTokens.length === 0 || this.chunks.length === 0) return [];

    const N = this.chunks.length;
    const k1 = 1.5;
    const b = 0.75;

    // Query TF-IDF vector
    const qTf = new Map<string, number>();
    for (const t of qTokens) qTf.set(t, (qTf.get(t) || 0) + 1);
    const qWeights = new Map<string, number>();
    let qNormSq = 0;
    for (const [tok, count] of qTf.entries()) {
      const idf = Math.log((N + 1) / ((this.df.get(tok) || 0) + 1)) + 1;
      const w = (1 + Math.log(count)) * idf;
      qWeights.set(tok, w);
      qNormSq += w * w;
    }
    const qNorm = Math.sqrt(qNormSq) || 1;

    const bm25Scores: Array<{ idx: number; score: number }> = [];
    const vecScores: Array<{ idx: number; score: number }> = [];

    for (let i = 0; i < N; i++) {
      const tfMap = this.tfMaps[i];
      const docLen = this.chunks[i].tokens.length;

      // 1. BM25 lexical score
      let bm25 = 0;
      for (const tok of qTf.keys()) {
        const f = tfMap.get(tok) || 0;
        if (f === 0) continue;
        const df = this.df.get(tok) || 0;
        const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
        bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (docLen / this.avgDocLen))));
      }

      // 2. Cosine vector similarity
      let dot = 0;
      for (const [tok, qw] of qWeights.entries()) {
        const f = tfMap.get(tok) || 0;
        if (f === 0) continue;
        const idf = Math.log((N + 1) / ((this.df.get(tok) || 0) + 1)) + 1;
        const dw = (1 + Math.log(f)) * idf;
        dot += qw * dw;
      }
      const cosine = dot / (qNorm * this.norms[i]);

      if (bm25 > 0 || cosine > 0) {
        bm25Scores.push({ idx: i, score: bm25 });
        vecScores.push({ idx: i, score: cosine });
      }
    }

    bm25Scores.sort((a, b) => b.score - a.score);
    vecScores.sort((a, b) => b.score - a.score);

    const bm25Rank = new Map<number, number>();
    const bm25Val = new Map<number, number>();
    bm25Scores.forEach((item, rank) => {
      bm25Rank.set(item.idx, rank + 1);
      bm25Val.set(item.idx, item.score);
    });

    const vecRank = new Map<number, number>();
    const vecVal = new Map<number, number>();
    vecScores.forEach((item, rank) => {
      vecRank.set(item.idx, rank + 1);
      vecVal.set(item.idx, item.score);
    });

    // 3. Reciprocal Rank Fusion (RRF, k = 60)
    const candidateIdxs = new Set([...bm25Rank.keys(), ...vecRank.keys()]);
    const fused: RetrievalHit[] = [];

    for (const idx of candidateIdxs) {
      const r1 = bm25Rank.get(idx) ?? N + 1;
      const r2 = vecRank.get(idx) ?? N + 1;
      const rrf = 1 / (60 + r1) + 1 / (60 + r2);
      const chunk = this.chunks[idx];
      fused.push({
        chunkId: chunk.id,
        filePath: chunk.filePath,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        symbol: chunk.symbol,
        bm25Score: Number((bm25Val.get(idx) || 0).toFixed(3)),
        vectorScore: Number((vecVal.get(idx) || 0).toFixed(3)),
        rrfScore: Number(rrf.toFixed(4)),
        snippet: chunk.content.split('\n').slice(0, 14).join('\n'),
      });
    }

    fused.sort((a, b) => b.rrfScore - a.rrfScore);
    return fused.slice(0, topK);
  }
}
