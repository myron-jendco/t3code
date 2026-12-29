import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, T, useGT, Var } from "gt-react";
import { CheckCircle2Icon, DownloadIcon, FolderClockIcon, TerminalIcon } from "lucide-react";
import { useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { agentSessionImport, agentSessionScan } from "~/state/agentSessions";
import { useAtomCommand } from "~/state/use-atom-command";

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
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

function normalizeRoot(value: string): string {
  return value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * External CLI Session Importer ("Continue in Project") for Coordinator mode, wired to T3's
 * AgentSessionScanner & AgentSessionImporter RPCs (`agentSessions.scan` / `agentSessions.import`).
 */
export function CoordinatorSessionImportDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject | null;
}) {
  const gt = useGT();
  const scanResult = useAtomValue(
    agentSessionScan({ environmentId: props.environmentId, input: {} }),
  );
  const importSessions = useAtomCommand(agentSessionImport, { reportFailure: false });
  const [importingPath, setImportingPath] = useState<string | null>(null);
  const [importedPaths, setImportedPaths] = useState<ReadonlySet<string>>(() => new Set());

  const scanData = AsyncResult.isSuccess(scanResult) ? scanResult.value : null;
  const isLoading = !AsyncResult.isSuccess(scanResult) && !AsyncResult.isFailure(scanResult);
  const projectRootKey = props.project ? normalizeRoot(props.project.workspaceRoot) : null;

  const matchingCandidates = (scanData?.candidates ?? []).filter(
    (candidate) =>
      projectRootKey !== null &&
      (candidate.projectId === props.project?.id ||
        normalizeRoot(candidate.path) === projectRootKey),
  );
  const otherCandidates = (scanData?.candidates ?? []).filter(
    (candidate) => !matchingCandidates.includes(candidate),
  );

  const handleImportCurrentProject = async (candidatePath: string) => {
    if (!props.project || importingPath !== null) return;
    setImportingPath(candidatePath);
    const result = await importSessions({
      environmentId: props.environmentId,
      input: {
        projectId: props.project.id,
        expectedWorkspaceRoot: props.project.workspaceRoot,
      },
    });
    setImportingPath(null);
    if (result._tag === "Success") {
      setImportedPaths((prev) => new Set([...prev, candidatePath]));
      toastManager.add({
        type: "success",
        title: gt`Imported CLI sessions`,
        description: gt`Imported ${{ imported: result.value.importedCount }} thread(s) (${{ skipped: result.value.skippedCount }} already present).`,
      });
    } else {
      toastManager.add({
        type: "error",
        title: gt`Could not import CLI sessions`,
      });
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Import CLI sessions into project</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Bring local Claude Code, Codex, or Pi CLI sessions from this workspace into your
              Coordinator project so they appear in Project Threads.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel className="max-h-[60vh]">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <Spinner size="sm" />
              <p className="text-muted-foreground text-xs">
                <T>Scanning local CLI sessions…</T>
              </p>
            </div>
          ) : matchingCandidates.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <FolderClockIcon aria-hidden className="size-6 text-muted-foreground/50" />
              <p className="font-medium text-foreground text-xs">
                <T>No external CLI sessions found for this folder</T>
              </p>
              {props.project ? (
                <p className="max-w-xs truncate font-mono text-2xs text-muted-foreground">
                  {props.project.workspaceRoot}
                </p>
              ) : null}
              {otherCandidates.length > 0 ? (
                <p className="text-2xs text-muted-foreground">
                  <T>
                    Found <Var>{otherCandidates.length}</Var> other workspace(s) with CLI history on
                    this machine.
                  </T>
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {matchingCandidates.map((candidate) => {
                const isDone = importedPaths.has(candidate.path);
                const isBusy = importingPath === candidate.path;
                return (
                  <div
                    key={candidate.path}
                    data-coordinator-cli-import-row={candidate.path}
                    className="flex items-start justify-between gap-3 rounded-lg border border-border/65 bg-card/70 p-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <TerminalIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate font-medium text-foreground text-xs">
                          {candidate.title}
                        </span>
                      </div>
                      <span className="truncate font-mono text-2xs text-muted-foreground">
                        {candidate.path}
                      </span>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                        {candidate.sources.map((source) => (
                          <Badge key={source} variant="secondary" size="sm">
                            {source === "claudeAgent"
                              ? "Claude"
                              : source === "codex"
                                ? "Codex"
                                : "Pi"}
                          </Badge>
                        ))}
                        <span>
                          {gt`${plural(
                            { count: candidate.threadCount },
                            {
                              one: part`${{ count: candidate.threadCount }} session`,
                              other: part`${{ count: candidate.threadCount }} sessions`,
                            },
                          )}`}
                        </span>
                        {candidate.lastActiveAt ? (
                          <span>
                            · <RelativeTime timestamp={candidate.lastActiveAt} />
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant={isDone ? "ghost" : "default"}
                      disabled={isBusy}
                      onClick={() => void handleImportCurrentProject(candidate.path)}
                    >
                      {isBusy ? (
                        <Spinner size="xs" />
                      ) : isDone ? (
                        <CheckCircle2Icon aria-hidden className="size-3.5 text-success" />
                      ) : (
                        <DownloadIcon aria-hidden className="size-3.5" />
                      )}
                      {isDone ? <T>Imported</T> : <T>Import</T>}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
