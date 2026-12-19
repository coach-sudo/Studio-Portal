import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { App } from "./app/App";
import { installWorkspaceHistoryGuard } from "./hooks/useWorkspaceLocation";
import "./styles.css";
import "./cohesion.css";
import "./app-system.css";
import "./styles/tokens.css";
import "./styles/product.css";
import "./styles/connected.css";

// Allow the app to start even on a slow font connection.
const fonts = document.querySelector<HTMLLinkElement>("#studio-fonts");
if (fonts) fonts.media = "all";
installWorkspaceHistoryGuard();
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
});
if ("serviceWorker" in navigator && import.meta.env.PROD)
  window.addEventListener(
    "load",
    () => void navigator.serviceWorker.register("/sw.js"),
  );
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
