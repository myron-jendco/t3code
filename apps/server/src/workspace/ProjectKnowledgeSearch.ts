import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

export const PROJECT_KNOWLEDGE_DIR = ".t3/knowledge";
export const PROJECT_KNOWLEDGE_QUOTA_BYTES = 25 * 1024 * 1024; // 25 MiB per project vault
const MAX_INDEXABLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB per document for chunk indexing
const CHUNK_TARGET_CHARS = 760;
const CHUNK_OVERLAP_CHARS = 120;

export interface ProjectKnowledgeFileEntry {
  readonly relativePath: string;
  readonly name: string;
  readonly byteSize: number;
  readonly extension: string;
  readonly searchable: boolean;
}

export interface ProjectKnowledgeSearchHit {
  readonly relativePath: string;
  readonly heading: string | null;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly score: number;
  readonly excerpt: string;
}

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
  ".xml",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".sql",
  ".sh",
  ".env",
  ".ini",
  ".log",
  ".rst",
  ".adoc",
  ".pdf",
]);

function joinWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const sep = isWindowsAbsolutePath(workspaceRoot) ? "\\" : "/";
  const cleanRoot = workspaceRoot.replace(/[\\/]+$/, "");
  const cleanRel = relativePath.replace(/^[\\/]+/, "").replaceAll("/", sep);
  return `${cleanRoot}${sep}${cleanRel}`;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * Lightweight, zero-dependency PDF text extraction for uncompressed or literal text operators
 * (`(...) Tj` / `[...] TJ`) so uploaded specs/PDFs participate in hybrid retrieval cleanly.
 */
export function extractTextFromPdfBytes(bytes: Uint8Array): string {
  const latin1 = Buffer.from(bytes).toString("latin1");
  const fragments: Array<string> = [];
  const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = literalRegex.exec(latin1)) !== null) {
    const raw = match[1];
    if (!raw) continue;
    const decoded = raw
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, " ")
      .replace(/\\t/g, " ")
      .replace(/\\([()\\])/g, "$1")
      .replace(/[^\x20-\x7E\n]/g, " ")
      .trim();
    if (decoded.length >= 2) fragments.push(decoded);
  }
  const arrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((match = arrayRegex.exec(latin1)) !== null) {
    const inside = match[1] ?? "";
    const parts: Array<string> = [];
    const inner = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let m2: RegExpExecArray | null;
    while ((m2 = inner.exec(inside)) !== null) {
      if (m2[1]) {
        parts.push(m2[1].replace(/\\([()\\])/g, "$1").replace(/[^\x20-\x7E]/g, " "));
      }
    }
    const joined = parts.join("").trim();
    if (joined.length >= 2) fragments.push(joined);
  }
  return fragments.join("\n");
}

interface TextChunk {
  readonly relativePath: string;
  readonly heading: string | null;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly text: string;
  readonly tokens: ReadonlyArray<string>;
  readonly trigrams: ReadonlySet<string>;
}

export function tokenizeForSearch(input: string): Array<string> {
  return input
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/u)
    .filter((token) => token.length >= 2);
}

function charTrigrams(input: string): Set<string> {
  const normalized = input.toLowerCase().replace(/\s+/g, " ").trim();
  const grams = new Set<string>();
  if (normalized.length < 3) {
    if (normalized.length > 0) grams.add(normalized);
    return grams;
  }
  for (let i = 0; i <= normalized.length - 3 && grams.size < 1800; i += 1) {
    grams.add(normalized.slice(i, i + 3));
  }
  return grams;
}

export function chunkDocumentText(relativePath: string, text: string): Array<TextChunk> {
  const lines = text.split(/\r?\n/);
  const chunks: Array<TextChunk> = [];
  let currentHeading: string | null = null;
  let buffer: Array<string> = [];
  let bufferStartLine = 1;
  let bufferLen = 0;

  const flush = (endLine: number) => {
    const joined = buffer.join("\n").trim();
    if (joined.length > 0) {
      chunks.push({
        relativePath,
        heading: currentHeading,
        lineStart: bufferStartLine,
        lineEnd: Math.max(bufferStartLine, endLine),
        text: joined,
        tokens: tokenizeForSearch(currentHeading ? `${currentHeading}\n${joined}` : joined),
        trigrams: charTrigrams(currentHeading ? `${currentHeading} ${joined}` : joined),
      });
    }
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? "";
    const lineNo = idx + 1;
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch?.[1]) {
      if (buffer.length > 0) {
        flush(lineNo - 1);
        buffer = [];
        bufferLen = 0;
      }
      currentHeading = headingMatch[1].trim();
      bufferStartLine = lineNo;
    }
    if (buffer.length === 0) bufferStartLine = lineNo;
    buffer.push(line);
    bufferLen += line.length + 1;
    if (bufferLen >= CHUNK_TARGET_CHARS) {
      flush(lineNo);
      // Keep overlap lines at end of buffer for boundary continuity.
      const overlapLines: Array<string> = [];
      let overlapLen = 0;
      for (let j = buffer.length - 1; j >= 0 && overlapLen < CHUNK_OVERLAP_CHARS; j -= 1) {
        const candidate = buffer[j]!;
        overlapLines.unshift(candidate);
        overlapLen += candidate.length + 1;
      }
      buffer = overlapLines;
      bufferLen = overlapLen;
      bufferStartLine = Math.max(1, lineNo - overlapLines.length + 1);
    }
  }
  if (buffer.length > 0) {
    flush(lines.length);
  }
  return chunks;
}

/**
 * Pure hybrid BM25 lexical + character-trigram fuzzy ranker over chunked knowledge documents.
 */
export function rankKnowledgeChunks(
  chunks: ReadonlyArray<TextChunk>,
  query: string,
  limit = 8,
): Array<ProjectKnowledgeSearchHit> {
  const queryTokens = tokenizeForSearch(query);
  const queryTrigrams = charTrigrams(query);
  if (chunks.length === 0 || (queryTokens.length === 0 && queryTrigrams.size === 0)) {
    return [];
  }

  const docCount = chunks.length;
  const avgLen =
    chunks.reduce((sum, chunk) => sum + chunk.tokens.length, 0) / Math.max(1, docCount);
  const docFreq = new Map<string, number>();
  for (const token of new Set(queryTokens)) {
    let count = 0;
    for (const chunk of chunks) {
      if (chunk.tokens.includes(token)) count += 1;
    }
    docFreq.set(token, count);
  }

  const k1 = 1.5;
  const b = 0.75;
  const normalizedQuery = query.toLowerCase().trim();

  const scored: Array<ProjectKnowledgeSearchHit> = [];
  for (const chunk of chunks) {
    // 1. BM25 lexical score
    const tf = new Map<string, number>();
    for (const token of chunk.tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    let bm25 = 0;
    for (const term of queryTokens) {
      const freq = tf.get(term) ?? 0;
      if (freq === 0) continue;
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      const denom = freq + k1 * (1 - b + (b * chunk.tokens.length) / Math.max(1, avgLen));
      bm25 += idf * ((freq * (k1 + 1)) / denom);
    }

    // 2. Fuzzy character-trigram overlap (semantic / typo / compound-word resilience)
    let trigramOverlap = 0;
    for (const gram of queryTrigrams) {
      if (chunk.trigrams.has(gram)) trigramOverlap += 1;
    }
    const trigramRatio = queryTrigrams.size > 0 ? trigramOverlap / queryTrigrams.size : 0;

    // 3. Phrase / heading boost
    const phraseBoost =
      normalizedQuery.length >= 4 && chunk.text.toLowerCase().includes(normalizedQuery) ? 2.5 : 0;
    const headingBoost =
      chunk.heading !== null &&
      queryTokens.some((token) => chunk.heading!.toLowerCase().includes(token))
        ? 1.2
        : 0;

    const score = bm25 + trigramRatio * 3.0 + phraseBoost + headingBoost;
    if (score < 0.35) continue;

    const excerpt =
      chunk.text.length > 480 ? `${chunk.text.slice(0, 477).trimEnd()}...` : chunk.text;
    scored.push({
      relativePath: chunk.relativePath,
      heading: chunk.heading,
      lineStart: chunk.lineStart,
      lineEnd: chunk.lineEnd,
      score: Math.round(score * 100) / 100,
      excerpt,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath));
  return scored.slice(0, Math.max(1, Math.min(25, limit)));
}

const walkKnowledgeDir = Effect.fn("ProjectKnowledgeSearch.walkDir")(function* (
  fs: FileSystem.FileSystem,
  workspaceRoot: string,
  relDir: string,
  depth = 0,
): Effect.fn.Return<Array<ProjectKnowledgeFileEntry>> {
  if (depth > 5) return [];
  const fullDir = joinWorkspacePath(workspaceRoot, relDir);
  const names = yield* fs
    .readDirectory(fullDir)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  const results: Array<ProjectKnowledgeFileEntry> = [];
  for (const name of names) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const relPath = `${relDir}/${name}`;
    const fullPath = joinWorkspacePath(workspaceRoot, relPath);
    const stat = yield* fs.stat(fullPath).pipe(Effect.orElseSucceed(() => null));
    if (stat === null) continue;
    if (stat.type === "Directory") {
      const nested = yield* walkKnowledgeDir(fs, workspaceRoot, relPath, depth + 1);
      results.push(...nested);
    } else if (stat.type === "File") {
      const ext = fileExtension(name);
      const byteSize = Number(stat.size);
      results.push({
        relativePath: relPath,
        name,
        byteSize,
        extension: ext,
        searchable:
          (TEXT_EXTENSIONS.has(ext) || ext === "") && byteSize <= MAX_INDEXABLE_FILE_BYTES,
      });
    }
  }
  return results;
});

export const listProjectKnowledgeFiles = Effect.fn("ProjectKnowledgeSearch.list")(function* (
  workspaceRoot: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* walkKnowledgeDir(fs, workspaceRoot, PROJECT_KNOWLEDGE_DIR);
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const totalBytes = files.reduce((sum, file) => sum + file.byteSize, 0);
  return {
    directory: PROJECT_KNOWLEDGE_DIR,
    quotaBytes: PROJECT_KNOWLEDGE_QUOTA_BYTES,
    totalBytes,
    files,
  };
});

export const searchProjectKnowledge = Effect.fn("ProjectKnowledgeSearch.search")(function* (
  workspaceRoot: string,
  query: string,
  options?: {
    readonly limit?: number;
    readonly extraRelativePaths?: ReadonlyArray<string>;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const listed = yield* listProjectKnowledgeFiles(workspaceRoot);
  const pathsToRead: Array<{ readonly relativePath: string; readonly extension: string }> =
    listed.files
      .filter((file) => file.searchable)
      .map((file) => ({ relativePath: file.relativePath, extension: file.extension }));

  const seen = new Set(pathsToRead.map((item) => item.relativePath));
  for (const extra of options?.extraRelativePaths ?? []) {
    const clean = extra.trim().replace(/^[\\/]+/, "");
    if (!clean || clean.includes("..") || seen.has(clean)) continue;
    seen.add(clean);
    pathsToRead.push({ relativePath: clean, extension: fileExtension(clean) });
  }

  const allChunks: Array<TextChunk> = [];
  for (const entry of pathsToRead.slice(0, 120)) {
    const fullPath = joinWorkspacePath(workspaceRoot, entry.relativePath);
    if (entry.extension === ".pdf") {
      const bytes = yield* fs.readFile(fullPath).pipe(Effect.orElseSucceed(() => null));
      if (bytes === null || bytes.byteLength > MAX_INDEXABLE_FILE_BYTES) continue;
      const extracted = extractTextFromPdfBytes(bytes);
      if (extracted.trim().length > 0) {
        allChunks.push(...chunkDocumentText(entry.relativePath, extracted));
      }
    } else {
      const text = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => null));
      if (text === null || text.length === 0) continue;
      allChunks.push(...chunkDocumentText(entry.relativePath, text));
    }
  }

  const hits = rankKnowledgeChunks(allChunks, query, options?.limit ?? 8);
  return {
    query,
    searchedFiles: pathsToRead.length,
    totalChunks: allChunks.length,
    hits,
  };
});
