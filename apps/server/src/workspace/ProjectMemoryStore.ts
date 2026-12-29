import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

export const PROJECT_MEMORY_DIR = ".t3/memory";
export const PROJECT_MEMORY_INDEX_RELATIVE_PATH = ".t3/memory/MEMORY.md";
export const PROJECT_MEMORY_TOPICS_DIR = ".t3/memory/topics";

export const ProjectMemoryCategory = Schema.Literals(["user", "feedback", "project", "reference"]);
export type ProjectMemoryCategory = typeof ProjectMemoryCategory.Type;

export const PROJECT_MEMORY_CATEGORIES: ReadonlyArray<ProjectMemoryCategory> = [
  "user",
  "feedback",
  "project",
  "reference",
];

export interface ProjectMemoryEntrySummary {
  readonly category: ProjectMemoryCategory;
  readonly slug: string;
  readonly relativePath: string;
  readonly title: string;
  readonly summary: string;
  readonly updatedAt: string | null;
  readonly sourceThreadId: string | null;
}

export interface ProjectMemoryEntryDetail extends ProjectMemoryEntrySummary {
  readonly content: string;
}

const INDEX_START_MARKER = "<!-- t3-memory-index:start -->";
const INDEX_END_MARKER = "<!-- t3-memory-index:end -->";

function joinWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const sep = isWindowsAbsolutePath(workspaceRoot) ? "\\" : "/";
  const cleanRoot = workspaceRoot.replace(/[\\/]+$/, "");
  const cleanRel = relativePath.replace(/^[\\/]+/, "").replaceAll("/", sep);
  return `${cleanRoot}${sep}${cleanRel}`;
}

export function sanitizeMemorySlug(raw: string): string | null {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (normalized.length === 0 || normalized.includes("..")) return null;
  return normalized;
}

export function topicMemoryRelativePath(category: ProjectMemoryCategory, slug: string): string {
  return `${PROJECT_MEMORY_TOPICS_DIR}/${category}/${slug}.md`;
}

export function parseMemoryMarkdown(
  raw: string,
  fallbackTitle: string,
): {
  readonly title: string;
  readonly category: ProjectMemoryCategory | null;
  readonly updatedAt: string | null;
  readonly sourceThreadId: string | null;
  readonly body: string;
} {
  let title = fallbackTitle;
  let category: ProjectMemoryCategory | null = null;
  let updatedAt: string | null = null;
  let sourceThreadId: string | null = null;
  let body = raw;

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const frontmatter = fmMatch[1] ?? "";
    body = (fmMatch[2] ?? "").trim();
    for (const line of frontmatter.split(/\r?\n/)) {
      const colonIdx = line.indexOf(":");
      if (colonIdx <= 0) continue;
      const key = line.slice(0, colonIdx).trim().toLowerCase();
      const value = line
        .slice(colonIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (key === "title" && value.length > 0) title = value;
      else if (
        key === "category" &&
        (value === "user" || value === "feedback" || value === "project" || value === "reference")
      ) {
        category = value;
      } else if (key === "updatedat" && value.length > 0) updatedAt = value;
      else if (key === "sourcethreadid" && value.length > 0) sourceThreadId = value;
    }
  } else {
    body = raw.trim();
    const headingMatch = body.match(/^#\s+(.+)$/m);
    if (headingMatch?.[1]) {
      title = headingMatch[1].trim();
    }
  }

  return { title, category, updatedAt, sourceThreadId, body };
}

export function summarizeMemoryBody(body: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0 && !line.startsWith("<!--"));
  if (!firstLine) return "";
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}

export function formatTopicMemoryMarkdown(input: {
  readonly category: ProjectMemoryCategory;
  readonly title: string;
  readonly content: string;
  readonly updatedAt: string;
  readonly sourceThreadId?: string | null;
}): string {
  const safeTitle = input.title.replace(/[\r\n]+/g, " ").trim();
  const lines = [
    "---",
    `category: ${input.category}`,
    `title: "${safeTitle.replaceAll('"', '\\"')}"`,
    `updatedAt: ${input.updatedAt}`,
    ...(input.sourceThreadId ? [`sourceThreadId: ${input.sourceThreadId}`] : []),
    "---",
    "",
    input.content.trim(),
    "",
  ];
  return lines.join("\n");
}

function renderMemoryIndexBlock(entries: ReadonlyArray<ProjectMemoryEntrySummary>): string {
  if (entries.length === 0) {
    return `${INDEX_START_MARKER}\n_No topic memory files yet._\n${INDEX_END_MARKER}`;
  }
  const byCategory = new Map<ProjectMemoryCategory, Array<ProjectMemoryEntrySummary>>();
  for (const cat of PROJECT_MEMORY_CATEGORIES) byCategory.set(cat, []);
  for (const entry of entries) {
    byCategory.get(entry.category)?.push(entry);
  }
  const lines: Array<string> = [INDEX_START_MARKER];
  for (const cat of PROJECT_MEMORY_CATEGORIES) {
    const items = byCategory.get(cat) ?? [];
    if (items.length === 0) continue;
    lines.push(`### ${cat[0]!.toUpperCase()}${cat.slice(1)}`);
    for (const item of items) {
      const suffix = item.summary.length > 0 ? `: ${item.summary}` : "";
      lines.push(`- **${item.title}** (\`${item.relativePath}\`)${suffix}`);
    }
    lines.push("");
  }
  lines.push(INDEX_END_MARKER);
  return lines.join("\n");
}

export const listProjectMemoryEntries = Effect.fn("ProjectMemoryStore.list")(function* (
  workspaceRoot: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const entries: Array<ProjectMemoryEntrySummary> = [];
  for (const category of PROJECT_MEMORY_CATEGORIES) {
    const dir = joinWorkspacePath(workspaceRoot, `${PROJECT_MEMORY_TOPICS_DIR}/${category}`);
    const names = yield* fs
      .readDirectory(dir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const slug = sanitizeMemorySlug(name.slice(0, -3));
      if (!slug) continue;
      const relativePath = topicMemoryRelativePath(category, slug);
      const fullPath = joinWorkspacePath(workspaceRoot, relativePath);
      const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => null));
      if (raw === null) continue;
      const parsed = parseMemoryMarkdown(raw, slug);
      entries.push({
        category,
        slug,
        relativePath,
        title: parsed.title,
        summary: summarizeMemoryBody(parsed.body),
        updatedAt: parsed.updatedAt,
        sourceThreadId: parsed.sourceThreadId,
      });
    }
  }
  entries.sort(
    (a, b) =>
      (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.title.localeCompare(b.title),
  );
  const indexPath = joinWorkspacePath(workspaceRoot, PROJECT_MEMORY_INDEX_RELATIVE_PATH);
  const indexContent = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => null));
  return {
    indexPath: PROJECT_MEMORY_INDEX_RELATIVE_PATH,
    hasIndex: indexContent !== null,
    entries,
  };
});

export const readProjectMemoryEntry = Effect.fn("ProjectMemoryStore.read")(function* (
  workspaceRoot: string,
  target:
    | { readonly kind: "index" }
    | { readonly kind: "topic"; readonly category: ProjectMemoryCategory; readonly slug: string },
) {
  const fs = yield* FileSystem.FileSystem;
  if (target.kind === "index") {
    const fullPath = joinWorkspacePath(workspaceRoot, PROJECT_MEMORY_INDEX_RELATIVE_PATH);
    const content = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => null));
    return content === null
      ? null
      : {
          relativePath: PROJECT_MEMORY_INDEX_RELATIVE_PATH,
          title: "MEMORY.md",
          category: null as ProjectMemoryCategory | null,
          slug: "MEMORY",
          updatedAt: null as string | null,
          sourceThreadId: null as string | null,
          content,
        };
  }
  const slug = sanitizeMemorySlug(target.slug);
  if (!slug) return null;
  const relativePath = topicMemoryRelativePath(target.category, slug);
  const fullPath = joinWorkspacePath(workspaceRoot, relativePath);
  const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => null));
  if (raw === null) return null;
  const parsed = parseMemoryMarkdown(raw, slug);
  return {
    relativePath,
    title: parsed.title,
    category: target.category,
    slug,
    updatedAt: parsed.updatedAt,
    sourceThreadId: parsed.sourceThreadId,
    content: parsed.body,
  };
});

export const syncMemoryIndexFile = Effect.fn("ProjectMemoryStore.syncIndex")(function* (
  workspaceRoot: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { entries } = yield* listProjectMemoryEntries(workspaceRoot);
  const memoryDir = joinWorkspacePath(workspaceRoot, PROJECT_MEMORY_DIR);
  yield* fs.makeDirectory(memoryDir, { recursive: true });
  const indexPath = joinWorkspacePath(workspaceRoot, PROJECT_MEMORY_INDEX_RELATIVE_PATH);
  const existing = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => null));
  const indexBlock = renderMemoryIndexBlock(entries);
  let nextContent: string;
  if (existing === null) {
    nextContent = `# Project Memory\n\nShared persistent notes across Claude, OpenAI, and Gemini sessions.\n\n## Topic Index\n\n${indexBlock}\n`;
  } else {
    const startIdx = existing.indexOf(INDEX_START_MARKER);
    const endIdx = existing.indexOf(INDEX_END_MARKER);
    if (startIdx >= 0 && endIdx > startIdx) {
      nextContent = `${existing.slice(0, startIdx)}${indexBlock}${existing.slice(endIdx + INDEX_END_MARKER.length)}`;
    } else {
      nextContent = `${existing.trimEnd()}\n\n## Topic Index\n\n${indexBlock}\n`;
    }
  }
  yield* fs.writeFileString(indexPath, nextContent);
  return { indexPath: PROJECT_MEMORY_INDEX_RELATIVE_PATH, entryCount: entries.length };
});

export const writeProjectMemoryEntry = Effect.fn("ProjectMemoryStore.write")(function* (
  workspaceRoot: string,
  input: {
    readonly category: ProjectMemoryCategory;
    readonly slug: string;
    readonly title: string;
    readonly content: string;
    readonly updatedAt: string;
    readonly sourceThreadId?: string | null;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const slug = sanitizeMemorySlug(input.slug);
  if (!slug) {
    return yield* Effect.fail("Memory slug must contain alphanumeric characters.");
  }
  const relativePath = topicMemoryRelativePath(input.category, slug);
  const topicDir = joinWorkspacePath(
    workspaceRoot,
    `${PROJECT_MEMORY_TOPICS_DIR}/${input.category}`,
  );
  yield* fs.makeDirectory(topicDir, { recursive: true });
  const formatted = formatTopicMemoryMarkdown({
    category: input.category,
    title: input.title,
    content: input.content,
    updatedAt: input.updatedAt,
    ...(input.sourceThreadId !== undefined ? { sourceThreadId: input.sourceThreadId } : {}),
  });
  yield* fs.writeFileString(joinWorkspacePath(workspaceRoot, relativePath), formatted);
  yield* syncMemoryIndexFile(workspaceRoot);
  return {
    category: input.category,
    slug,
    relativePath,
    title: input.title.trim(),
    summary: summarizeMemoryBody(input.content),
    updatedAt: input.updatedAt,
    sourceThreadId: input.sourceThreadId ?? null,
  } satisfies ProjectMemoryEntrySummary;
});

export const deleteProjectMemoryEntry = Effect.fn("ProjectMemoryStore.delete")(function* (
  workspaceRoot: string,
  category: ProjectMemoryCategory,
  rawSlug: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const slug = sanitizeMemorySlug(rawSlug);
  if (!slug) return false;
  const relativePath = topicMemoryRelativePath(category, slug);
  const fullPath = joinWorkspacePath(workspaceRoot, relativePath);
  const exists = yield* fs.exists(fullPath).pipe(Effect.orElseSucceed(() => false));
  if (!exists) return false;
  yield* fs.remove(fullPath).pipe(Effect.ignore);
  yield* syncMemoryIndexFile(workspaceRoot).pipe(Effect.ignore);
  return true;
});

/**
 * Produces a compact, token-budgeted project memory digest for prompt injection across all
 * providers (Claude, Codex, Gemini, ACP) so every agent reads the same project brain.
 */
export const readProjectMemoryDigestForPrompt = Effect.fn("ProjectMemoryStore.digestForPrompt")(
  function* (workspaceRoot: string, maxChars = 1_100) {
    const fs = yield* FileSystem.FileSystem;
    const indexPath = joinWorkspacePath(workspaceRoot, PROJECT_MEMORY_INDEX_RELATIVE_PATH);
    const rawIndex = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => null));
    const { entries } = yield* listProjectMemoryEntries(workspaceRoot);
    if (rawIndex === null && entries.length === 0) return null;

    const lines: Array<string> = [];
    if (rawIndex !== null) {
      // Strip the auto-generated index markers so we don't duplicate entries.
      const startIdx = rawIndex.indexOf(INDEX_START_MARKER);
      const endIdx = rawIndex.indexOf(INDEX_END_MARKER);
      const manualPart =
        startIdx >= 0 && endIdx > startIdx
          ? `${rawIndex.slice(0, startIdx)}\n${rawIndex.slice(endIdx + INDEX_END_MARKER.length)}`
          : rawIndex;
      const cleanedManual = manualPart
        .replace(/^#\s*Project Memory\s*$/im, "")
        .replace(/^##\s*Topic Index\s*$/im, "")
        .replace(/^Shared persistent notes across[^\n]*$/im, "")
        .trim();
      if (cleanedManual.length > 0) {
        lines.push(cleanedManual.slice(0, Math.floor(maxChars * 0.45)));
      }
    }
    if (entries.length > 0) {
      lines.push("Topics (read full details with t3_project_memory_read):");
      for (const entry of entries.slice(0, 14)) {
        const line = `- [${entry.category}/${entry.slug}] ${entry.title}${entry.summary ? `: ${entry.summary}` : ""}`;
        lines.push(line);
      }
    }
    const combined = lines.join("\n").trim();
    if (combined.length === 0) return null;
    return combined.length > maxChars ? `${combined.slice(0, maxChars - 3)}...` : combined;
  },
);
