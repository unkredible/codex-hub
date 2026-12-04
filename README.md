# Codex Hub

Codex Hub is an independent Windows project manager for the Codex desktop app. It lists local project folders, reconnects you to recent chats, and keeps project status and pins in one place.

## Run on Windows

### Installer

Download and run the Windows x64 setup from [GitHub Releases](https://github.com/unkredible/codex-hub/releases/latest). Open **Codex Hub** from the Start menu and follow the first-run setup to choose your projects folder. The installer includes Node.js and the desktop window and runs for the current Windows user. The Codex desktop app is required for chat and sidebar integration.

### Run from source

1. Install the Codex desktop app to use chat and sidebar integration. Codex Hub automatically looks for `codex.exe` on your PATH and in the Windows app package. Use Node.js 22 or later if the runtime bundled with Codex is unavailable.
2. Clone or download this repository and double-click **Avvia Codex Hub.vbs**. This opens Codex Hub without a terminal. **Avvia Codex Hub.cmd** also shows the local URL and diagnostic output in a terminal.
3. On first launch, click **Browse** and choose the parent folder that contains your projects, then click **Open library**. You can also paste a folder path. If Codex is missing, the folder library still opens. After installing Codex, click **Refresh** to detect it again.

The basic launcher opens Microsoft Edge in app mode. To use the optional title-bar-free window, install the WebView2 Runtime and download the [Microsoft WebView2 SDK package](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26). From PowerShell, run:

```powershell
& .\desktop\Install-Window.ps1 -WebViewPackage 'C:\path\to\microsoft.web.webview2.1.0.4370.26.nupkg'
```

In the desktop window, drag an empty area of the header to move it. Double-click the same area to maximize or restore it. Press **Alt+F4** to close. To launch at sign-in, add a shortcut to **Avvia Codex Hub.vbs** in your Windows Startup folder.

## Everyday use

- **New project** creates a lowercase folder with hyphens in place of spaces and opens a new Codex chat there. If that folder already exists, the Hub shows that it will reuse it and keeps its files.
- **Recent activity** shows active and LTS projects, plus pinned paused projects, with chat activity during the period set in **Settings**. The initial period is 14 days.
- **Ctrl+K** searches the complete library, including archived projects. **Enter** opens the first result.
- Change a project's status inline. Codex Hub assigns a color to registered Codex projects and uses a palette icon for Portfolio. Codex displays the changes when its sidebar rereads the project list.
- Rename a project from its row. **Delete from disk** is in the project details and requires typing the exact folder name. Deletion is permanent. If the folder was removed but catalog cleanup was interrupted, **Refresh** retries the cleanup.
- **Check Git status** runs only after you confirm that you trust the repository. Codex Hub looks for Git outside the projects folder.
- In **Settings**, choose **English** or **Italiano**. Pick one of seven color swatches to change the gradient, highlights, and app icon, then choose Light or Dark. Preferences save automatically. A projects folder change asks for confirmation because it can reconnect projects and chats.
- Codex Hub checks GitHub Releases at startup and about once an hour while open. **Refresh** checks again immediately. When a newer stable release includes a Windows installer, **Download installer** opens that file in your browser. The installed version appears in **Settings**.

## Privacy and network connections

- **Local data.** The app serves its interface on `127.0.0.1` and stores preferences and project settings under `%LOCALAPPDATA%\Codex Hub`. It reads project folders and chat metadata through the local Codex integration. Codex Hub sends neither project files nor chat data to its update service. If you choose a network folder, Windows accesses it over the network.
- **Updates.** The Hub contacts the GitHub Releases API for this repository. The request uses a generic app user agent and contains no library data. GitHub receives the connection's IP address. If you choose to download an update, the Hub opens the release asset in your browser.
- **Fonts.** DM Sans, Geist, and IBM Plex Mono ship with the Hub from version 0.1.4, along with their [SIL Open Font Licenses](public/fonts). Version 0.1.3 and earlier fetch fonts from Google Fonts. Codex Hub has no analytics tracking code.
- **Codex.** Opening a chat hands it off to the separate Codex app, which handles the conversation and applies its own privacy settings.

See the [security policy](SECURITY.md) for private vulnerability reporting. The icon artwork was generated for this app.

## Build the Windows installer

On x64 Windows, run `installer/Build-Installer.ps1` with the desired version, the path to the Inno Setup 6 compiler (`ISCC.exe`), the [Node.js 24.23.0 x64 ZIP](https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip), the [WebView2 SDK package](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26), and an output directory. The script verifies the two dependency archives and builds the setup executable and a SHA-256 checksum file.

Run the integration tests with `node --test test/server.test.mjs`. The Windows workflow runs the same tests for pull requests and pushes to `main`. A manual run on `main` or a version tag also builds and attests the Windows installer and uploads it as a workflow artifact.

For Authenticode signing, pass `-SignTool` with the Windows SDK `signtool.exe` path and `-SigningCertificateThumbprint` with the certificate's thumbprint. The signing identity must be available to the build account. The script signs and verifies the app executables and installer before writing the checksum. The default CI build publishes provenance for its unsigned workflow artifact.

## Italiano

Scarica l’installer Windows x64 da [GitHub Releases](https://github.com/unkredible/codex-hub/releases/latest) e apri **Codex Hub** dal menu Start. Al primo avvio scegli la cartella che contiene i tuoi progetti. Codex viene rilevato in automatico. Vai in **Settings → Language → Italiano** per cambiare lingua. Nelle impostazioni puoi scegliere anche i giorni di **Attività recenti** e il colore dell’app. Per avviare la versione da sorgente con Windows, crea un collegamento al file **Avvia Codex Hub.vbs** nella cartella **Esecuzione automatica** del tuo account.
