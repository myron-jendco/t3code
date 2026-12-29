import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  CoordinatorAutoApprovalMode,
  CoordinatorAutoApprovalPolicy,
} from "@t3tools/contracts/settings";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { Share2Icon, ShieldCheckIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { StopSharingButton } from "./GuestShareControls";
import { openGuestShareDialog } from "./guestShareDialogState";

const SAFETY_MODES = [
  {
    mode: "off" as CoordinatorAutoApprovalMode,
    label: msg("Off (manual approvals)"),
    detail: msg("Every provider approval prompt waits for your confirmation."),
  },
  {
    mode: "safe_reads_and_tests" as CoordinatorAutoApprovalMode,
    label: msg("Safe reads & tests (Recommended)"),
    detail: msg(
      "Auto-approves read-only inspection, workspace reads, and local test/lint/build commands across Claude, Codex, and Gemini.",
    ),
  },
  {
    mode: "workspace_edits_and_tests" as CoordinatorAutoApprovalMode,
    label: msg("Workspace edits & tests"),
    detail: msg(
      "Also auto-approves file edits strictly inside the project or worktree root while escalating secrets, git push, network, and destructive commands.",
    ),
  },
] as const;

/**
 * Tier 3.5 panel: multi-user project collaboration (active guest links across threads) and the
 * provider-agnostic background Auto-Approval Safety Classifier.
 */
export function CoordinatorCollaborationAndSafetySection(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly projectThreadIds: ReadonlySet<string>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props.threadRef;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canShareCoordinator = useAtomValue(canShareWithGuestAtom(environmentId));
  const guestShareListSupported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.guestShareList === true,
  );
  const guestSharesQuery = useEnvironmentQuery(
    guestShareListSupported ? serverEnvironment.guestShares({ environmentId, input: {} }) : null,
  );
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const projectOverride =
    props.projectId !== null
      ? serverSettings?.projectSettingsOverrides[props.projectId]
      : undefined;
  const policy: CoordinatorAutoApprovalPolicy =
    projectOverride?.coordinatorAutoApprovalPolicy ?? {};
  const mode: CoordinatorAutoApprovalMode = policy.mode ?? "off";
  const allowReads = policy.allowReadOnlyCommands !== false;
  const allowTests = policy.allowTestAndLintCommands !== false;

  const [prefixDraft, setPrefixDraft] = useState(
    (policy.extraSafeCommandPrefixes ?? []).join(", "),
  );

  const projectShares = (guestSharesQuery.data?.shares ?? []).filter(
    (share) =>
      share.threadId === props.threadRef.threadId || props.projectThreadIds.has(share.threadId),
  );

  const savePolicy = async (next: CoordinatorAutoApprovalPolicy) => {
    if (props.projectId === null || !canWriteSettings) return;
    const result = await updateServerSettings({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [props.projectId]: {
              ...projectOverride,
              coordinatorAutoApprovalPolicy: next,
            },
          },
        },
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not save auto-approval safety policy`,
      });
    }
  };

  const handleSavePrefixes = () => {
    const parsed = prefixDraft
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .slice(0, 32);
    void savePolicy({
      ...policy,
      extraSafeCommandPrefixes: parsed,
    });
    toastManager.add({
      type: "success",
      title: gt`Saved custom safe command prefixes`,
    });
  };

  const editable = props.projectId !== null && canWriteSettings;

  return (
    <div className="flex flex-col gap-3">
      {/* Provider-Agnostic Auto-Approval Safety Classifier */}
      <section
        data-coordinator-safety-classifier=""
        className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-muted/15 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ShieldCheckIcon aria-hidden className="size-3.5 text-primary" />
            <h3 className="font-medium text-foreground text-xs">
              <T>Provider-agnostic auto-approval safety classifier</T>
            </h3>
          </div>
          <Badge variant={mode === "off" ? "outline" : "secondary"} size="sm">
            {mode === "off"
              ? gt`Off`
              : mode === "safe_reads_and_tests"
                ? gt`Reads & tests`
                : gt`Edits & tests`}
          </Badge>
        </div>

        <p className="text-2xs text-muted-foreground leading-snug">
          <T>
            Evaluates pending approvals from Claude, Codex, Gemini, and ACP workers in real time.
            Destructive commands, git push, network transfers, secrets (.env/.ssh), and edits
            outside the workspace always escalate to you.
          </T>
        </p>

        <div className="flex flex-col gap-1.5">
          {SAFETY_MODES.map((option) => {
            const active = mode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                disabled={!editable}
                onClick={() =>
                  void savePolicy({
                    ...policy,
                    mode: option.mode,
                  })
                }
                className={`flex flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60 ${
                  active
                    ? "border-primary/60 bg-primary/10"
                    : "border-border/60 bg-background/70 hover:bg-muted/50"
                }`}
              >
                <span className="font-medium text-foreground text-xs">{m(option.label)}</span>
                <span className="text-2xs text-muted-foreground leading-snug">
                  {m(option.detail)}
                </span>
              </button>
            );
          })}
        </div>

        {mode !== "off" ? (
          <div className="flex flex-col gap-2 rounded-md border border-border/50 bg-background/70 p-2.5">
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-foreground">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={allowReads}
                  onChange={(event) =>
                    void savePolicy({
                      ...policy,
                      allowReadOnlyCommands: event.currentTarget.checked,
                    })
                  }
                />
                <span>
                  <T>Read-only shell inspection (ls, rg, git diff)</T>
                </span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-foreground">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={allowTests}
                  onChange={(event) =>
                    void savePolicy({
                      ...policy,
                      allowTestAndLintCommands: event.currentTarget.checked,
                    })
                  }
                />
                <span>
                  <T>Local test, lint, & build runners</T>
                </span>
              </label>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                disabled={!editable}
                value={prefixDraft}
                onChange={(event) => setPrefixDraft(event.currentTarget.value)}
                placeholder={gt`Extra safe command prefixes (comma-separated, e.g. just test, make check)`}
                className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 font-mono text-2xs text-foreground focus:border-ring focus:outline-hidden disabled:opacity-60"
              />
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={!editable}
                onClick={handleSavePrefixes}
              >
                <T>Save</T>
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Multi-User Project Collaboration (Guest Shares) */}
      <section
        data-coordinator-collaboration=""
        className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-muted/15 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <UsersIcon aria-hidden className="size-3.5 text-primary" />
            <h3 className="font-medium text-foreground text-xs">
              <T>Project collaboration & guest links</T>
            </h3>
            <Badge variant="outline" size="sm">
              {projectShares.length}
            </Badge>
          </div>
          {canShareCoordinator ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => openGuestShareDialog(props.threadRef)}
            >
              <Share2Icon aria-hidden className="size-3" />
              <T>Share Coordinator</T>
            </Button>
          ) : null}
        </div>

        <p className="text-2xs text-muted-foreground leading-snug">
          <T>
            Invite collaborators into the Coordinator or specific workstream threads using T3 guest
            share links.
          </T>
        </p>

        {projectShares.length === 0 ? (
          <p className="rounded-md border border-dashed border-border/60 px-2.5 py-2 text-2xs text-muted-foreground">
            <T>No active guest share links in this project.</T>
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {projectShares.map((share) => (
              <div
                key={share.shareId}
                className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/70 px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId, threadId: share.threadId }}
                    className="block truncate font-medium text-foreground text-xs hover:underline"
                  >
                    {share.title}
                  </Link>
                  <span className="text-2xs text-muted-foreground">
                    {share.guestName === null
                      ? gt`Guest link active`
                      : gt`${{ guestName: share.guestName }} joined`}
                  </span>
                </div>
                <StopSharingButton
                  threadRef={scopeThreadRef(environmentId, share.threadId)}
                  shareId={share.shareId}
                  onStopped={guestSharesQuery.refresh}
                />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
