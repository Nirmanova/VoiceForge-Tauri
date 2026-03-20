import { spawn, spawnSync, execSync, ChildProcess } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as net from "net";
import { app } from "electron";
import Store from "electron-store";
import { logger, sleep } from "./utils";

const store = new Store<{ backendPort?: number }>({ name: "voiceforge-app" });
const HEALTH_CHECK_MAX_WAIT_MS = 30000;

let backendProcess: ChildProcess | null = null;
let currentPort: number = 8000;

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

function getProjectRoot(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "backend");
  }
  return app.getAppPath();
}

function getLogDir(): string {
  const logsPath = app.getPath("logs");
  if (!fs.existsSync(logsPath)) {
    fs.mkdirSync(logsPath, { recursive: true });
  }
  return logsPath;
}


function findPythonExe(): string {
  for (const exe of ["python", "python3", "py"]) {
    try {
      const r = spawnSync(exe, ["--version"], { timeout: 3000 });
      if (r.status === 0) return exe;
    } catch { continue; }
  }
  throw new Error("Python not found. Install Python 3.9+ and add to system PATH.");
}

async function tryStartPythonBackend(port: number): Promise<ChildProcess> {
  const projectRoot = getProjectRoot();
  const backendDir = path.join(projectRoot, "backend");
  const mainPy = path.join(backendDir, "main.py");
  const logPath = path.join(getLogDir(), "backend.log");
  const logStream = fs.createWriteStream(logPath, { flags: "a" });

  const tesseractDir = path.join(app.getAppPath(), "tesseract");
  const env = {
    ...process.env,
    PYTHONPATH: backendDir,
    VOICEFORGE_PORT: String(port),
    ...(fs.existsSync(tesseractDir) ? {
      VOICEFORGE_TESSERACT_CMD: path.join(tesseractDir, "tesseract.exe"),
      TESSDATA_PREFIX: path.join(tesseractDir, "tessdata"),
    } : {}),
  };

  const pythonExe = findPythonExe();
  const proc = spawn(pythonExe, [mainPy], {
    cwd: projectRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  proc.stdout?.on("data", (chunk: Buffer) => logStream.write(chunk));
  proc.stderr?.on("data", (chunk: Buffer) => logStream.write(chunk));
  proc.on("error", (err) => logger("error", "Backend process error", err));
  proc.on("exit", (code, signal) => {
    logger("info", "Backend process exited", { code, signal });
    backendProcess = null;
  });

  return proc;
}

function tryStartBundledBackend(port: number): ChildProcess {
  const resourcesPath = process.resourcesPath;
  const backendExe = path.join(resourcesPath, "backend", "VoiceForge-Backend", "VoiceForge-Backend.exe");
  const logPath = path.join(getLogDir(), "backend.log");
  const logStream = fs.createWriteStream(logPath, { flags: "a" });

  const tesseractDir = path.join(resourcesPath, "tesseract");
  const env = {
    ...process.env,
    VOICEFORGE_PORT: String(port),
    ...(fs.existsSync(tesseractDir) ? {
      VOICEFORGE_TESSERACT_CMD: path.join(tesseractDir, "tesseract.exe"),
      TESSDATA_PREFIX: path.join(tesseractDir, "tessdata"),
    } : {}),
  };

  const proc = spawn(backendExe, [], {
    cwd: path.dirname(backendExe),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  proc.stdout?.on("data", (chunk: Buffer) => logStream.write(chunk));
  proc.stderr?.on("data", (chunk: Buffer) => logStream.write(chunk));
  proc.on("error", (err) => logger("error", "Backend process error", err));
  proc.on("exit", (code, signal) => {
    logger("info", "Backend process exited", { code, signal });
    backendProcess = null;
  });

  return proc;
}

/**
 * Starts the backend using OS-level dynamic port allocation.
 * Never collides with other processes.
 */
export async function startBackend(): Promise<void> {
  const port = await findFreePort();
  try {
    if (app.isPackaged) {
      backendProcess = tryStartBundledBackend(port);
    } else {
      backendProcess = await tryStartPythonBackend(port);
    }
    currentPort = port;
    store.set("backendPort", port);
    logger("info", `Starting backend on port ${port}`);
  } catch (e) {
    throw new Error(`Could not start backend: ${e}`);
  }
}

export async function waitForBackend(maxWaitMs: number = HEALTH_CHECK_MAX_WAIT_MS): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${currentPort}/api/health`, {
        method: "GET",
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        if (j.ready === true) return true;
      }
    } catch {
      // not ready yet
    }
    await sleep(600);
  }
  return false;
}

export function stopBackend(): void {
  const proc = backendProcess;
  backendProcess = null;
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      // On Windows, SIGTERM doesn't reliably terminate child processes.
      // taskkill /F = force, /T = include child process tree
      execSync(`taskkill /PID ${proc.pid} /F /T`, { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
      setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, 3000);
    }
  } catch (e) {
    logger("error", "Failed to kill backend process", e);
  }
}

export function getBackendPort(): number {
  const stored = store.get("backendPort");
  if (stored != null) return stored;
  return currentPort;
}

/**
 * When SKIP_BACKEND, backend may be started externally. Check common ports
 * or use stored port. Used when .bat or dev starts Python manually.
 */
export async function discoverBackendPort(): Promise<number> {
  const stored = store.get("backendPort");
  if (stored != null) {
    currentPort = stored;
    return stored;
  }
  for (const port of [8000, 8001, 8002]) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        method: "GET",
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) {
        currentPort = port;
        store.set("backendPort", port);
        return port;
      }
    } catch {
      // not this port
    }
  }
  return currentPort;
}

/**
 * When SKIP_BACKEND and not packaged, start Python backend if not already running
 * (e.g. "npm run dev" without .bat). Returns true if backend is up or was started.
 */
export async function startBackendIfNotRunning(): Promise<boolean> {
  if (process.env.SKIP_BACKEND !== "true" || app.isPackaged) return false;
  const stored = store.get("backendPort");
  if (stored != null) {
    try {
      const res = await fetch(`http://127.0.0.1:${stored}/api/health`, {
        method: "GET",
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) {
        currentPort = stored;
        return true;
      }
    } catch {
      // not running
    }
  }
  for (const port of [8000, 8001, 8002]) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        method: "GET",
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) {
        currentPort = port;
        store.set("backendPort", port);
        return true;
      }
    } catch {
      // not this port
    }
  }
  try {
    await startBackend();
    await waitForBackend(20000);
    return true;
  } catch {
    return false;
  }
}
