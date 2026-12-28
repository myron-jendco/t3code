import { createFileRoute } from "@tanstack/react-router";

import { ProjectsDirectoryPage } from "../components/projects/ProjectsDirectoryPage";

export const Route = createFileRoute("/_chat/projects")({
  component: ProjectsDirectoryPage,
});
