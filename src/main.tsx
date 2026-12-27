import { render } from "@solidjs/web";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider } from "@tanstack/solid-router";
import { Guide } from "./Guide";
import "./style.css";

const root = createRootRoute({ component: Outlet });
const shell = createRoute({
  id: "workbench",
  getParentRoute: () => root,
  component: lazyRouteComponent(() => import("./Workbench"), "WorkbenchLayout"),
});
const index = createRoute({ getParentRoute: () => shell, path: "/" });
const agent = createRoute({ getParentRoute: () => shell, path: "/agent" });
const guide = createRoute({ getParentRoute: () => shell, path: "/guide", component: Guide });
const repro = createRoute({ getParentRoute: () => root, path: "/repro", component: lazyRouteComponent(() => import("./Lab")) });
const router = createRouter({ routeTree: root.addChildren([shell.addChildren([index, agent, guide]), repro]) });

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

const container = document.getElementById("app");
if (!container) throw new Error("Missing workbench container");
render(() => <RouterProvider router={router} />, container);
