import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { T, useGT } from "gt-react";
import { LayersIcon, MessageSquareIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl, ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";

/**
 * Hero mode switch shown on new-thread drafts, styled like Claude Desktop's
 * Project Coordinator (Beta) entry.
 */
export function DraftHeroModeSwitch(props: {
  readonly interactionMode: ProviderInteractionMode;
  readonly onChange: (mode: ProviderInteractionMode) => void;
}) {
  const gt = useGT();
  const isCoordinator = props.interactionMode === "coordinator";
  return (
    <div
      role="radiogroup"
      aria-label={gt`Thread mode`}
      data-draft-mode-switch=""
      className="pointer-events-auto inline-flex items-center rounded-full border border-border/70 bg-muted/45 p-0.5"
    >
      <button
        type="button"
        role="radio"
        aria-checked={!isCoordinator}
        data-draft-mode-option="default"
        onClick={() => props.onChange("default")}
        className={cn(
          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 font-medium text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          !isCoordinator
            ? "bg-background text-foreground shadow-2xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <MessageSquareIcon aria-hidden className="size-3.5" />
        <T>Standard</T>
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={isCoordinator}
        data-draft-mode-option="coordinator"
        onClick={() => props.onChange("coordinator")}
        className={cn(
          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 font-medium text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isCoordinator
            ? "bg-background text-foreground shadow-2xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <LayersIcon aria-hidden className="size-3.5" />
        <T>Coordinator</T>
        <Badge variant="secondary" size="sm">
          <T>Beta</T>
        </Badge>
      </button>
    </div>
  );
}

/** Compact composer footer control to toggle Project Coordinator (Model Router) mode. */
export function ComposerCoordinatorToggle(props: {
  readonly active: boolean;
  readonly size: ComposerControlSize;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            type="button"
            size={props.size}
            aria-pressed={props.active}
            disabled={props.disabled}
            data-composer-coordinator-toggle=""
            aria-label={
              props.active
                ? gt`Project coordinator mode enabled. Click to switch to standard mode.`
                : gt`Switch to Project coordinator mode`
            }
            onClick={props.onToggle}
          />
        }
      >
        <ComposerControlIcon
          icon={LayersIcon}
          size={props.size}
          className={props.active ? "text-foreground" : undefined}
        />
        <span data-composer-control-label>
          <T>Coordinator</T>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top">
        {props.active ? (
          <T>
            Project coordinator (Beta): this model orchestrates and routes all work via subagents.
          </T>
        ) : (
          <T>
            Project coordinator (Beta): pick one orchestrator model that delegates all work via
            Model Router subagents.
          </T>
        )}
      </TooltipPopup>
    </Tooltip>
  );
}
