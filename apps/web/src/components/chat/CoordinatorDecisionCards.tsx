import { useAtomValue } from "@effect/atom-react";
import { extractModelSelectionEffort } from "@t3tools/client-runtime/state/coordinator-overview";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  type ChildThreadApproval,
  type ChildThreadUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  CornerDownRightIcon,
  KeyRoundIcon,
  SendHorizontalIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { cn, newMessageId } from "~/lib/utils";
import {
  useProjectWorkerInspection,
  useQuietThreadShell,
  type ProjectWorkerConversationalQuestion,
  type ProjectWorkerPendingAction,
} from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import {
  childThreadApprovalsAtom,
  childThreadUserInputsAtom,
  threadEnvironment,
} from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { Button } from "../ui/button";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { LinkRequestCard } from "./LinkRequestCard";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { SecretRequestCard } from "./SecretRequestCard";

const OPTION_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function CoordinatorQuestionDecisionCard(props: {
  readonly entry: ChildThreadUserInput;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onSkip: (requestKey: string) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const { userInput } = entry;
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respondToUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [submittingOption, setSubmittingOption] = useState<string | null>(null);
  const [submittedOption, setSubmittedOption] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestKey = `${entry.thread.environmentId}:${entry.thread.threadId}:${userInput.requestId}`;
  const title = formatSubagentDisplayTitle(entry.title);
  const modelName = formatModelSlugName(entry.modelSelection.model);
  const effort = extractModelSelectionEffort(entry.modelSelection);
  const primaryQuestion = userInput.questions[0] ?? null;
  const isSingleChoiceQuestion =
    userInput.questions.length === 1 &&
    primaryQuestion !== null &&
    primaryQuestion.multiSelect !== true &&
    (primaryQuestion.options?.length ?? 0) > 0;
  const canSubmitDirect =
    canRespond &&
    userInput.responseCapability !== "not_resumable" &&
    submittingOption === null &&
    submittedOption === null;

  const submitChoice = async (optionLabel: string) => {
    if (!primaryQuestion || !canSubmitDirect) return;
    setSubmittingOption(optionLabel);
    setError(null);
    const result = await respondToUserInput({
      environmentId: entry.thread.environmentId,
      input: {
        threadId: entry.thread.threadId,
        requestId: userInput.requestId,
        answers: { [primaryQuestion.id]: optionLabel },
        ...(userInput.responseMode === "message" ? { modelSelection: entry.modelSelection } : {}),
      },
    });
    if (result._tag === "Success") {
      setSubmittedOption(optionLabel);
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`Failed to send decision to worker thread.`,
      );
    }
    setSubmittingOption(null);
  };

  return (
    <section
      data-coordinator-decision-card="question"
      aria-label={gt`Decision requested by ${{ title }}`}
      className="rounded-xl border border-border/80 bg-card/95 p-3 shadow-xs"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => props.onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <CornerDownRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/75" />
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="truncate font-medium text-foreground/90">{title}</span>
          {modelName ? (
            <span className="hidden shrink-0 text-muted-foreground/80 sm:inline">
              {effort ? `· ${modelName} (${effort})` : `· ${modelName}`}
            </span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            onClick={() => props.onSkip(requestKey)}
          >
            <T>Skip</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => props.onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
          >
            <T>View thread</T>
            <ChevronRightIcon aria-hidden className="size-3" />
          </Button>
        </div>
      </div>

      {primaryQuestion ? (
        <p className="mb-2.5 font-medium text-foreground text-sm leading-snug">
          {primaryQuestion.question}
        </p>
      ) : null}

      {isSingleChoiceQuestion && primaryQuestion?.options ? (
        <div className="flex flex-col gap-1.5">
          {primaryQuestion.options.map((option, index) => {
            const letter = OPTION_LETTERS[index] ?? String(index + 1);
            const isSelected =
              submittedOption === option.label || submittingOption === option.label;
            return (
              <button
                key={option.label}
                type="button"
                disabled={!canSubmitDirect}
                onClick={() => void submitChoice(option.label)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default",
                  isSelected
                    ? "border-primary/50 bg-accent/80 text-foreground"
                    : "border-border/70 bg-background/70 text-foreground hover:bg-accent/55",
                )}
              >
                <span className="inline-flex size-5 shrink-0 items-center justify-center rounded border border-border/80 bg-muted/60 font-mono text-2xs font-medium text-muted-foreground">
                  {letter}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-foreground">{option.label}</span>
                  {option.description ? (
                    <span className="text-2xs text-muted-foreground">{option.description}</span>
                  ) : null}
                </span>
                {isSelected ? (
                  <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
          <span>
            {userInput.questions.length > 1 ? (
              <T>
                <Var>{userInput.questions.length}</Var> questions waiting in this worker thread
              </T>
            ) : (
              <T>Answer directly in the worker thread</T>
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => props.onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
          >
            <T>Answer in thread</T>
          </Button>
        </div>
      )}

      {userInput.responseCapability === "not_resumable" ? (
        <p className="mt-2 text-2xs text-warning">
          <T>Worker process ended. Open the thread to continue.</T>
        </p>
      ) : null}

      {error !== null ? (
        <p role="alert" className="mt-2 text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function CoordinatorApprovalDecisionCard(props: {
  readonly entry: ChildThreadApproval;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { entry } = props;
  const { approval } = entry;
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = formatSubagentDisplayTitle(entry.title);

  return (
    <section
      data-coordinator-decision-card="approval"
      aria-label={gt`Approval from ${{ title }}`}
      className="rounded-xl border border-border/80 bg-card/95 p-3 text-xs shadow-xs"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => props.onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <CornerDownRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/75" />
          <ShieldAlertIcon aria-hidden className="size-3 shrink-0 text-warning" />
          <span className="truncate font-medium text-foreground/90">{title}</span>
          <span className="shrink-0 text-warning-foreground">
            <T>· Needs approval</T>
          </span>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => props.onOpenThread(entry.thread.threadId, entry.thread.environmentId)}
        >
          <T>View thread</T>
          <ChevronRightIcon aria-hidden className="size-3" />
        </Button>
      </div>

      {approval.pushHooks ? (
        <>
          <p className="mb-1 font-medium text-foreground">
            {messages(PUSH_HOOKS_APPROVAL_QUESTION)}
          </p>
          <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
        </>
      ) : (
        <ApprovalText text={approval.detail || approval.requestKind} />
      )}
      {approval.appName ? <p className="mt-1.5 text-muted-foreground">{approval.appName}</p> : null}
      {approval.responseCapability !== "live" ? (
        <p className="mt-1.5 text-warning">
          <T>Provider process is gone. Open the worker thread to interrupt or restart.</T>
        </p>
      ) : null}
      {approval.reason ? <p className="mt-1.5 text-muted-foreground">{approval.reason}</p> : null}
      {approval.fullAccessOverride ? (
        <p className="mt-1.5 text-muted-foreground">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}

      <div className="mt-2.5 flex flex-wrap gap-2">
        <ComposerPendingApprovalActions
          environmentId={entry.thread.environmentId}
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || responding) return;
            setResponding(true);
            setError(null);
            const result = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(
                failure instanceof Error
                  ? failure.message
                  : gt`Failed to submit approval decision.`,
              );
            }
            setResponding(false);
            return result;
          }}
        />
      </div>

      {error !== null ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function CoordinatorWorkerPendingActionCard(props: {
  readonly entry: ProjectWorkerPendingAction;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const title = formatSubagentDisplayTitle(entry.threadTitle);

  return (
    <section
      data-coordinator-decision-card={entry.item.type}
      aria-label={gt`Action requested by ${{ title }}`}
      className="rounded-xl border border-border/80 bg-card/95 p-3 shadow-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => props.onOpenThread(entry.threadId, entry.environmentId)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <CornerDownRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/75" />
          <KeyRoundIcon aria-hidden className="size-3 shrink-0 text-warning" />
          <span className="truncate font-medium text-foreground/90">{title}</span>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => props.onOpenThread(entry.threadId, entry.environmentId)}
        >
          <T>View thread</T>
          <ChevronRightIcon aria-hidden className="size-3" />
        </Button>
      </div>

      {entry.item.type === "secret_request" ? (
        <SecretRequestCard
          environmentId={entry.environmentId}
          item={entry.item}
          visibility="local"
        />
      ) : entry.item.type === "link_request" ? (
        <LinkRequestCard environmentId={entry.environmentId} item={entry.item} visibility="local" />
      ) : entry.item.type === "handoff_request" ? (
        <HandoffRequestCard
          environmentId={entry.environmentId}
          item={entry.item}
          visibility="local"
        />
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">{entry.item.message}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => props.onOpenThread(entry.threadId, entry.environmentId)}
          >
            <T>View thread</T>
          </Button>
        </div>
      )}
    </section>
  );
}

function CoordinatorConversationalQuestionCard(props: {
  readonly entry: ProjectWorkerConversationalQuestion;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onSkip: (key: string) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const canRespond = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = formatSubagentDisplayTitle(entry.threadTitle);
  const modelName = formatModelSlugName(entry.modelSelection.model);
  const effort = extractModelSelectionEffort(entry.modelSelection);

  const sendReply = async () => {
    const trimmed = replyText.trim();
    if (!canRespond || sending || trimmed.length === 0) return;
    setSending(true);
    setError(null);
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId: entry.environmentId,
      input: {
        threadId: entry.threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        modelSelection: entry.modelSelection,
        runtimeMode: entry.runtimeMode,
        interactionMode: "default",
        createdAt,
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      setReplyText("");
      setSent(true);
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`Failed to send decision to worker thread.`,
      );
    }
  };

  if (sent) return null;

  return (
    <section
      data-coordinator-decision-card="conversational-question"
      aria-label={gt`Decision requested by ${{ title }}`}
      className="rounded-xl border border-border/80 bg-card/95 p-3 shadow-xs"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => props.onOpenThread(entry.threadId, entry.environmentId)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <CornerDownRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/75" />
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="truncate font-medium text-foreground/90">{title}</span>
          {modelName ? (
            <span className="hidden shrink-0 text-muted-foreground/80 sm:inline">
              {effort ? `· ${modelName} (${effort})` : `· ${modelName}`}
            </span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            onClick={() => props.onSkip(entry.key)}
          >
            <T>Skip</T>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => props.onOpenThread(entry.threadId, entry.environmentId)}
          >
            <T>View thread</T>
            <ChevronRightIcon aria-hidden className="size-3" />
          </Button>
        </div>
      </div>

      <p className="mb-2.5 whitespace-pre-wrap text-foreground text-xs leading-relaxed">
        {entry.excerpt}
      </p>

      {canRespond ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void sendReply();
          }}
        >
          <input
            type="text"
            value={replyText}
            onChange={(event) => setReplyText(event.currentTarget.value)}
            placeholder={gt`Reply directly to this thread…`}
            aria-label={gt`Reply directly to this thread…`}
            disabled={sending}
            className="h-7.5 min-w-0 flex-1 rounded-md border border-border/70 bg-background/80 px-2.5 text-xs text-foreground placeholder:text-muted-foreground/75 focus:border-ring/60 focus:outline-hidden"
          />
          <Button
            type="submit"
            size="xs"
            variant="secondary"
            disabled={sending || replyText.trim().length === 0}
          >
            <SendHorizontalIcon aria-hidden className="size-3" />
            <T>Reply</T>
          </Button>
        </form>
      ) : null}

      {error !== null ? (
        <p role="alert" className="mt-2 text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Surfaces pending worker decisions (structured questions, approvals, secret/link/handoff/MCP
 * prompts, and conversational worker questions with inline quick-reply) directly inside the
 * Coordinator conversation.
 */
export function CoordinatorDecisionCards(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const approvals = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const userInputs = useAtomValue(childThreadUserInputsAtom(props.threadRef));
  const currentShell = useQuietThreadShell(props.threadRef);
  const workerInspection = useProjectWorkerInspection(
    props.threadRef?.environmentId ?? null,
    currentShell?.projectId ?? null,
    props.threadRef?.threadId ?? null,
  );
  const [skippedKeys, setSkippedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const skipKey = (key: string) => {
    setSkippedKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const visibleUserInputs = userInputs.filter(
    (entry) =>
      !skippedKeys.has(
        `${entry.thread.environmentId}:${entry.thread.threadId}:${entry.userInput.requestId}`,
      ),
  );
  const structuredThreadIds = new Set<ThreadId>([
    ...approvals.map((entry) => entry.thread.threadId),
    ...userInputs.map((entry) => entry.thread.threadId),
  ]);
  const visibleConversationalQuestions = workerInspection.conversationalQuestions.filter(
    (entry) => !skippedKeys.has(entry.key) && !structuredThreadIds.has(entry.threadId),
  );

  if (
    approvals.length === 0 &&
    visibleUserInputs.length === 0 &&
    workerInspection.pendingActions.length === 0 &&
    visibleConversationalQuestions.length === 0
  ) {
    return null;
  }

  return (
    <div
      data-coordinator-decision-rail=""
      className="mb-2 flex max-h-96 flex-col gap-2 overflow-auto"
    >
      {visibleUserInputs.map((entry) => (
        <CoordinatorQuestionDecisionCard
          key={`${entry.thread.environmentId}:${entry.thread.threadId}:${entry.userInput.requestId}`}
          entry={entry}
          onOpenThread={props.onOpenThread}
          onSkip={skipKey}
        />
      ))}
      {approvals.map((entry) => (
        <CoordinatorApprovalDecisionCard
          key={`${entry.thread.environmentId}:${entry.thread.threadId}:${entry.approval.requestId}`}
          entry={entry}
          onOpenThread={props.onOpenThread}
        />
      ))}
      {workerInspection.pendingActions.map((entry) => (
        <CoordinatorWorkerPendingActionCard
          key={entry.key}
          entry={entry}
          onOpenThread={props.onOpenThread}
        />
      ))}
      {visibleConversationalQuestions.map((entry) => (
        <CoordinatorConversationalQuestionCard
          key={entry.key}
          entry={entry}
          onOpenThread={props.onOpenThread}
          onSkip={skipKey}
        />
      ))}
    </div>
  );
}
