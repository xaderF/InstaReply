import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Providers, takeNoticeFromUrl } from "./app/Providers";
import { createQueryClient } from "./app/queryClient";
import { routes } from "./app/routes";
import "./styles/tokens.css";
import "./styles/base.css";

const notice = takeNoticeFromUrl();
const router = createBrowserRouter(routes, { basename: "/app" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Providers queryClient={createQueryClient()} notice={notice}>
      <RouterProvider router={router} />
    </Providers>
  </StrictMode>
);
