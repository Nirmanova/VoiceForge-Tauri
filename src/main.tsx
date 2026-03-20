import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const isElectronEnv = typeof window !== "undefined" &&
  typeof (window as any).electronAPI !== "undefined";

ReactDOM.createRoot(document.getElementById("root")!).render(
  isElectronEnv ? (
    <App />
  ) : (
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
);
