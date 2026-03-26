import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const isDesktopShell =
  typeof window !== "undefined" &&
  typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== "undefined";

ReactDOM.createRoot(document.getElementById("root")!).render(
  isDesktopShell ? (
    <App />
  ) : (
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
);
