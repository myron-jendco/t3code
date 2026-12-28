import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveCoordinatorProjectDirectory,
  filterAndSortCoordinatorProjects,
  type CoordinatorProjectCardSummary,
  type CoordinatorProjectDirectorySort,
} from "@t3tools/client-runtime/state/coordinator-overview";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  ArrowDownUpIcon,
  FolderPlusIcon,
  LayersIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SidebarInset, SidebarTrigger } from "~/components/ui/sidebar";
import { TooltipProvider } from "~/components/ui/tooltip";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { cn } from "~/lib/utils";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

function compactWorkspacePath(workspaceRoot: string): string {
  const normalized = workspaceRoot.replace(/\/+$/, "");
  const segments = normalized.split(/[\\/]/).filter(Boolean);
  if (segments.length <= 2) return normalized;
  return `…/${segments.slice(-2).join("/")}`;
}

function ProjectDirectoryCard(props: {
  readonly card: CoordinatorProjectCardSummary;
  readonly canPin: boolean;
  readonly onOpenProject: (card: CoordinatorProjectCardSummary) => void;
  readonly onNewCoordinator: (card: CoordinatorProjectCardSummary) => void;
  readonly onTogglePin: (card: CoordinatorProjectCardSummary) => void;
  readonly onOpenSettings: (card: CoordinatorProjectCardSummary) => void;
}) {
  const gt = useGT();
  const { card } = props;
  const { project } = card;
  const repoLabel =
    project.repositoryIdentity?.displayName ?? compactWorkspacePath(project.workspaceRoot);

  return (
    <div
      data-project-directory-card={project.id}
      className="group relative flex flex-col justify-between gap-3 rounded-xl border border-border/75 bg-card/85 p-4 shadow-2xs transition-colors hover:border-border hover:bg-accent/35"
    >
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => props.onOpenProject(card)}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-lg"
        >
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/45">
            <ProjectFavicon project={project} className="size-4.5" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium text-foreground text-sm leading-snug">
                {project.title}
              </span>
              {card.pinned ? (
                <PinIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/75" />
              ) : null}
            </div>
            <span className="truncate text-2xs text-muted-foreground">
              {card.trackedRepoCount > 1
                ? gt`${{ repo: repoLabel }} · ${plural(
                    { count: card.trackedRepoCount },
                    {
                      one: part`${{ count: card.trackedRepoCount }} repository`,
                      other: part`${{ count: card.trackedRepoCount }} repositories`,
                    },
                  )}`
                : repoLabel}
            </span>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
          {props.canPin ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost-muted"
              aria-label={
                card.pinned
                  ? gt`Unpin ${{ project: project.title }}`
                  : gt`Pin ${{ project: project.title }}`
              }
              onClick={() => props.onTogglePin(card)}
            >
              {card.pinned ? (
                <PinOffIcon aria-hidden className="size-3.5" />
              ) : (
                <PinIcon aria-hidden className="size-3.5" />
              )}
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`New coordinator in ${{ project: project.title }}`}
            onClick={() => props.onNewCoordinator(card)}
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Project settings for ${{ project: project.title }}`}
            onClick={() => props.onOpenSettings(card)}
          >
            <SettingsIcon aria-hidden className="size-3.5" />
          </Button>
        </div>
      </div>

      {card.latestCoordinatorThread ? (
        <button
          type="button"
          onClick={() => props.onOpenProject(card)}
          className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-border/55 bg-background/70 px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/55 hover:text-foreground"
        >
          <LayersIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/80" />
          <span className="truncate font-medium text-foreground/90">
            {card.latestCoordinatorThread.title}
          </span>
        </button>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2.5">
          {card.needsYouCount > 0 ? (
            <span className="inline-flex items-center gap-1 font-medium text-warning">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              <T>
                <Var>{card.needsYouCount}</Var> needs you
              </T>
            </span>
          ) : null}
          {card.activeCoordinatorCount > 0 ? (
            <span className="inline-flex items-center gap-1 font-medium text-info">
              <span aria-hidden className="size-1.5 rounded-full bg-info" />
              <T>
                <Var>{card.activeCoordinatorCount}</Var> active
              </T>
            </span>
          ) : null}
          {card.openPullRequestCount > 0 ? (
            <span className="inline-flex items-center gap-1">
              <PullRequestGlyph.pullRequest className="size-3 shrink-0" />
              {gt`${plural(
                { count: card.openPullRequestCount },
                {
                  one: part`${{ count: card.openPullRequestCount }} open PR`,
                  other: part`${{ count: card.openPullRequestCount }} open PRs`,
                },
              )}`}
            </span>
          ) : null}
          {card.needsYouCount === 0 &&
          card.activeCoordinatorCount === 0 &&
          card.openPullRequestCount === 0 ? (
            <span>
              {card.coordinatorThreads.length > 0 ? (
                gt`${plural(
                  { count: card.coordinatorThreads.length },
                  {
                    one: part`${{ count: card.coordinatorThreads.length }} coordinator`,
                    other: part`${{ count: card.coordinatorThreads.length }} coordinators`,
                  },
                )}`
              ) : (
                <T>Click to start a coordinator</T>
              )}
            </span>
          ) : null}
        </div>
        <span className="shrink-0 tabular-nums text-muted-foreground/80">
          <RelativeTime timestamp={card.lastActivityAt} />
        </span>
      </div>
    </div>
  );
}

/**
 * Top-level 2-column Projects (Beta) directory matching Claude Desktop's Projects landing grid:
 * pinned and recent projects with Coordinator status cues, search, sort, and one-click launch.
 */
export function ProjectsDirectoryPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();

  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<CoordinatorProjectDirectorySort>("recent");

  const allCards = deriveCoordinatorProjectDirectory({ projects, threads });
  const visibleCards = filterAndSortCoordinatorProjects(allCards, searchQuery, sortBy);
  const pinnedCards = visibleCards.filter((card) => card.pinned);
  const unpinnedCards = visibleCards.filter((card) => !card.pinned);

  const openProjectCoordinator = (card: CoordinatorProjectCardSummary) => {
    const latest = card.latestCoordinatorThread;
    if (latest) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(latest.environmentId, latest.id)),
      });
      return;
    }
    void handleNewThread(scopeProjectRef(card.project.environmentId, card.project.id), {
      interactionMode: "coordinator",
    });
  };

  const startNewCoordinator = (card: CoordinatorProjectCardSummary) => {
    void handleNewThread(scopeProjectRef(card.project.environmentId, card.project.id), {
      interactionMode: "coordinator",
    });
  };

  const openProjectSettings = (card: CoordinatorProjectCardSummary) => {
    void navigate({
      to: "/settings/projects",
      search: {
        project: `${card.project.environmentId}:${card.project.id}`,
        machine: undefined,
      },
    });
  };

  const toPinnableGroup = (card: CoordinatorProjectCardSummary) => ({
    memberProjects: [
      {
        environmentId: card.project.environmentId,
        id: card.project.id,
        environmentLabel: card.project.environmentId,
      },
    ],
    pinned: card.pinned,
  });

  const cycleSort = () => {
    setSortBy((current) =>
      current === "recent" ? "activity" : current === "activity" ? "name" : "recent",
    );
  };

  const sortLabel =
    sortBy === "recent" ? gt`Recent` : sortBy === "activity" ? gt`Activity` : gt`Name`;

  return (
    <TooltipProvider>
      <SidebarInset
        data-testid="projects-directory-page"
        className="flex h-dvh min-h-0 flex-col overflow-hidden"
      >
        <WorkspacePageHeader electron={isElectron} className="border-b border-border/50">
          <SidebarTrigger className="md:hidden" />
          <div className="flex min-w-0 items-center gap-2">
            <LayersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground text-sm">
              <T>Projects</T>
            </span>
            <Badge variant="secondary" size="sm">
              <T>Beta</T>
            </Badge>
          </div>
        </WorkspacePageHeader>

        <ScrollArea scrollFade className="min-h-0 flex-1">
          <WorkspacePageContainer width="readable">
            {/* Title + search + sort + New project control (mirrors Claude Projects landing header) */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <h1 className="font-semibold text-2xl tracking-tight text-foreground">
                  <T>Projects</T>
                </h1>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Pick a workspace to open its coordinator inbox, parallel worker threads, and
                    shared context.
                  </T>
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
                <div className="relative flex min-w-44 flex-1 items-center sm:w-48 sm:flex-initial">
                  <SearchIcon
                    aria-hidden
                    className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/75"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.currentTarget.value)}
                    placeholder={gt`Search projects`}
                    aria-label={gt`Search projects`}
                    data-projects-directory-search=""
                    className="h-8 w-full rounded-lg border border-border/70 bg-muted/30 pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground/75 focus:border-ring/60 focus:bg-background focus:outline-hidden"
                  />
                  {searchQuery.length > 0 ? (
                    <button
                      type="button"
                      aria-label={gt`Clear project search`}
                      onClick={() => setSearchQuery("")}
                      className="absolute right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                    >
                      <XIcon aria-hidden className="size-3" />
                    </button>
                  ) : null}
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={cycleSort}
                  aria-label={gt`Sort projects by ${{ sort: sortLabel }}`}
                >
                  <ArrowDownUpIcon aria-hidden className="size-3.5" />
                  <span>{sortLabel}</span>
                </Button>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => openCommandPalette({ open: "add-project" })}
                >
                  <FolderPlusIcon aria-hidden className="size-3.5" />
                  <T>New project</T>
                </Button>
              </div>
            </div>

            {allCards.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/80 bg-muted/15 px-6 py-16 text-center">
                <LayersIcon aria-hidden className="size-7 text-muted-foreground/60" />
                <div className="flex flex-col gap-1">
                  <h2 className="font-medium text-foreground text-sm">
                    <T>No projects yet</T>
                  </h2>
                  <p className="max-w-sm text-muted-foreground text-xs">
                    <T>
                      Add a repository or local folder to coordinate multi-model subagents from one
                      inbox.
                    </T>
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openCommandPalette({ open: "add-project" })}
                >
                  <FolderPlusIcon aria-hidden className="size-3.5" />
                  <T>Add project</T>
                </Button>
              </div>
            ) : visibleCards.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-border/60 bg-muted/15 px-6 py-12 text-center">
                <p className="font-medium text-foreground text-sm">
                  <T>No projects match your search</T>
                </p>
                <Button type="button" size="xs" variant="ghost" onClick={() => setSearchQuery("")}>
                  <T>Clear search</T>
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {pinnedCards.length > 0 ? (
                  <section data-projects-section="pinned" className="flex flex-col gap-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <PinIcon aria-hidden className="size-3" />
                      <T>Pinned</T>
                      <span className="tabular-nums text-muted-foreground/75">
                        {pinnedCards.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {pinnedCards.map((card) => {
                        const group = toPinnableGroup(card);
                        return (
                          <ProjectDirectoryCard
                            key={`${card.project.environmentId}:${card.project.id}`}
                            card={card}
                            canPin={canPinProjectGroup(group)}
                            onOpenProject={openProjectCoordinator}
                            onNewCoordinator={startNewCoordinator}
                            onTogglePin={() => toggleProjectGroupPin(group)}
                            onOpenSettings={openProjectSettings}
                          />
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {unpinnedCards.length > 0 ? (
                  <section data-projects-section="all" className="flex flex-col gap-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <span>
                        {pinnedCards.length > 0 ? <T>All projects</T> : <T>Workspaces</T>}
                      </span>
                      <span className="tabular-nums text-muted-foreground/75">
                        {unpinnedCards.length}
                      </span>
                    </div>
                    <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2")}>
                      {unpinnedCards.map((card) => {
                        const group = toPinnableGroup(card);
                        return (
                          <ProjectDirectoryCard
                            key={`${card.project.environmentId}:${card.project.id}`}
                            card={card}
                            canPin={canPinProjectGroup(group)}
                            onOpenProject={openProjectCoordinator}
                            onNewCoordinator={startNewCoordinator}
                            onTogglePin={() => toggleProjectGroupPin(group)}
                            onOpenSettings={openProjectSettings}
                          />
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </div>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </SidebarInset>
    </TooltipProvider>
  );
}
