import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig(async () => {
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
    server: {
      port: 5000,
      strictPort: true,
    },
    // Remove /api proxy — in Tauri, the frontend gets the backend port
    // dynamically via getBackendPort() and connects directly
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, "index.html"),
          pill: path.resolve(__dirname, "pill.html"),
          ask: path.resolve(__dirname, "ask.html"),
        },
      },
    },
  };
});
