# Marginalia Desktop (Windows · Tauri v2)

Native Windows shell for Marginalia built with **Tauri v2 (Rust + Windows WebView2)**, reusing the React dashboard in `../web`.

## Windows Prerequisites

1. **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 10/11).
2. **Rust toolchain (`rustup`, `rustc`, `cargo`)**:
   ```powershell
   winget install Rustlang.Rustup
   ```
3. **Visual Studio C++ Build Tools** (MSVC linker + Windows SDK):
   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```
   Restart your terminal after installation so `cargo` and MSVC are on `PATH`.

## Commands (from repo root)

```powershell
pnpm.cmd run dev:desktop     # Starts Vite web dashboard + Tauri native window
pnpm.cmd run build:desktop   # Builds web/dist and packages Windows NSIS + MSI installers
pnpm.cmd --filter desktop icon  # Regenerates Windows/Tauri icons from extension/icons/icon128.png
```

## Included Foundation

- **Frameless integrated title bar** — unified Windows 11 drag region + Minimize / Maximize-Restore / Close controls.
- **Single-instance enforcement** — relaunching Marginalia focuses the existing window.
- **System tray integration** — Show / Hide to Tray / Check for Updates / Quit menu + left-click tray restore.
- **Signed automatic updates (`tauri-plugin-updater`)** — checks GitHub Releases (`latest.json`) on startup, every 4 hours, or manually from the tray / account menu, downloads & verifies the cryptographic signature, and restarts cleanly.
- **External link opener** — opens external `http://`/`https://` links in the default Windows browser instead of spawning extra WebView windows.
- **Typed React ↔ Rust IPC bridge** — [`web/src/lib/desktop.ts`](../web/src/lib/desktop.ts).

## Publishing a Signed Windows Release

1. Add the private signing key stored locally at `~/.tauri/marginalia.key` as a GitHub Actions repository secret named **`TAURI_SIGNING_PRIVATE_KEY`** (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if you set a password; leave empty otherwise).
2. Tag and push a release (or trigger **Release Marginalia Desktop (Windows)** manually in GitHub Actions):
   ```powershell
   git tag desktop-v0.1.0
   git push origin desktop-v0.1.0
   ```
3. GitHub Actions builds the signed `.exe` / `.msi` installers and `latest.json` manifest and publishes them to GitHub Releases. Existing installed apps auto-update from `releases/latest/download/latest.json`.
