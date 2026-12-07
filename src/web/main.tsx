import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { APP_NAME } from "./app-name.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

document.title = APP_NAME;

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
