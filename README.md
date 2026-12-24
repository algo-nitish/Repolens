# RepoLens — Multi-Agent GitHub Codebase & PR Reviewer

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=node.js&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini_2.5_Flash-Optional-4285F4?style=flat-square&logo=google&logoColor=white)

**Live Demo:** **[https://repolens-esov.onrender.com](https://repolens-esov.onrender.com)**

**RepoLens** is a full-stack developer workbench that ingests any public GitHub repository or Pull Request, builds a **Hybrid RAG index (BM25 + TF-IDF Cosine Vector Search with Reciprocal Rank Fusion)**, and runs a **Multi-Agent Code Review Pipeline** with live Server-Sent Events (SSE) telemetry.

---

## Screenshots

### 1. Code Review Workbench & Inline Diff Patches (Dark Mode)
Inspects source files with syntax highlighting, CWE security tags, severity filters, code health score (`A`–`D`), and GitHub-style inline fix diffs.

![RepoLens Dark Mode Code Review Workbench](docs/screenshots/workbench-dark.png)

### 2. Hybrid RAG Codebase Q&A with Clickable Citations (Day Mode)
Ask architecture or security questions about any indexed repository. Every answer cites exact `file:startLine-endLine` ranges with live **BM25**, **Vector**, and **RRF** retrieval scores.

![RepoLens Day Mode Hybrid RAG Q&A](docs/screenshots/workbench-light-rag.png)

### 3. Multi-Agent Pipeline Trace & Latency Telemetry
Tracks each node in the directed review pipeline (`ingest_repo` → `chunk_and_index` → `static_security_agent` → `gemini_review_agent`) with millisecond-level execution timing and chunk counts.

![RepoLens Multi-Agent Trace](docs/screenshots/agent-trace.png)

---

## Architecture

```mermaid
flowchart LR
    A[GitHub Repo / PR URL] --> B[Node 1: ingest_repo\nGitHub REST API]
    B --> C[Node 2: chunk_and_index\nLine Chunker + BM25 & Vector RRF]
    C --> D[Node 3: static_security_agent\nOWASP Top 10 + CWE + Diffs]
    D --> E[Node 4: gemini_review_agent\nOptional Gemini 2.5 Flash Pass]
    E --> F[SSE Stream to React Workbench]
    C --> G[Ask Repo RAG Q&A\nClickable file:line Citations]
    D --> H[Unit Test Generator\nVitest / Pytest]
```

---

## Core Features

- **Live GitHub Repo & PR Ingestion:** Paste any public GitHub URL (`https://github.com/owner/repo`, `owner/repo`, or `.../pull/123`) to fetch trees, source blobs, and PR diffs in parallel.
- **Hybrid RAG Engine (Zero-Key Ready):** Combines **BM25 lexical scoring** and **TF-IDF cosine similarity** via **Reciprocal Rank Fusion (RRF)** to retrieve exact line ranges with zero external vector DB setup required.
- **Multi-Agent Security & Bug Analysis:** Flags SQL injection (`CWE-89`), `eval()` RCE (`CWE-95`), hardcoded secret fallbacks (`CWE-798`), non-timing-safe HMAC comparisons (`CWE-208`), open redirects (`CWE-601`), TOCTOU race conditions (`CWE-362`), and memory leaks—complete with suggested diff patches.
- **Optional Gemini 2.5 Flash Deep Review:** Works out of the box with its built-in local engine; add a free `GEMINI_API_KEY` in Settings (or `server/.env`) to unlock LLM architectural reviews, natural-language RAG answers, and AI-synthesized unit tests.
- **Unit Test Suite Generator:** Generates Vitest or Pytest suites covering happy-path, boundary, and security regression cases for any open file.
- **Day & Night Theme:** Crisp light and obsidian dark modes persisted in `localStorage`.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons |
| **Backend** | Node.js, TypeScript, Express, Zod, Server-Sent Events (SSE) |
| **Search & AI** | Custom Hybrid BM25 + TF-IDF Cosine RRF Index, Gemini 2.5 Flash API |

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Service health & engine status |
| `GET` | `/api/repos/ingest-stream` | SSE stream running the 4-node ingestion & review pipeline |
| `POST` | `/api/repos/ingest` | Synchronous JSON ingestion & review endpoint |
| `POST` | `/api/repos/:id/ask` | Hybrid RAG Q&A returning grounded answers & scored citations |
| `POST` | `/api/repos/:id/tests` | Generates Vitest / Pytest unit tests for a target file |

---

## Local Setup

```bash
# 1. Clone the repository
git clone https://github.com/algo-nitish/Repolens.git
cd Repolens

# 2. Install dependencies
npm install
npm --prefix server install
npm --prefix client install

# 3. (Optional) Configure environment variables
cp server/.env.example server/.env
# Add GEMINI_API_KEY and/or GITHUB_TOKEN inside server/.env

# 4. Run frontend and backend concurrently
npm run dev
```

- **Frontend Workbench:** `http://localhost:5173`
- **Backend API:** `http://localhost:4000`

---

## Author

Built by **Nitish Chauhan** — B.Tech CSE (Data Science) · [GitHub](https://github.com/algo-nitish)
