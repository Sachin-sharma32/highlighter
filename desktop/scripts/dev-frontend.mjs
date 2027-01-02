import { spawn } from "node:child_process";

const PORT = 5173;
const DEV_URL = `http://localhost:${PORT}`;

async function isDevServerReachable(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    await fetch(url, { method: "HEAD", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

if (await isDevServerReachable(DEV_URL)) {
  console.log(`[desktop] Reusing existing Vite dev server at ${DEV_URL}`);
  process.exit(0);
}

const isWin = process.platform === "win32";
const child = spawn(
  isWin ? "cmd.exe" : "pnpm",
  isWin
    ? [
        "/d",
        "/s",
        "/c",
        `pnpm.cmd --filter web dev --port ${PORT} --strictPort`,
      ]
    : ["--filter", "web", "dev", "--port", String(PORT), "--strictPort"],
  { stdio: "inherit" },
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
