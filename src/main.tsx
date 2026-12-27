import { render } from "@solidjs/web";
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/solid-router";
import { Workbench } from "./Workbench";
import { Guide } from "./Guide";
import "./style.css";

const root = createRootRoute({
  component: () => <><Workbench /><Outlet /></>,
});
const index = createRoute({ getParentRoute: () => root, path: "/" });
const guide = createRoute({ getParentRoute: () => root, path: "/guide", component: Guide });
const router = createRouter({ routeTree: root.addChildren([index, guide]) });

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

const container = document.getElementById("app");
if (!container) throw new Error("Missing workbench container");
render(() => <RouterProvider router={router} />, container);
