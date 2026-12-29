import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { BrainIcon, ExternalLinkIcon, PlusIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useProjectEntriesQuery, useProjectFileQuery } from "../files/projectFilesQueryState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

type MemoryCategory = "user" | "feedback" | "project" | "reference";
const CATEGORIES: ReadonlyArray<MemoryCategory> = ["user", "feedback", "project", "reference"];

function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/**
 * Provider-agnostic persistent project memory browser & editor (.t3/memory/MEMORY.md + typed
 * topic files). Shared across Claude, OpenAI, and Gemini workers on every turn.
 */
export function CoordinatorMemorySection(props: {
  readonly threadRef: ScopedThreadRef;
  readonly project: EnvironmentProject | null;
  readonly cwd: string | null;
  readonly onSendCoordinatorPrompt?: ((prompt: string) => Promise<void> | void) | undefined;
}) {
  const gt = useGT();
  const { environmentId } = props.threadRef;
  const cwd = props.cwd ?? props.project?.workspaceRoot ?? null;
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });

  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | "all">("all");
  const [composerOpen, setComposerOpen] = useState(false);
  const [newCategory, setNewCategory] = useState<MemoryCategory>("project");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [distilling, setDistilling] = useState(false);

  const indexQuery = useProjectFileQuery(environmentId, cwd ?? "", ".t3/memory/MEMORY.md");
  const userEntries = useProjectEntriesQuery(environmentId, cwd ?? "", ".t3/memory/topics/user");
  const feedbackEntries = useProjectEntriesQuery(
    environmentId,
    cwd ?? "",
    ".t3/memory/topics/feedback",
  );
  const projectEntries = useProjectEntriesQuery(
    environmentId,
    cwd ?? "",
    ".t3/memory/topics/project",
  );
  const referenceEntries = useProjectEntriesQuery(
    environmentId,
    cwd ?? "",
    ".t3/memory/topics/reference",
  );

  const openFileInViewer = (relativePath: string) => {
    if (!cwd) return;
    useRightPanelStore.getState().openFile(props.threadRef, projectPanelPath(relativePath));
  };

  const refreshAll = () => {
    indexQuery.refresh();
    userEntries.refresh();
    feedbackEntries.refresh();
    projectEntries.refresh();
    referenceEntries.refresh();
  };

  const allTopicFiles: Array<{
    readonly category: MemoryCategory;
    readonly name: string;
    readonly relativePath: string;
  }> = [];
  const pushFrom = (
    category: MemoryCategory,
    entries: ReadonlyArray<{ readonly kind: string; readonly path: string }> | undefined,
  ) => {
    for (const entry of entries ?? []) {
      if (entry.kind !== "file" || !entry.path.endsWith(".md")) continue;
      const baseName = entry.path.split(/[\\/]/).at(-1) ?? entry.path;
      allTopicFiles.push({
        category,
        name: baseName.slice(0, -3).replaceAll("-", " "),
        relativePath: entry.path,
      });
    }
  };
  pushFrom("user", userEntries.data?.entries);
  pushFrom("feedback", feedbackEntries.data?.entries);
  pushFrom("project", projectEntries.data?.entries);
  pushFrom("reference", referenceEntries.data?.entries);

  const filteredTopics =
    categoryFilter === "all"
      ? allTopicFiles
      : allTopicFiles.filter((item) => item.category === categoryFilter);

  const handleSaveMemory = async () => {
    if (!cwd || !canWriteFiles || saving) return;
    const title = newTitle.trim();
    const body = newBody.trim();
    const slug = sanitizeSlug(title);
    if (!title || !body || !slug) return;
    setSaving(true);
    const nowIso = new Date().toISOString();
    const relativePath = `.t3/memory/topics/${newCategory}/${slug}.md`;
    const markdown = [
      "---",
      `category: ${newCategory}`,
      `title: "${title.replaceAll('"', '\\"')}"`,
      `updatedAt: ${nowIso}`,
      "---",
      "",
      body,
      "",
    ].join("\n");
    const result = await writeFile({
      environmentId,
      input: {
        cwd,
        relativePath,
        contents: markdown,
      },
    });
    if (result._tag === "Success") {
      // Ensure MEMORY.md exists so every provider reads the shared index immediately.
      if (!indexQuery.isFile) {
        await writeFile({
          environmentId,
          input: {
            cwd,
            relativePath: ".t3/memory/MEMORY.md",
            contents: `# Project Memory\n\nShared persistent notes across Claude, OpenAI, and Gemini sessions.\n\n## Topic Index\n\n- **${title}** (\`${relativePath}\`)\n`,
          },
        });
      }
      setNewTitle("");
      setNewBody("");
      setComposerOpen(false);
      refreshAll();
      toastManager.add({
        type: "success",
        title: gt`Saved project memory`,
        description: relativePath,
      });
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not save project memory`,
      });
    }
    setSaving(false);
  };

  const handleDistillRecent = async () => {
    if (!props.onSendCoordinatorPrompt || distilling) return;
    setDistilling(true);
    let ok = false;
    try {
      await props.onSendCoordinatorPrompt(
        "Review our recently completed project threads and distill durable architectural decisions, user preferences, pitfalls, and external references into shared project memory using `t3_project_memory_write`. Keep entries concise and avoid duplicating existing memories from `t3_project_memory_list`.",
      );
      ok = true;
    } catch {
      // Errors surfaced by session mutation pipeline.
    }
    if (ok) {
      toastManager.add({
        type: "success",
        title: gt`Asked Coordinator to distill memory`,
      });
    }
    setDistilling(false);
  };

  if (!cwd) return null;

  return (
    <section
      data-coordinator-memory-section=""
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/15 p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <BrainIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
          <h3 className="truncate font-medium text-foreground text-xs">
            <T>Project memory</T>
          </h3>
          <Badge variant="outline" size="sm">
            {allTopicFiles.length}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={refreshAll}
            title={gt`Refresh memory files`}
          >
            <RefreshCwIcon aria-hidden className="size-3" />
          </Button>
          {props.onSendCoordinatorPrompt ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={distilling}
              onClick={() => void handleDistillRecent()}
            >
              <T>Distill</T>
            </Button>
          ) : null}
          {canWriteFiles ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setComposerOpen((open) => !open)}
            >
              {composerOpen ? (
                <XIcon aria-hidden className="size-3" />
              ) : (
                <PlusIcon aria-hidden className="size-3" />
              )}
              <T>Add</T>
            </Button>
          ) : null}
        </div>
      </div>

      <p className="text-2xs text-muted-foreground leading-snug">
        <T>
          Shared across Claude, OpenAI, and Gemini workers via .t3/memory/MEMORY.md and typed topic
          files.
        </T>
      </p>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => setCategoryFilter("all")}
          className={cn(
            "rounded-md px-1.5 py-0.5 text-2xs transition-colors",
            categoryFilter === "all"
              ? "bg-primary/15 font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          <T>All</T>
        </button>
        {CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setCategoryFilter(category)}
            className={cn(
              "rounded-md px-1.5 py-0.5 text-2xs capitalize transition-colors",
              categoryFilter === category
                ? "bg-primary/15 font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {category}
          </button>
        ))}
        {indexQuery.isFile ? (
          <button
            type="button"
            onClick={() => openFileInViewer(".t3/memory/MEMORY.md")}
            className="ml-auto inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
          >
            <span>
              <Var>{"MEMORY.md"}</Var>
            </span>
            <ExternalLinkIcon aria-hidden className="size-2.5" />
          </button>
        ) : null}
      </div>

      {composerOpen ? (
        <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-background p-2">
          <div className="flex items-center gap-1.5">
            <select
              aria-label={gt`Memory category`}
              value={newCategory}
              onChange={(event) => setNewCategory(event.currentTarget.value as MemoryCategory)}
              className="h-7 rounded-md border border-border/60 bg-background px-2 text-2xs text-foreground focus:border-ring focus:outline-hidden"
            >
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newTitle}
              onChange={(event) => setNewTitle(event.currentTarget.value)}
              placeholder={gt`Short memory title`}
              className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground focus:border-ring focus:outline-hidden"
            />
          </div>
          <textarea
            rows={3}
            value={newBody}
            onChange={(event) => setNewBody(event.currentTarget.value)}
            placeholder={gt`Durable preference, architectural rule, or project reference...`}
            className="w-full rounded-md border border-border/60 bg-background p-2 text-xs text-foreground focus:border-ring focus:outline-hidden"
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="xs" variant="ghost" onClick={() => setComposerOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={saving || newTitle.trim().length === 0 || newBody.trim().length === 0}
              onClick={() => void handleSaveMemory()}
            >
              {saving ? <T>Saving...</T> : <T>Save memory</T>}
            </Button>
          </div>
        </div>
      ) : null}

      {filteredTopics.length === 0 ? (
        <p className="rounded-md border border-dashed border-border/60 px-2.5 py-2 text-2xs text-muted-foreground">
          {allTopicFiles.length === 0 ? (
            <T>
              No saved project memories yet. Add one above or click Distill to extract learnings
              from completed threads.
            </T>
          ) : (
            <T>
              No memories in <Var>{categoryFilter}</Var>.
            </T>
          )}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {filteredTopics.map((topic) => (
            <button
              key={topic.relativePath}
              type="button"
              onClick={() => openFileInViewer(topic.relativePath)}
              className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/70 px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Badge variant="outline" size="sm" className="shrink-0">
                  <span className="capitalize">{topic.category}</span>
                </Badge>
                <span className="truncate font-medium text-foreground text-xs">{topic.name}</span>
              </div>
              <ExternalLinkIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
