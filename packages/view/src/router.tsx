import { createRootRoute, createRoute, createRouter, useParams } from "@tanstack/react-router";
import { NotFound } from "./pages/not-found.tsx";
import { Placeholder, RunPlaceholder } from "./pages/placeholder.tsx";
import { Shell } from "./shell/shell.tsx";

// The routes of DESIGN.md section 2, as code routes on paths from /. Each screen is a placeholder
// until its stage builds it. A path that names no route shows the not-found page in the shell.

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

/** A screen with no params. */
function page<P extends string>(path: P, screen: string) {
  return createRoute({ getParentRoute: () => root, path, component: () => <Placeholder screen={screen} /> });
}

const runRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id",
  component: function Run() {
    const { id } = runRoute.useParams();
    return <RunPlaceholder id={id} />;
  },
});
const memberRoute = createRoute({
  getParentRoute: () => root,
  path: "/runs/$id/$member",
  component: function Member() {
    const { id, member } = memberRoute.useParams();
    return <RunPlaceholder id={id} member={member} />;
  },
});

/** A Build page that names one thing, such as /agents/$name. */
function named<P extends `/${string}/$name`>(path: P, screen: string) {
  return createRoute({
    getParentRoute: () => root,
    path,
    component: function Named() {
      const { name = "" } = useParams({ strict: false });
      return <Placeholder screen={screen} params={{ name }} />;
    },
  });
}

const routeTree = root.addChildren([
  page("/", "Home"),
  page("/start", "Start a run"),
  runRoute,
  memberRoute,
  page("/workflows", "Workflows"),
  named("/workflows/$name", "Workflow"),
  page("/agents", "Agents"),
  named("/agents/$name", "Agent"),
  page("/skills", "Skills"),
  named("/skills/$name", "Skill"),
  page("/mcp", "MCP servers"),
  named("/mcp/$name", "MCP server"),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
