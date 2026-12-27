import { render } from "@solidjs/web";
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/solid-router";
import { Workbench } from "./Workbench";
import { Guide } from "./Guide";
import Lab from "./Lab";
import "./style.css";

const root = createRootRoute({ component: Outlet });
const shell = createRoute({
  id: "workbench",
  getParentRoute: () => root,
  component: () => <><Workbench /><Outlet /></>,
});
const index = createRoute({ getParentRoute: () => shell, path: "/" });
const guide = createRoute({ getParentRoute: () => shell, path: "/guide", component: Guide });
const repro = createRoute({ getParentRoute: () => root, path: "/repro", component: Lab });
const router = createRouter({ routeTree: root.addChildren([shell.addChildren([index, guide]), repro]) });

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

const container = document.getElementById("app");
if (!container) throw new Error("Missing workbench container");
render(() => <RouterProvider router={router} />, container);
