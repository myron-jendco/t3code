import type {
  CoordinatorInboxDigest,
  CoordinatorOverviewRow,
} from "@t3tools/client-runtime/state/coordinator-overview";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT, Var } from "gt-react";
import { CheckCircle2Icon, CircleDotIcon } from "lucide-react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { cn } from "~/lib/utils";

function workerDisplayTitle(entry: CoordinatorOverviewRow, fallback: string): string {
  const { childShell, subagent } = entry.row;
  const raw =
    childShell?.title?.trim() ||
    subagent?.title?.trim() ||
    (subagent && subagent.prompt.trim().length > 0 ? promptTitle(subagent.prompt) : null) ||
    fallback;
  return formatSubagentDisplayTitle(raw);
}

function workerModelTag(entry: CoordinatorOverviewRow): string | null {
  const slug =
    entry.row.subagent?.modelSelection?.model ??
    entry.row.subagent?.model ??
    entry.row.childShell?.modelSelection?.model ??
    null;
  if (!slug) return null;
  const name = formatModelSlugName(slug);
  return entry.effortLabel ? `${name} · ${entry.effortLabel}` : name;
}

function DigestThreadItem(props: {
  readonly entry: CoordinatorOverviewRow;
  readonly environmentId: EnvironmentId;
  readonly struck?: boolean;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { entry } = props;
  const childThreadId = entry.row.childThreadId;
  const title = workerDisplayTitle(entry, gt`Worker thread`);
  const modelTag = workerModelTag(entry);
  const pr = entry.primaryPullRequest;
  const attentionText =
    entry.attentionKind === "approval"
      ? gt`needs approval`
      : entry.attentionKind === "user_input"
        ? gt`needs answer`
        : null;

  const titleNode = childThreadId ? (
    <button
      type="button"
      onClick={() => props.onOpenThread(childThreadId, props.environmentId)}
      className={cn(
        "cursor-pointer text-left font-medium underline decoration-border/80 underline-offset-2 transition-colors hover:text-primary hover:decoration-primary/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.struck ? "text-muted-foreground line-through" : "text-foreground",
      )}
    >
      {title}
    </button>
  ) : (
    <span
      className={cn(
        "font-medium",
        props.struck ? "text-muted-foreground line-through" : "text-foreground",
      )}
    >
      {title}
    </span>
  );

  return (
    <li className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs leading-relaxed text-muted-foreground">
      {props.struck ? (
        <CheckCircle2Icon
          aria-hidden
          className="size-3 shrink-0 translate-y-0.5 text-muted-foreground/75"
        />
      ) : (
        <CircleDotIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 translate-y-0.5",
            entry.bucket === "waiting_on_you"
              ? "text-warning"
              : entry.bucket === "working"
                ? "text-info"
                : "text-success",
          )}
        />
      )}
      {titleNode}
      {pr ? (
        <span className="inline-flex items-center gap-0.5 font-mono text-2xs text-foreground/80">
          <PullRequestGlyph.pullRequest className="size-2.5 shrink-0 text-muted-foreground" />
          {entry.mergedPullRequestCount > 1 && pr.snapshot?.state !== "open" ? (
            <T>
              <Var>{entry.mergedPullRequestCount}</Var> merged
            </T>
          ) : (
            `#${pr.number}`
          )}
        </span>
      ) : null}
      {attentionText ? (
        <span className="text-2xs font-medium text-warning-foreground">{attentionText}</span>
      ) : null}
      {modelTag ? <span className="text-2xs text-muted-foreground/75">{modelTag}</span> : null}
    </li>
  );
}

/**
 * Expandable Claude Projects-style inbox digest ("Needs you / Still working / Done")
 * rendered directly under the Coordinator strip with clickable worker links.
 */
export function CoordinatorInboxDigestContent(props: {
  readonly digest: CoordinatorInboxDigest;
  readonly environmentId: EnvironmentId;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
}) {
  const { digest } = props;
  if (digest.totalCount === 0) return null;

  return (
    <div
      data-coordinator-inbox-digest=""
      className="border-t border-border/50 bg-muted/10 px-4 py-2.5"
    >
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2.5">
        {digest.needsYou.length > 0 ? (
          <div className="flex flex-col gap-1">
            <h4 className="font-semibold text-2xs text-warning-foreground">
              <T>Needs you</T>
            </h4>
            <ul className="flex flex-col gap-1">
              {digest.needsYou.map((entry) => (
                <DigestThreadItem
                  key={entry.row.key}
                  entry={entry}
                  environmentId={props.environmentId}
                  onOpenThread={props.onOpenThread}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {digest.stillWorking.length > 0 ? (
          <div className="flex flex-col gap-1">
            <h4 className="font-semibold text-2xs text-info">
              <T>Still working</T>
            </h4>
            <ul className="flex flex-col gap-1">
              {digest.stillWorking.map((entry) => (
                <DigestThreadItem
                  key={entry.row.key}
                  entry={entry}
                  environmentId={props.environmentId}
                  onOpenThread={props.onOpenThread}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {digest.done.length > 0 ? (
          <div className="flex flex-col gap-1">
            <h4 className="font-semibold text-2xs text-muted-foreground">
              <T>Done</T>
            </h4>
            <ul className="flex flex-col gap-1">
              {digest.done.map((entry) => (
                <DigestThreadItem
                  key={entry.row.key}
                  entry={entry}
                  environmentId={props.environmentId}
                  struck={entry.bucket === "resolved"}
                  onOpenThread={props.onOpenThread}
                />
              ))}
            </ul>
          </div>
        ) : null}

        {digest.allClear ? (
          <p className="text-2xs text-muted-foreground">
            <T>Nothing needs you.</T>
          </p>
        ) : null}
      </div>
    </div>
  );
}
