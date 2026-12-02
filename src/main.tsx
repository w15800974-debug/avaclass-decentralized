import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// debugging / automation hook (no secrets exposed)
import { useApp } from "./store";
import { engine } from "./p2p/engine";
Object.assign(window, { __ava: { useApp, engine } });
