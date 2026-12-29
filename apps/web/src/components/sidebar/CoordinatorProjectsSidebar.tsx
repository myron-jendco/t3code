import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveCoordinatorProjectDirectory,
  filterAndSortCoordinatorProjects,
  type CoordinatorProjectCardSummary,
} from "@t3tools/client-runtime/state/coordinator-overview";
import { useLocation, useMatches, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  FolderPlusIcon,
  LayersIcon,
  ListIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarContent, SidebarGroup, SidebarInput, useSidebarMobile } from "../ui/sidebar";
import { SidebarChromeFooter, SidebarChromeHeader } from "./SidebarChrome";
import { SidebarFolderDrop } from "./SidebarFolderDrop";

function ProjectSidebarRow(props: {
  readonly card: CoordinatorProjectCardSummary;
  readonly isActive: boolean;
  readonly onOpenProject: (card: CoordinatorProjectCardSummary) => void;
  readonly onNewCoordinator: (card: CoordinatorProjectCardSummary) => void;
  readonly onOpenSettings: (card: CoordinatorProjectCardSummary) => void;
}) {
  const gt = useGT();
  const { card } = props;
  const { project } = card;
  const hasAttention = card.needsYouCount > 0;
  const hasActiveWork = card.activeThreadCount > 0;

  return (
    <li
      data-sidebar-project-row={project.id}
      className="group/project-row relative flex list-none items-center"
    >
      <button
        type="button"
        aria-current={props.isActive ? "page" : undefined}
        onClick={() => props.onOpenProject(card)}
        className={cn(
          "flex h-8.5 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.isActive
            ? "bg-sidebar-row-hover font-medium text-sidebar-foreground"
            : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
      >
        <ProjectFavicon project={project} className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{project.title}</span>
        {hasAttention || hasActiveWork ? (
          <span className="flex shrink-0 items-center gap-1.5 transition-opacity group-hover/project-row:opacity-0 group-has-[[data-project-row-action]:focus-visible]/project-row:opacity-0">
            {hasAttention ? (
              <span className="inline-flex items-center gap-1 text-2xs font-medium tabular-nums text-warning">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                <span>{card.needsYouCount}</span>
              </span>
            ) : null}
            {hasActiveWork ? (
              <span aria-hidden className="size-1.5 rounded-full bg-info animate-pulse" />
            ) : null}
          </span>
        ) : null}
      </button>

      <div
        className={cn(
          "pointer-events-none absolute right-1 flex items-center gap-0.5 rounded-md bg-sidebar/95 px-0.5 opacity-0 transition-opacity",
          "group-hover/project-row:pointer-events-auto group-hover/project-row:opacity-100",
          "has-[[data-project-row-action]:focus-visible]:pointer-events-auto has-[[data-project-row-action]:focus-visible]:opacity-100",
        )}
      >
        <SharedTooltipTrigger
          label={gt`New coordinator in ${{ project: project.title }}`}
          render={
            <Button
              type="button"
              data-project-row-action=""
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt`New coordinator in ${{ project: project.title }}`}
              onClick={(event) => {
                event.stopPropagation();
                props.onNewCoordinator(card);
              }}
            >
              <PlusIcon aria-hidden className="size-3" />
            </Button>
          }
        />
        <SharedTooltipTrigger
          label={gt`Project settings for ${{ project: project.title }}`}
          render={
            <Button
              type="button"
              data-project-row-action=""
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt`Project settings for ${{ project: project.title }}`}
              onClick={(event) => {
                event.stopPropagation();
                props.onOpenSettings(card);
              }}
            >
              <SettingsIcon aria-hidden className="size-3" />
            </Button>
          }
        />
      </div>
    </li>
  );
}

/**
 * Projects-only left panel modeled after Claude Desktop Projects (Beta):
 * displays only workspaces/projects (never individual threads or subagents),
 * routing each click to the project's Coordinator conversation.
 */
export function CoordinatorProjectsSidebar() {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const routeParams = useMatches({ select: (matches) => matches.at(-1)?.params ?? {} });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const handleNewThread = useNewThreadHandler();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const setSidebarProjectsOnly = useUiStateStore((state) => state.setSidebarProjectsOnly);
  const [searchQuery, setSearchQuery] = useState("");

  const routeTarget = resolveThreadRouteTarget(routeParams);
  const activeDraftId = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const activeDraft = useComposerDraftStore((state) =>
    activeDraftId === null ? null : state.getDraftSession(activeDraftId),
  );

  let activeProjectKey: string | null = null;
  if (routeTarget?.kind === "server") {
    const activeThread = threads.find(
      (thread) =>
        thread.environmentId === routeTarget.threadRef.environmentId &&
        thread.id === routeTarget.threadRef.threadId,
    );
    if (activeThread) {
      activeProjectKey = `${activeThread.environmentId}:${activeThread.projectId}`;
    }
  } else if (activeDraft) {
    activeProjectKey = `${activeDraft.environmentId}:${activeDraft.projectId}`;
  }

  const allCards = deriveCoordinatorProjectDirectory({ projects, threads });
  const visibleCards = filterAndSortCoordinatorProjects(allCards, searchQuery, "recent");
  const pinnedCards = visibleCards.filter((card) => card.pinned);
  const unpinnedCards = visibleCards.filter((card) => !card.pinned);

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const openProjectCoordinator = (card: CoordinatorProjectCardSummary) => {
    closeMobile();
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
    closeMobile();
    void handleNewThread(scopeProjectRef(card.project.environmentId, card.project.id), {
      interactionMode: "coordinator",
    });
  };

  const openProjectSettings = (card: CoordinatorProjectCardSummary) => {
    closeMobile();
    void navigate({
      to: "/settings/projects",
      search: {
        project: `${card.project.environmentId}:${card.project.id}`,
        machine: undefined,
      },
    });
  };

  const openAddProject = () => {
    closeMobile();
    openCommandPalette({ open: "add-project" });
  };

  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <div className="isolate flex items-center gap-1">
              <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
                <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
                <SidebarInput
                  nativeInput
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.currentTarget.value)}
                  placeholder={gt`Search projects`}
                  aria-label={gt`Search projects`}
                  data-sidebar-project-search=""
                  className="min-w-0 flex-1"
                />
                {searchQuery.length > 0 ? (
                  <Button
                    type="button"
                    size="icon-micro"
                    variant="ghost-muted"
                    className="shrink-0"
                    aria-label={gt`Clear project search`}
                    onClick={() => setSearchQuery("")}
                  >
                    <XIcon className="size-3" />
                  </Button>
                ) : null}
              </div>
              <SharedTooltipTrigger
                label={gt`Add project`}
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`Add project`}
                    onClick={openAddProject}
                  >
                    <FolderPlusIcon className="size-4" />
                  </Button>
                }
              />
              <SharedTooltipTrigger
                label={gt`Show all threads in sidebar`}
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost-muted"
                    data-sidebar-mode-toggle="threads"
                    aria-label={gt`Show all threads in sidebar`}
                    onClick={() => setSidebarProjectsOnly(false)}
                  >
                    <ListIcon className="size-4" />
                  </Button>
                }
              />
            </div>

            <div className="mt-1 px-0.5">
              <button
                type="button"
                data-sidebar-projects-link=""
                aria-current={pathname === "/projects" ? "page" : undefined}
                onClick={() => {
                  closeMobile();
                  void navigate({ to: "/projects" });
                }}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  pathname === "/projects"
                    ? "bg-sidebar-row-hover text-sidebar-foreground"
                    : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <LayersIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
                  <span className="truncate">
                    <T>Projects</T>
                  </span>
                </span>
                <span className="rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground leading-none">
                  <T>Beta</T>
                </span>
              </button>
            </div>
          </SidebarGroup>
        }
      >
        <SidebarGroup
          data-testid="coordinator-projects-sidebar"
          className="flex-1"
          role="presentation"
        >
          {allCards.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/70">
              <span>
                <T>No projects yet</T>
              </span>
              <button
                type="button"
                onClick={openAddProject}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              >
                <PlusIcon className="-mx-0.5 size-3" />
                <T>Add project</T>
              </button>
            </div>
          ) : visibleCards.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/70">
              <span>
                <T>No projects match your search</T>
              </span>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
              >
                <T>Clear search</T>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3 px-0.5 py-1">
              {pinnedCards.length > 0 ? (
                <section data-sidebar-projects-section="pinned" className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-2xs font-medium text-muted-foreground/80">
                    <PinIcon aria-hidden className="size-3 shrink-0" />
                    <T>Pinned</T>
                  </div>
                  <ul className="flex flex-col gap-0.5">
                    {pinnedCards.map((card) => {
                      const key = `${card.project.environmentId}:${card.project.id}`;
                      return (
                        <ProjectSidebarRow
                          key={key}
                          card={card}
                          isActive={activeProjectKey === key}
                          onOpenProject={openProjectCoordinator}
                          onNewCoordinator={startNewCoordinator}
                          onOpenSettings={openProjectSettings}
                        />
                      );
                    })}
                  </ul>
                </section>
              ) : null}

              {unpinnedCards.length > 0 ? (
                <section data-sidebar-projects-section="all" className="flex flex-col gap-0.5">
                  {pinnedCards.length > 0 ? (
                    <div className="flex items-center gap-1.5 px-2 py-1 text-2xs font-medium text-muted-foreground/80">
                      <T>All projects</T>
                    </div>
                  ) : null}
                  <ul className="flex flex-col gap-0.5">
                    {unpinnedCards.map((card) => {
                      const key = `${card.project.environmentId}:${card.project.id}`;
                      return (
                        <ProjectSidebarRow
                          key={key}
                          card={card}
                          isActive={activeProjectKey === key}
                          onOpenProject={openProjectCoordinator}
                          onNewCoordinator={startNewCoordinator}
                          onOpenSettings={openProjectSettings}
                        />
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </div>
          )}
        </SidebarGroup>
      </SidebarContent>
      <SidebarChromeFooter isElectron={isElectron} />
    </SidebarFolderDrop>
  );
}
