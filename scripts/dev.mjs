import { spawn } from "node:child_process";

const root = process.cwd();
const env = { ...process.env, PORT: "10000" };
const api = spawn(process.execPath, ["server.js"], {
  cwd: root,
  env,
  stdio: "inherit"
});
const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "0.0.0.0"], {
  cwd: root,
  env: process.env,
  stdio: "inherit"
});

let shuttingDown = false;
function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  api.kill("SIGTERM");
  vite.kill("SIGTERM");
  process.exitCode = code;
}
api.on("error", error => {
  console.error("[dev] API server failed to start:", error);
  stop(1);
});
vite.on("error", error => {
  console.error("[dev] Vite failed to start:", error);
  stop(1);
});
api.on("exit", code => {
  if (!shuttingDown) {
    console.error("[dev] API server exited unexpectedly:", code);
    stop(code || 1);
  }
});
vite.on("exit", code => {
  if (!shuttingDown) {
    console.error("[dev] Vite exited unexpectedly:", code);
    stop(code || 1);
  }
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => stop(0));
}
