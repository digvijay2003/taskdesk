# Develop Taskdesk on Windows with WSL

Taskdesk's server runs on Linux and macOS. On Windows you develop it in WSL, an Ubuntu that runs inside Windows. These steps take you from a fresh Ubuntu to the server open in your Windows browser and the checks passing.

## 1. Install Ubuntu in WSL

In PowerShell as administrator:

```powershell
wsl --install -d Ubuntu-24.04
```

Restart Windows if it asks, then open Ubuntu from the Start menu and create your Linux user.

Keep the code in Ubuntu's own folders (`~/…`), not under `/mnt/c/…`: there, `pnpm install` and the tests are much slower ([Microsoft's advice](https://learn.microsoft.com/windows/wsl/filesystems)).

## 2. Install the tools

```bash
sudo apt update
sudo apt install -y git jq build-essential
```

`build-essential` is needed because `pnpm install` builds `node-pty` from source (it has no ready-made build for Linux). One of the tests needs `jq`.

Install nvm as [its README](https://github.com/nvm-sh/nvm#installing-and-updating) says, then close and open the terminal again.

## 3. Get the code

Fork the repository on GitHub, then:

```bash
git clone https://github.com/<your-name>/taskdesk && cd taskdesk
git remote add upstream https://github.com/taskdeskdev/taskdesk
nvm install        # the Node version in .nvmrc
node -v            # must be 22.18 or newer
corepack enable    # pnpm, in the version package.json names
pnpm install
pnpm build         # the web UI into dist/
```

If corepack asks to download pnpm, answer `Y`.

To edit from Windows, run `code .` in the folder: VS Code opens it through its WSL extension.

## 4. Start the server and open it in Windows

```bash
env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-dev TASKDESK_PORT=5271 TASKDESK_MOBILE=0 node server/index.ts
```

Open http://127.0.0.1:5271 in your browser on Windows: WSL passes 127.0.0.1 through to Windows. Ctrl+C stops the server. `/tmp/td-dev` holds all data of this instance; delete it to start fresh.

The `[push] no Apple push key` and `[push] no Firebase key` lines are normal here.

## 5. What you can skip

- **The welcome tour.** It installs Claude Code only when you pick Claude on "Connect your AI account", and the GitHub CLI only on "Connect GitHub"; only agents need them. Pick another AI account or Connect later (S), or press Esc to skip the whole tour. The UI, settings and most pages work without them.
- **The Windows desktop app.** For now it connects to a Taskdesk server and asks for its join link. To develop, the browser is enough.

## 6. Try a change

- `web/`: keep `pnpm watch` running in a second terminal. Every save rebuilds `dist/`; reload the page to see it.
- `server/`: stop the server with Ctrl+C and start it again.

## 7. Run the checks

```bash
pnpm typecheck
pnpm test          # a minute or two
```

CI runs both on every pull request. A test that fails before you changed anything is a setup problem, not your change: search the issues for its name.
