import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import type { CoordinatorOverviewRow } from "@t3tools/client-runtime/state/coordinator-overview";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { CoordinatorCustomView, CoordinatorCustomViewKind } from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon, LayoutGridIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useRightPanelStore } from "~/rightPanelStore";

import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { CoordinatorCrossProjectSection } from "./CoordinatorCrossProjectSection";
import { CoordinatorMemorySection } from "./CoordinatorMemorySection";

const VIEW_KINDS = [
  {
    kind: "memory_browser" as CoordinatorCustomViewKind,
    label: msg("Project Memory"),
    detail: msg("Dedicated tab for .t3/memory/MEMORY.md and typed topic memories."),
  },
  {
    kind: "cross_project_inbox" as CoordinatorCustomViewKind,
    label: msg("Cross-Project Inbox"),
    detail: msg("Consent-gated messages and contract handoffs from sibling projects."),
  },
  {
    kind: "markdown_doc" as CoordinatorCustomViewKind,
    label: msg("Pinned Workspace Document"),
    detail: msg("Pin a live project markdown or spec file (e.g. ROADMAP.md, ARCHITECTURE.md)."),
  },
  {
    kind: "html_artifact" as CoordinatorCustomViewKind,
    label: msg("HTML Dashboard File"),
    detail: msg("Render an interactive project HTML dashboard file sandboxed in an iframe."),
  },
  {
    kind: "filtered_threads" as CoordinatorCustomViewKind,
    label: msg("Filtered Threads View"),
    detail: msg("Save a focused thread slice filtered by keyword (e.g. auth, billing, perf)."),
  },
] as const;

/**
 * Renders a user-pinned Coordinator custom view tab created via `+ Add view`.
 */
export function CoordinatorCustomViewPanel(props: {
  readonly view: CoordinatorCustomView;
  readonly threadRef: ScopedThreadRef;
  readonly project: EnvironmentProject | null;
  readonly cwd: string | null;
  readonly rows: ReadonlyArray<CoordinatorOverviewRow>;
  readonly onOpenThread?: ((childThreadId: ScopedThreadRef["threadId"]) => void) | undefined;
  readonly onSendCoordinatorPrompt?: ((prompt: string) => Promise<void> | void) | undefined;
  readonly onRemoveView?: (() => void) | undefined;
}) {
  const gt = useGT();
  const cwd = props.cwd ?? props.project?.workspaceRoot ?? null;
  const docPath =
    (props.view.kind === "markdown_doc" || props.view.kind === "html_artifact") &&
    props.view.sourcePath?.trim()
      ? props.view.sourcePath.trim()
      : null;
  const fileQuery = useProjectFileQuery(props.threadRef.environmentId, cwd ?? "", docPath);

  const openDoc = (relativePath: string) => {
    if (!cwd) return;
    useRightPanelStore.getState().openFile(props.threadRef, projectPanelPath(relativePath));
  };

  const queryTerm = (props.view.filterQuery ?? "").trim().toLowerCase();
  const matchedRows =
    props.view.kind === "filtered_threads"
      ? props.rows.filter((entry) => {
          if (!queryTerm) return true;
          const rowTitle = entry.row.childShell?.title ?? entry.row.subagent?.title ?? "";
          const rowPrompt = entry.row.subagent?.prompt ?? "";
          const rowPreview = entry.row.subagent?.result ?? "";
          const haystack = `${rowTitle} ${rowPrompt} ${rowPreview}`.toLowerCase();
          return haystack.includes(queryTerm);
        })
      : [];

  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <LayoutGridIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-medium text-foreground text-xs">{props.view.title}</span>
          </div>
          {props.onRemoveView ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={props.onRemoveView}
              title={gt`Remove custom view`}
            >
              <Trash2Icon aria-hidden className="size-3 text-muted-foreground" />
            </Button>
          ) : null}
        </div>

        {props.view.kind === "memory_browser" ? (
          <CoordinatorMemorySection
            threadRef={props.threadRef}
            project={props.project}
            cwd={cwd}
            onSendCoordinatorPrompt={props.onSendCoordinatorPrompt}
          />
        ) : props.view.kind === "cross_project_inbox" ? (
          <CoordinatorCrossProjectSection
            environmentId={props.threadRef.environmentId}
            projectId={props.project?.id ?? null}
            cwd={cwd}
            onSendCoordinatorPrompt={props.onSendCoordinatorPrompt}
          />
        ) : props.view.kind === "filtered_threads" ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>
                <T>Filter</T>
              </span>
              <Badge variant="outline" size="sm">
                {props.view.filterQuery || gt`All`}
              </Badge>
            </div>
            {matchedRows.length === 0 ? (
              <p className="rounded-md border border-dashed border-border/60 px-2.5 py-3 text-center text-2xs text-muted-foreground">
                <T>No project threads match this saved filter yet.</T>
              </p>
            ) : (
              matchedRows.map((entry) => (
                <button
                  key={entry.row.key}
                  type="button"
                  disabled={entry.row.childThreadId === null}
                  onClick={() => {
                    if (entry.row.childThreadId !== null) {
                      props.onOpenThread?.(entry.row.childThreadId);
                    }
                  }}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/15 px-2.5 py-2 text-left transition-colors hover:bg-muted/50 disabled:opacity-60"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground text-xs">
                      {entry.row.childShell?.title ||
                        entry.row.subagent?.title ||
                        gt`Worker thread`}
                    </div>
                    {entry.row.subagent?.result ? (
                      <div className="truncate text-2xs text-muted-foreground">
                        {entry.row.subagent.result}
                      </div>
                    ) : null}
                  </div>
                  <Badge variant="outline" size="sm" className="shrink-0">
                    <span className="capitalize">{entry.bucket.replaceAll("_", " ")}</span>
                  </Badge>
                </button>
              ))
            )}
          </div>
        ) : props.view.kind === "html_artifact" ? (
          <div className="flex flex-col gap-2">
            {docPath ? (
              <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span className="truncate font-mono">{docPath}</span>
                <Button type="button" size="xs" variant="ghost" onClick={() => openDoc(docPath)}>
                  <ExternalLinkIcon aria-hidden className="size-3" />
                  <T>Open source</T>
                </Button>
              </div>
            ) : null}
            {fileQuery.isFile && fileQuery.data?.contents ? (
              <iframe
                title={props.view.title}
                sandbox="allow-scripts"
                srcDoc={fileQuery.data.contents}
                className="h-96 w-full rounded-lg border border-border/60 bg-background"
              />
            ) : (
              <p className="rounded-md border border-dashed border-border/60 px-2.5 py-3 text-2xs text-muted-foreground">
                <T>
                  HTML dashboard file not found yet. Ask the Coordinator to generate it or update
                  this view path.
                </T>
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {docPath ? (
              <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span className="truncate font-mono">{docPath}</span>
                <Button type="button" size="xs" variant="ghost" onClick={() => openDoc(docPath)}>
                  <ExternalLinkIcon aria-hidden className="size-3" />
                  <T>Open file</T>
                </Button>
              </div>
            ) : null}
            {fileQuery.isFile && fileQuery.data?.contents ? (
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-border/60 bg-muted/15 p-3 font-mono text-2xs text-foreground">
                {fileQuery.data.contents.slice(0, 12000)}
              </pre>
            ) : (
              <p className="rounded-md border border-dashed border-border/60 px-2.5 py-3 text-2xs text-muted-foreground">
                <T>Document not found at the configured path.</T>
              </p>
            )}
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

/**
 * Dialog opened by `+ Add view` in the Coordinator tab strip to pin a new project view.
 */
export function CoordinatorAddViewDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAddView: (view: CoordinatorCustomView) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [kind, setKind] = useState<CoordinatorCustomViewKind>("memory_browser");
  const [title, setTitle] = useState(() => gt`Memory`);
  const [sourcePath, setSourcePath] = useState("");
  const [filterQuery, setFilterQuery] = useState("");

  const selectKind = (nextKind: CoordinatorCustomViewKind) => {
    setKind(nextKind);
    if (nextKind === "memory_browser") setTitle(gt`Memory`);
    else if (nextKind === "cross_project_inbox") setTitle(gt`Inbox`);
    else if (nextKind === "markdown_doc") {
      setTitle(gt`Roadmap`);
      if (!sourcePath) setSourcePath("README.md");
    } else if (nextKind === "html_artifact") {
      setTitle(gt`Dashboard`);
      if (!sourcePath) setSourcePath(".t3/knowledge/dashboard.html");
    } else {
      setTitle(gt`Filtered`);
    }
  };

  const handleSubmit = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const id = `view-${Date.now().toString(36)}`;
    props.onAddView({
      id,
      title: cleanTitle.slice(0, 80),
      kind,
      ...(kind === "markdown_doc" || kind === "html_artifact"
        ? { sourcePath: sourcePath.trim() }
        : {}),
      ...(kind === "filtered_threads" ? { filterQuery: filterQuery.trim() } : {}),
    });
    props.onOpenChange(false);
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add custom project view</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Pin a persistent Memory browser, Cross-Project Inbox, filtered thread slice, or HTML
              dashboard tab to this project.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              {VIEW_KINDS.map((option) => (
                <button
                  key={option.kind}
                  type="button"
                  onClick={() => selectKind(option.kind)}
                  className={`flex flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
                    kind === option.kind
                      ? "border-primary/60 bg-primary/10"
                      : "border-border/60 bg-muted/15 hover:bg-muted/40"
                  }`}
                >
                  <span className="font-medium text-foreground text-xs">{m(option.label)}</span>
                  <span className="text-2xs text-muted-foreground">{m(option.detail)}</span>
                </button>
              ))}
            </div>

            <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
              <span>
                <T>Tab title</T>
              </span>
              <input
                type="text"
                value={title}
                onChange={(event) => setTitle(event.currentTarget.value)}
                placeholder={gt`View name`}
                className="h-8 rounded-md border border-border/60 bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-hidden"
              />
            </label>

            {kind === "markdown_doc" || kind === "html_artifact" ? (
              <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
                <span>
                  <T>Project-relative file path</T>
                </span>
                <input
                  type="text"
                  value={sourcePath}
                  onChange={(event) => setSourcePath(event.currentTarget.value)}
                  placeholder={
                    kind === "html_artifact" ? gt`.t3/knowledge/dashboard.html` : gt`ROADMAP.md`
                  }
                  className="h-8 rounded-md border border-border/60 bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-hidden"
                />
              </label>
            ) : null}

            {kind === "filtered_threads" ? (
              <label className="flex flex-col gap-1 text-2xs text-muted-foreground">
                <span>
                  <T>Keyword filter</T>
                </span>
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(event) => setFilterQuery(event.currentTarget.value)}
                  placeholder={gt`e.g. auth, billing, perf`}
                  className="h-8 rounded-md border border-border/60 bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-hidden"
                />
              </label>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => props.onOpenChange(false)}
              >
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={title.trim().length === 0}
                onClick={handleSubmit}
              >
                <PlusIcon aria-hidden className="size-3" />
                <T>Add view</T>
              </Button>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
