// Dump Electron's localStorage using its stored userData path.
// This accesses the same origin/storage as the production Electron app.
// Usage:
//   1. Start Vite first: npm run dev:vite
//   2. Run: npx electron scripts/dump-electron-localstorage.js

const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

// Force Electron to use the same userData as the production app
// so we access the same localStorage LevelDB
app.setPath("userData", path.join(app.getPath("appData"), "voiceforge-desktop"));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });

  await win.loadURL("http://localhost:5000");
  await new Promise(r => setTimeout(r, 3000));

  const data = await win.webContents.executeJavaScript(`
    JSON.stringify({
      settings: localStorage.getItem("voiceforge-settings"),
      history: localStorage.getItem("voiceforge-history"),
    })
  `);

  const outPath = path.join(__dirname, "..", "electron-localstorage-dump.json");
  fs.writeFileSync(outPath, data, "utf-8");

  const parsed = JSON.parse(data);
  if (parsed.settings) {
    const settings = JSON.parse(parsed.settings);
    const state = settings?.state || {};

    console.log("\\n=== userSystemPrompt ===");
    console.log(state.userSystemPrompt || "(empty)");
    console.log("\\n=== userName ===");
    console.log(state.userName || "(not set)");
    console.log("\\n=== userAccent ===");
    console.log(state.userAccent || "(not set)");
    console.log("\\n=== selectedDomain ===");
    console.log(state.selectedDomain || "(not set)");
  } else {
    console.log("No settings found in localStorage");
  }

  console.log("\\nFull dump saved to:", outPath);
  app.quit();
});
