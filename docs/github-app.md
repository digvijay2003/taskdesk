# Your own GitHub App

Agents reach GitHub through one sign-in: `taskdesk github login` (Settings › Connectors › GitHub, the setup checklist, the welcome tour). It is the device flow of a GitHub App: a one-time code you type at github.com/login/device, no password and no secret in Dreamshift. The token goes to `gh`, git's credential helper and the `github` connector, and reaches only the repositories you install the app on. It lasts 8 hours; Dreamshift renews it every 30 minutes with its refresh token.

By default that app is **Dreamshift Agents** (github.com/apps/taskdesk-agents), the app of the Dreamshift team. You can use a GitHub App of your own instead.

## Why your own app

The owner of a GitHub App sees where it is installed: which accounts and organizations installed it, and on which repositories. With Dreamshift Agents that owner is the Dreamshift team, so the Dreamshift team can see that you installed it and where. An app's owner can also make tokens for its installations with the app's private key and act on those repositories with the app's permissions. Dreamshift does not do that, but you do not have to rely on it.

This is the same trade-off other self-hosted tools document for their built-in GitHub apps (Coder, for example, ships a default GitHub app for a quick start and recommends your own for production). **For production self-hosting, and for any organization with private code, register your own app.** Dreamshift Agents is fine to try Dreamshift.

What changes with your own app:

- Nobody but you (the app's owner) sees its installations.
- Bug reports as GitHub issues on Dreamshift's repository need Dreamshift Agents: it is installed there, your app is not, so your token cannot open issues there. Send reports privately to the Dreamshift team instead ([bug-reports.md](bug-reports.md)), or open the issue on github.com yourself.

## Register the app

On GitHub: **Settings › Developer settings › GitHub Apps › New GitHub App** (for an organization: the organization's Settings › Developer settings › GitHub Apps). GitHub's guide: [Registering a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).

- **GitHub App name:** anything, e.g. "Acme Dreamshift Agents". Its slug (the last part of `github.com/apps/<slug>`) is what Dreamshift asks for.
- **Homepage URL:** your Dreamshift server or your company's site.
- **Callback URL:** leave empty. **Expire user authorization tokens:** on (the 8-hour tokens with a refresh token). **Request user authorization (OAuth) during installation:** off.
- **Enable Device Flow:** on. This is the only sign-in Dreamshift uses.
- **Webhook:** turn off **Active**; Dreamshift needs no webhook.
- **Permissions:** the same as Dreamshift Agents.
  - Repository permissions: **Contents**, **Pull requests**, **Issues**, **Workflows**, **Actions** and **Commit statuses**: Read and write. **Checks**: Read-only. **Metadata**: Read-only (GitHub sets it).
  - **Repository creation**: Read and write (agents can create a new repository for you; leave it off if you do not want that).
  - Account permissions: **Starring**: Read and write (only for "Star Dreamshift on GitHub"; leave it off if you do not want it).
  - No **Administration**: agents cannot change a repository's settings, delete it or add collaborators.
  - No webhook events. This list matches what Dreamshift Agents has (checked against `gh api /apps/taskdesk-agents` on 2026-12-10: actions, checks read, contents, issues, metadata read, pull requests, repository creation, starring, statuses, workflows) and the header of `kit/lib/github.mjs`.
- **Where can this GitHub App be installed:** "Only on this account" for one person or one organization; "Any account" when people sign in with accounts of several organizations.
- **Client secret and private key:** none needed. Do not generate them for Dreamshift; the device flow and its token renewal work with the client ID alone.

After you create it, the app's settings page shows its **Client ID** (`Iv23…`, or `Iv1.…` for older apps). That is not the "App ID" number.

## Tell Dreamshift

Each person on a server signs in to GitHub with their own account, so each person sets the app (all to the same one, usually):

- **Settings › Connectors › GitHub › Use your own GitHub App:** the app's slug and client ID, then **Use this app**. **Use Dreamshift Agents** goes back.
- Or in a terminal, as that person: `taskdesk github app set --slug acme-taskdesk-agents --client-id Iv23…` (`taskdesk github app` shows the app in use, `taskdesk github app reset` goes back).

Dreamshift checks both before it saves them: a slug has only lowercase letters, digits and single dashes; a client ID starts with `Iv1.` or `Iv23`. The setting lives next to the token, in the person's `~/.config/taskdesk/github-app-config.json`.

Then sign in again (Settings › Connectors › GitHub › Sign in to GitHub, or `taskdesk github login`), and install your app on the repositories agents may work in: the sign-in prints the install link (`github.com/apps/<slug>/installations/new`), and Settings › Connectors › GitHub › Pick repositories opens it.

## When you change the app

A token belongs to the app that issued it. So a change of the app signs you out of GitHub: Dreamshift deletes the saved token (`github-app.json`) and takes it out of `gh` when `gh` holds it, and the page tells you to sign in again. Dreamshift never sends a refresh token to another app's client ID: the token record keeps the client ID it came from, and `taskdesk github refresh` stops with "the sign-in ended" instead of renewing a token of the other app. Setting the same app again keeps the sign-in.

## Sign out

Settings › Connectors › GitHub › **Sign out** (click it twice; ⌘K → GitHub: Sign out… opens it), or `taskdesk github logout` in a terminal as that person: `gh` forgets its github.com logins and Dreamshift deletes the saved token (`github-app.json`). New chats then have no GitHub access until you sign in again. Chats that already run elsewhere (another place, a server) keep the copy of the token they got at their start until they end, at most the token's 8 hours; to end it at once, revoke Dreamshift Agents (or your own app) at github.com/settings/applications. The GitHub App setting, the `github` connector and the repositories you picked on GitHub stay, so the next sign-in works as before. git's credential helper stays too: it only asks `gh`, which has no login now. The sign-out API refuses agents (`POST /api/github/logout` answers 403 to an agent); an agent with a terminal as you could still run `gh auth logout` itself, like any other command.

The phone apps have the same page (Settings › GitHub, also from Connectors' GitHub row): sign-in by device code, Sign out, Pick repositories (GitHub's install page in the phone's browser) and your own app.

Code: `kit/lib/github.mjs` (sign-in, renewal, `setApp`, `logout`), `kit/lib/githubapp.mjs` (the default app and the checks), `server/github.ts` and `GET`/`POST /api/github/app`, `POST /api/github/logout` (`server/routes/setup.ts`), `web/GithubSettings.tsx`, the phones' `ios/Dreamshift/GithubSettingsView.swift` and Android's `GithubPage` (`ui/SettingsSections.kt`). Tests: `kit/test/github.test.mjs`, `server/githublogout.test.ts`.
