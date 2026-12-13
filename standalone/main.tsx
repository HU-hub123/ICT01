import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../app/globals.css";
import { StoreProvider } from "../components/StoreProvider";
import { App } from "../components/App";

window.__SCAFFOLD_STANDALONE__ = true;

const container = document.getElementById("app");
if (!container) throw new Error("找不到 #app");
createRoot(container).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);
