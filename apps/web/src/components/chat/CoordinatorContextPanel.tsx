import { useAtomValue } from "@effect/atom-react";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { classifyProjectContextEntries } from "@t3tools/client-runtime/state/coordinator-overview";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemWriteScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FolderIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  TerminalSquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  useProjectEntriesQuery,
  useProjectFilePickerQuery,
  useProjectFileQuery,
} from "../files/projectFilesQueryState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { CoordinatorKnowledgeVault } from "./CoordinatorKnowledgeVault";
import { CoordinatorMemorySection } from "./CoordinatorMemorySection";
import { PierreEntryIcon } from "./PierreEntryIcon";

const PINNED_CONTEXT_STORAGE_PREFIX = "t3code:coordinator-pinned-context:v1:";

function pinnedStorageKey(environmentId: string, projectId: string): string {
  return `${PINNED_CONTEXT_STORAGE_PREFIX}${environmentId}:${projectId}`;
}

function readPinnedContextFiles(environmentId: string, projectId: string): ReadonlyArray<string> {
  try {
    const raw = localStorage.getItem(pinnedStorageKey(environmentId, projectId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

function writePinnedContextFiles(
  environmentId: string,
  projectId: string,
  paths: ReadonlyArray<string>,
): void {
  try {
    localStorage.setItem(pinnedStorageKey(environmentId, projectId), JSON.stringify(paths));
  } catch {
    // Storage quota or private browsing; keep in-memory state working.
  }
}

function pickInstructionFilePath(rootEntries: ReadonlyArray<{ readonly path: string }>): string {
  const byLower = new Map(rootEntries.map((entry) => [entry.path.toLowerCase(), entry.path]));
  return byLower.get("claude.md") ?? byLower.get("agents.md") ?? "CLAUDE.md";
}

function baseFileName(relativePath: string): string {
  return relativePath.split(/[\\/]/).at(-1) ?? relativePath;
}

/**
 * Dedicated Project Context tab inside the Coordinator right pane, matching Claude Projects'
 * Context view: editable shared Instructions card, Pinned files drop/pin zone, and browsable
 * workspace files list that opens files directly in T3 Code's viewer without losing the draft.
 */
export function CoordinatorContextPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly project: EnvironmentProject | null;
  readonly cwd: string | null;
  readonly onSendCoordinatorPrompt?: ((prompt: string) => Promise<void> | void) | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { resolvedTheme } = useTheme();
  const { threadRef, project, cwd } = props;
  const { environmentId } = threadRef;

  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const writeFileCommand = useAtomCommand(projectEnvironment.writeFile, {
    reportFailure: false,
  });
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "coordinator pinned context update",
    reportFailure: false,
  });

  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [directoryPath, setDirectoryPath] = useState("");
  const [editingInstructions, setEditingInstructions] = useState(false);
  const [instructionDraft, setInstructionDraft] = useState("");
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [dragOverPinZone, setDragOverPinZone] = useState(false);
  const [localPinnedPaths, setLocalPinnedPaths] = useState<ReadonlyArray<string>>(() =>
    project ? readPinnedContextFiles(environmentId, project.id) : [],
  );

  const projectOverride =
    project !== null ? serverSettings?.projectSettingsOverrides[project.id] : undefined;
  const serverPinnedPaths = projectOverride?.coordinatorPinnedContextFiles;
  const pinnedPaths = serverPinnedPaths !== undefined ? serverPinnedPaths : localPinnedPaths;

  const effectiveCwd = cwd ?? project?.workspaceRoot ?? "";
  const hasCwd = effectiveCwd.length > 0;
  const trimmedSearch = fileSearchQuery.trim();
  const isSearching = trimmedSearch.length > 0;

  // Always read the project root so we can detect CLAUDE.md / AGENTS.md / README.md reliably.
  const rootListing = useProjectEntriesQuery(environmentId, effectiveCwd, "");
  const currentListing = useProjectEntriesQuery(environmentId, effectiveCwd, directoryPath);
  const searchListing = useProjectFilePickerQuery(environmentId, effectiveCwd, trimmedSearch, 80);

  const rootEntries = hasCwd ? (rootListing.data?.entries ?? []) : [];
  const instructionFilePath = pickInstructionFilePath(rootEntries);
  const instructionQuery = useProjectFileQuery(
    environmentId,
    effectiveCwd,
    hasCwd ? instructionFilePath : null,
    hasCwd,
  );
  const instructionContents = instructionQuery.data?.contents ?? "";
  const instructionExists = instructionQuery.data !== null;

  const activeEntries = !hasCwd
    ? []
    : isSearching
      ? searchListing.entries
      : (currentListing.data?.entries ?? []);
  const classified = classifyProjectContextEntries(activeEntries, isSearching ? "" : "");
  const rootInstructionEntries = classifyProjectContextEntries(rootEntries).instructionFiles;

  const pinnedSet = new Set(pinnedPaths);

  const updatePinned = (next: ReadonlyArray<string>) => {
    const deduped = [...new Set(next.map((item) => item.trim()).filter((item) => item.length > 0))];
    setLocalPinnedPaths(deduped);
    if (project) {
      writePinnedContextFiles(environmentId, project.id, deduped);
      if (canWriteSettings) {
        void updateServerSettings({
          environmentId,
          input: {
            patch: {
              projectSettingsOverrides: {
                [project.id]: {
                  ...projectOverride,
                  coordinatorPinnedContextFiles: deduped,
                },
              },
            },
          },
        });
      }
    }
  };

  const projectMcpServerNames = Object.keys({
    ...serverSettings?.mcpServers,
    ...projectOverride?.mcpServers,
  }).filter((name) => {
    const override = projectOverride?.mcpServers?.[name];
    if (override === null || override?.enabled === false) return false;
    const base = serverSettings?.mcpServers?.[name];
    return override !== undefined || base?.enabled !== false;
  });
  const projectScripts = project?.scripts ?? [];
  const trackedFolders = project?.trackedFolders ?? [];

  const togglePinFile = (relativePath: string) => {
    if (pinnedSet.has(relativePath)) {
      updatePinned(pinnedPaths.filter((item) => item !== relativePath));
    } else {
      updatePinned([relativePath, ...pinnedPaths]);
    }
  };

  const openFileInPanel = (relativePath: string) => {
    useRightPanelStore.getState().openFile(threadRef, projectPanelPath(relativePath));
  };

  const startEditingInstructions = () => {
    setInstructionDraft(instructionContents);
    setEditingInstructions(true);
  };

  const saveInstructions = async () => {
    if (!hasCwd || savingInstructions) return;
    setSavingInstructions(true);
    const result = await writeFileCommand({
      environmentId,
      input: {
        cwd: effectiveCwd,
        relativePath: instructionFilePath,
        contents: instructionDraft,
      },
    });
    setSavingInstructions(false);
    if (result._tag === "Success") {
      setEditingInstructions(false);
      instructionQuery.refresh();
      rootListing.refresh();
      toastManager.add({
        type: "success",
        title: gt`Saved ${{ file: instructionFilePath }}`,
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title:
          failure instanceof Error
            ? failure.message
            : gt`Could not save ${{ file: instructionFilePath }}`,
      });
    }
  };

  const breadcrumbs = directoryPath.length > 0 ? directoryPath.split("/").filter(Boolean) : [];
  const trackedCount = 1 + (project?.trackedFolders?.length ?? 0);
  const isFilesLoading = isSearching ? searchListing.isPending : currentListing.isPending;

  if (!hasCwd) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <BookOpenIcon aria-hidden className="size-5 text-muted-foreground/60" />
        <p className="font-medium text-foreground text-xs">
          <T>No workspace attached</T>
        </p>
        <p className="max-w-56 text-muted-foreground text-2xs">
          <T>Open a project folder to inspect shared instructions and pinned context files.</T>
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="coordinator-context-panel"
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex flex-col gap-3.5 p-3">
          {/* Shared Project Instructions card (mirrors Claude Projects' Instructions box) */}
          <section
            data-coordinator-context-section="instructions"
            className="rounded-xl border border-border/75 bg-card/85 p-3 shadow-2xs"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <BookOpenIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <h3 className="truncate font-medium text-foreground text-xs">
                  <T>Instructions</T>
                </h3>
                <Badge variant="outline" size="sm">
                  {instructionFilePath}
                </Badge>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {instructionExists && !editingInstructions ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => openFileInPanel(instructionFilePath)}
                    aria-label={gt`Open ${{ file: instructionFilePath }}`}
                  >
                    <ExternalLinkIcon aria-hidden className="size-3" />
                  </Button>
                ) : null}
                {canWriteFiles && !editingInstructions ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={startEditingInstructions}
                  >
                    <PencilIcon aria-hidden className="size-3" />
                    <T>Edit</T>
                  </Button>
                ) : null}
              </div>
            </div>

            {editingInstructions ? (
              <div className="flex flex-col gap-2">
                <textarea
                  value={instructionDraft}
                  onChange={(event) => setInstructionDraft(event.currentTarget.value)}
                  rows={7}
                  aria-label={gt`Project instructions`}
                  placeholder={gt`Write conventions, architecture notes, and verification steps every coordinator and worker thread should follow…`}
                  className="w-full resize-y rounded-lg border border-border/75 bg-background p-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/75 focus:border-ring/70 focus:outline-hidden"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xs tabular-nums text-muted-foreground">
                    <T>
                      <Var>{instructionDraft.length}</Var> chars
                    </T>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={savingInstructions}
                      onClick={() => setEditingInstructions(false)}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      disabled={savingInstructions}
                      onClick={() => void saveInstructions()}
                    >
                      <CheckIcon aria-hidden className="size-3" />
                      {savingInstructions ? <T>Saving…</T> : <T>Save</T>}
                    </Button>
                  </div>
                </div>
              </div>
            ) : instructionQuery.isPending && !instructionExists ? (
              <div className="flex items-center gap-2 py-2 text-2xs text-muted-foreground">
                <Spinner size="xs" />
                <span>
                  <T>Reading project instructions…</T>
                </span>
              </div>
            ) : instructionExists && instructionContents.trim().length > 0 ? (
              <button
                type="button"
                onClick={
                  canWriteFiles
                    ? startEditingInstructions
                    : () => openFileInPanel(instructionFilePath)
                }
                className="line-clamp-4 w-full cursor-pointer rounded-md text-left text-2xs text-muted-foreground leading-relaxed transition-colors hover:text-foreground"
              >
                {instructionContents.trim()}
              </button>
            ) : (
              <button
                type="button"
                onClick={canWriteFiles ? startEditingInstructions : undefined}
                disabled={!canWriteFiles}
                className="w-full cursor-pointer rounded-md text-left text-2xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default"
              >
                <T>
                  Tell the coordinator and workers how to work in this project. Saved to{" "}
                  <Var>{instructionFilePath}</Var>.
                </T>
              </button>
            )}

            {rootInstructionEntries.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1 border-t border-border/50 pt-2">
                {rootInstructionEntries.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => openFileInPanel(entry.path)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/65 bg-background/80 px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  >
                    <PierreEntryIcon pathValue={entry.path} kind="file" theme={resolvedTheme} />
                    <span>{entry.path}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          {/* Provider-agnostic persistent Project Memory (.t3/memory/) */}
          <CoordinatorMemorySection
            threadRef={threadRef}
            project={project}
            cwd={cwd}
            onSendCoordinatorPrompt={props.onSendCoordinatorPrompt}
          />

          {/* Uploaded Project Knowledge Vault (.t3/knowledge/) + hybrid search */}
          <CoordinatorKnowledgeVault
            threadRef={threadRef}
            project={project}
            cwd={cwd}
            onSendCoordinatorPrompt={props.onSendCoordinatorPrompt}
          />

          {/* Pinned context files section (supports drag-and-drop & click-to-pin) */}
          <section data-coordinator-context-section="pinned" className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="inline-flex items-center gap-1.5 font-medium text-2xs text-muted-foreground">
                <PinIcon aria-hidden className="size-3" />
                <T>Pinned</T>
                {pinnedPaths.length > 0 ? (
                  <span className="tabular-nums text-muted-foreground/75">
                    {pinnedPaths.length}
                  </span>
                ) : null}
              </span>
            </div>

            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragOverPinZone(true);
              }}
              onDragLeave={() => setDragOverPinZone(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOverPinZone(false);
                const droppedPath = event.dataTransfer.getData("text/x-t3-context-file");
                if (droppedPath && !pinnedSet.has(droppedPath)) {
                  updatePinned([droppedPath, ...pinnedPaths]);
                }
              }}
              className={cn(
                "rounded-xl border transition-colors",
                pinnedPaths.length === 0
                  ? "border-dashed border-border/80 bg-muted/20 px-3 py-4 text-center"
                  : "divide-y divide-border/50 border-border/70 bg-card/70",
                dragOverPinZone && "border-primary/70 bg-accent/50",
              )}
            >
              {pinnedPaths.length === 0 ? (
                <p className="text-2xs text-muted-foreground">
                  <T>Drag a file here or click the pin icon below to keep it handy</T>
                </p>
              ) : (
                pinnedPaths.map((relativePath) => (
                  <div
                    key={relativePath}
                    className="group flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-accent/50"
                  >
                    <button
                      type="button"
                      onClick={() => openFileInPanel(relativePath)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    >
                      <PierreEntryIcon pathValue={relativePath} kind="file" theme={resolvedTheme} />
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium text-foreground text-xs">
                          {baseFileName(relativePath)}
                        </span>
                        {relativePath.includes("/") ? (
                          <span className="truncate text-2xs text-muted-foreground">
                            {relativePath}
                          </span>
                        ) : null}
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={gt`Unpin ${{ file: relativePath }}`}
                      onClick={() => togglePinFile(relativePath)}
                      className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-accent hover:text-foreground hover:opacity-100"
                    >
                      <PinOffIcon aria-hidden className="size-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Enriched project workspace environment: tracked repos, scripts, and MCP servers */}
          {trackedFolders.length > 0 ||
          projectScripts.length > 0 ||
          projectMcpServerNames.length > 0 ? (
            <section
              data-coordinator-context-section="environment"
              className="flex flex-col gap-2 rounded-xl border border-border/65 bg-muted/15 p-3"
            >
              {trackedFolders.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-2xs text-muted-foreground">
                    <T>Tracked repositories</T>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {trackedFolders.map((folder) => (
                      <Badge key={folder.path} variant="outline" size="sm">
                        <FolderIcon aria-hidden className="mr-1 size-2.5" />
                        {folder.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}

              {projectScripts.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-2xs text-muted-foreground">
                    <T>Project scripts</T>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {projectScripts.slice(0, 6).map((script) => (
                      <Badge key={script.id} variant="outline" size="sm">
                        <TerminalSquareIcon aria-hidden className="mr-1 size-2.5" />
                        {script.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}

              {projectMcpServerNames.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-2xs text-muted-foreground">
                    <T>MCP servers</T>
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {projectMcpServerNames.slice(0, 8).map((name) => (
                      <Badge key={name} variant="outline" size="sm">
                        <PlugIcon aria-hidden className="mr-1 size-2.5" />
                        {name}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* All project files browser */}
          <section data-coordinator-context-section="all-files" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="font-medium text-2xs text-muted-foreground">
                <T>All files</T>
              </span>
              {breadcrumbs.length > 0 && !isSearching ? (
                <div className="flex min-w-0 items-center gap-0.5 text-2xs text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => setDirectoryPath("")}
                    className="cursor-pointer rounded px-1 hover:bg-accent hover:text-foreground"
                  >
                    <T>Root</T>
                  </button>
                  {breadcrumbs.map((segment, index) => {
                    const targetPath = breadcrumbs.slice(0, index + 1).join("/");
                    return (
                      <span key={targetPath} className="inline-flex items-center gap-0.5">
                        <ChevronRightIcon aria-hidden className="size-2.5 shrink-0" />
                        <button
                          type="button"
                          onClick={() => setDirectoryPath(targetPath)}
                          className="max-w-24 cursor-pointer truncate rounded px-1 hover:bg-accent hover:text-foreground"
                        >
                          {segment}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="relative flex items-center">
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/75"
              />
              <input
                type="text"
                value={fileSearchQuery}
                onChange={(event) => setFileSearchQuery(event.currentTarget.value)}
                placeholder={gt`Search project files`}
                aria-label={gt`Search project files`}
                data-coordinator-context-search=""
                className="h-7.5 w-full rounded-md border border-border/60 bg-muted/35 pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground/75 focus:border-ring/60 focus:bg-background focus:outline-hidden"
              />
              {fileSearchQuery.length > 0 ? (
                <button
                  type="button"
                  aria-label={gt`Clear file search`}
                  onClick={() => setFileSearchQuery("")}
                  className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                >
                  <XIcon aria-hidden className="size-3" />
                </button>
              ) : null}
            </div>

            {isFilesLoading && activeEntries.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Spinner size="xs" />
                <span>
                  <T>Loading workspace files…</T>
                </span>
              </div>
            ) : activeEntries.length === 0 ? (
              <div className="rounded-lg border border-border/50 bg-muted/15 px-3 py-6 text-center text-2xs text-muted-foreground">
                {isSearching ? <T>No matching files.</T> : <T>This folder is empty.</T>}
              </div>
            ) : (
              <div className="divide-y divide-border/45 rounded-xl border border-border/65 bg-card/55">
                {!isSearching
                  ? classified.directories.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => setDirectoryPath(entry.path)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-accent/55"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <FolderIcon
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                          <span className="truncate font-medium text-foreground text-xs">
                            {baseFileName(entry.path)}
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
                          <T>Folder</T>
                          <ChevronRightIcon aria-hidden className="size-3" />
                        </span>
                      </button>
                    ))
                  : null}

                {[...classified.instructionFiles, ...classified.files].map((entry) => {
                  const isPinned = pinnedSet.has(entry.path);
                  return (
                    <div
                      key={entry.path}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/x-t3-context-file", entry.path);
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      className="group flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-accent/55"
                    >
                      <button
                        type="button"
                        onClick={() => openFileInPanel(entry.path)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                      >
                        <PierreEntryIcon pathValue={entry.path} kind="file" theme={resolvedTheme} />
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-foreground text-xs">
                            {baseFileName(entry.path)}
                          </span>
                          {isSearching && entry.path.includes("/") ? (
                            <span className="truncate text-2xs text-muted-foreground">
                              {entry.path}
                            </span>
                          ) : null}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={
                          isPinned
                            ? gt`Unpin ${{ file: entry.path }}`
                            : gt`Pin ${{ file: entry.path }}`
                        }
                        onClick={() => togglePinFile(entry.path)}
                        className={cn(
                          "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-accent hover:text-foreground",
                          isPinned
                            ? "opacity-100 text-foreground"
                            : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                        )}
                      >
                        {isPinned ? (
                          <PinOffIcon aria-hidden className="size-3" />
                        ) : (
                          <PinIcon aria-hidden className="size-3" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>

      {/* Workspace scope footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-3 py-1.5 text-2xs text-muted-foreground">
        <span className="truncate">
          {project ? (
            <>
              <span className="font-medium text-foreground/85">{project.title}</span>
              {" · "}
              {gt`${plural(
                { count: trackedCount },
                {
                  one: part`${{ count: trackedCount }} repo`,
                  other: part`${{ count: trackedCount }} repos`,
                },
              )}`}
            </>
          ) : (
            effectiveCwd
          )}
        </span>
        <button
          type="button"
          onClick={() =>
            void navigate({
              to: "/settings/projects",
              search: project
                ? { project: `${environmentId}:${project.id}`, machine: undefined }
                : { project: undefined, machine: undefined },
            })
          }
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <SettingsIcon aria-hidden className="size-3" />
          <T>Settings</T>
        </button>
      </div>
    </div>
  );
}
