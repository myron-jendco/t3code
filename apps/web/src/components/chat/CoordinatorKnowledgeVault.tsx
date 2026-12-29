import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { DatabaseIcon, ExternalLinkIcon, FolderUpIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

const VAULT_QUOTA_BYTES = 25 * 1024 * 1024;
const MAX_SINGLE_UPLOAD_BYTES = 5 * 1024 * 1024;

function sanitizeUploadName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "document.txt";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "document.txt";
}

function isLikelyTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (file.type === "application/json" || file.type === "application/xml") return true;
  return /\.(?:md|markdown|txt|json|ya?ml|toml|csv|tsv|html?|xml|ts|tsx|js|jsx|py|sql|sh|log|rst|adoc)$/i.test(
    file.name,
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Project Knowledge Vault (.t3/knowledge/) with drag-and-drop uploads, storage meter, and hybrid
 * search dispatch via t3_project_knowledge_search.
 */
export function CoordinatorKnowledgeVault(props: {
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
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadedBytesSession, setUploadedBytesSession] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);

  const entriesQuery = useProjectEntriesQuery(environmentId, cwd ?? "", ".t3/knowledge");
  const files = (entriesQuery.data?.entries ?? []).filter((entry) => entry.kind === "file");

  const openFile = (relativePath: string) => {
    if (!cwd) return;
    useRightPanelStore.getState().openFile(props.threadRef, projectPanelPath(relativePath));
  };

  const handleFiles = async (fileList: FileList | null) => {
    if (!cwd || !canWriteFiles || !fileList || fileList.length === 0 || uploading) return;
    setUploading(true);
    let uploadedCount = 0;
    let addedBytes = 0;
    for (const file of Array.from(fileList)) {
      if (file.size > MAX_SINGLE_UPLOAD_BYTES) {
        toastManager.add({
          type: "error",
          title: gt`File too large`,
          description: gt`${{ name: file.name }} exceeds the 5 MB per-file upload limit.`,
        });
        continue;
      }
      const safeName = sanitizeUploadName(file.name);
      const relativePath = `.t3/knowledge/${safeName}`;
      const textMode = isLikelyTextFile(file);
      let contents: string | null = null;
      try {
        contents = textMode ? await file.text() : arrayBufferToBase64(await file.arrayBuffer());
      } catch {
        contents = null;
      }
      if (contents === null) continue;
      const result = await writeFile({
        environmentId,
        input: {
          cwd,
          relativePath,
          contents,
          ...(textMode ? {} : { encoding: "base64" as const }),
        },
      });
      if (result._tag === "Success") {
        uploadedCount += 1;
        addedBytes += file.size;
      }
    }
    if (uploadedCount > 0) {
      setUploadedBytesSession((prev) => prev + addedBytes);
      entriesQuery.refresh();
      toastManager.add({
        type: "success",
        title: gt`Uploaded to Knowledge Vault`,
        description: gt`Saved ${{ count: uploadedCount }} document(s) into .t3/knowledge/.`,
      });
    }
    setUploading(false);
  };

  const handleSearchVault = async () => {
    const query = searchQuery.trim();
    if (!query || !props.onSendCoordinatorPrompt || searching) return;
    setSearching(true);
    let ok = false;
    try {
      await props.onSendCoordinatorPrompt(
        `Search the project Knowledge Vault using \`t3_project_knowledge_search\` for: "${query}". Summarize the most relevant excerpts with file paths and line numbers.`,
      );
      ok = true;
    } catch {
      // Handled by composer/session mutation pipeline.
    }
    if (ok) {
      setSearchQuery("");
    }
    setSearching(false);
  };

  if (!cwd) return null;

  const estimatedUsedBytes = Math.max(uploadedBytesSession, files.length * 4096);
  const meterRatio = Math.min(100, Math.round((estimatedUsedBytes / VAULT_QUOTA_BYTES) * 100));

  return (
    <section
      data-coordinator-knowledge-vault=""
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/15 p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <DatabaseIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
          <h3 className="truncate font-medium text-foreground text-xs">
            <T>Knowledge Vault</T>
          </h3>
          <Badge variant="outline" size="sm">
            {files.length}
          </Badge>
        </div>
        <span className="shrink-0 font-mono text-2xs text-muted-foreground">
          {`${formatBytes(estimatedUsedBytes)} / 25 MB`}
        </span>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${Math.max(files.length > 0 ? 4 : 0, meterRatio)}%` }}
        />
      </div>

      {canWriteFiles ? (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void handleFiles(event.dataTransfer.files);
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-1 rounded-md border border-dashed px-3 py-2.5 text-center transition-colors",
            dragging
              ? "border-primary bg-primary/10"
              : "border-border/70 bg-background/60 hover:border-border",
          )}
        >
          <FolderUpIcon aria-hidden className="size-4 text-muted-foreground" />
          <p className="text-2xs text-muted-foreground">
            <T>Drop specs, PRDs, CSVs, JSON, or PDFs into .t3/knowledge/</T>
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              void handleFiles(event.currentTarget.files);
              event.currentTarget.value = "";
            }}
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? <T>Uploading...</T> : <T>Choose files</T>}
          </Button>
        </div>
      ) : null}

      {props.onSendCoordinatorPrompt ? (
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSearchVault();
                }
              }}
              placeholder={gt`Hybrid search Knowledge Vault...`}
              className="h-7 w-full rounded-md border border-border/60 bg-background pr-2 pl-6.5 text-xs text-foreground focus:border-ring focus:outline-hidden"
            />
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={searching || searchQuery.trim().length === 0}
            onClick={() => void handleSearchVault()}
          >
            <T>Search</T>
          </Button>
        </div>
      ) : null}

      {files.length === 0 ? (
        <p className="text-2xs text-muted-foreground">
          <T>
            Uploaded docs stay non-git in <Var>.t3/knowledge/</Var> and are searchable by all
            workers via t3_project_knowledge_search.
          </T>
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {files.slice(0, 12).map((entry) => {
            const name = entry.path.split(/[\\/]/).at(-1) ?? entry.path;
            return (
              <button
                key={entry.path}
                type="button"
                onClick={() => openFile(entry.path)}
                className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/70 px-2 py-1 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="truncate font-mono text-2xs text-foreground">{name}</span>
                <ExternalLinkIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
          {files.length > 12 ? (
            <span className="text-2xs text-muted-foreground">
              <T>
                +<Var>{files.length - 12}</Var> more vault documents
              </T>
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}
