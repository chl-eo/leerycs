# leerycs

A music library for an artist and an invited listener. Run it on a Windows PC and open it on the PC or a phone.

| Where you want to listen | Run in PowerShell on the PC | Open |
| --- | --- | --- |
| PC only | `npm.cmd run leerycs` | [Local library](http://127.0.0.1:4731/) |
| PC and phone | `npm.cmd run leerycs:phone` | The **HTTPS address** printed in PowerShell on both devices |

Keep PowerShell open. Use **Ctrl+C** to stop the server before switching modes.

## First run on Windows

Install [Git](https://git-scm.com/downloads/win) and [Node.js](https://nodejs.org/) 24 or newer. Ask the owner for **`leerycs.credentials.json`** privately and save it in Downloads. This file contains both passwords. Only trusted PC owners should receive it.

Open PowerShell in the folder where you want to keep the project.

```powershell
git clone https://github.com/chl-eo/leerycs.git
cd leerycs
npm.cmd ci
New-Item -ItemType Directory -Force .local
Copy-Item "$HOME\Downloads\leerycs.credentials.json" .local\
npm.cmd run leerycs
```

When you see **leerycs is ready**, open [the library](http://127.0.0.1:4731/). Use the matching password from the private file.

| Account | Email | What you see |
| --- | --- | --- |
| Artist | `artist@example.com` | 17 tracks, 19 versions, covers and saved lyrics |
| Listener | `listener@example.com` | Only recordings shared on this PC |

Feedback starts empty. Each clone has its own copy of the library. For live updates on another device, connect to the same PC using phone mode.

**Already installed?** Run just the command for your mode above. Setup reads the private file once. Replacing it later won’t overwrite accounts or change existing passwords. Keep a secure copy and remove any extra copies from Downloads. Give listeners only their own login.

## Phone setup

Connect both devices to the same trusted Wi-Fi. Keep the PC awake. If you already trust this PC’s certificate at the same address, skip to step 4.

1. Stop the PC server with **Ctrl+C**. In the same PowerShell window, run `npm.cmd run phone:setup`.
2. Verify the printed Wi-Fi address and certificate fingerprint. Run the displayed `Import-Certificate` command on this PC only for the certificate you just verified.
3. Transfer only **leerycs-S02.cer** from the printed location to the phone. Keep `server.key` private. On iPhone, install the profile, then enable trust for the matching certificate in **Settings → General → About → Certificate Trust Settings**. See [Apple’s instructions](https://support.apple.com/en-us/102390).
4. Run `npm.cmd run leerycs:phone` on the PC. Open the exact **https://…** address it prints in Safari or Chrome. Stop if there’s a certificate warning.
5. Sign in with the same account. For offline use on iPhone, add the page to the Home Screen and sign in from that app.

### Use the phone with the PC off

As the artist, open **Artist account → Trust this device for offline music**. Enable **Offline Studio** for notes, lyrics and recordings. Keep the app open until the recording count is complete and **Studio ready offline** appears.

To sync changes, start phone mode at home, reopen the same app and sign in. **Sync before signing out or clearing site data** to keep unsynced work.

## Troubleshooting

- **Phone can’t connect** — Check the printed address, Wi-Fi and PC power. Open `/api/health` at that HTTPS address. A reachable server returns `{"service":"leerycs"}`.
- **Port in use** — Stop the earlier server in its PowerShell window with **Ctrl+C**.
- **Forgot a password** — Check `.local/leerycs.credentials.json` on the owner’s PC. To reset an account on this PC, run `npm.cmd run accounts:reset -- artist` or replace `artist` with `listener`. This signs that role out. Other PCs keep their current passwords.
- **New IP or expired certificate** — Remove the old certificate’s trust on both devices. For renewal, move the expired address folder under `.local/s02/` to a private location. Repeat phone setup.

## What gets shared

Anyone with repository access can read the bundled files in `starter/`. After the first import, edits and deletions stay local. Restarting the app won’t restore deleted tracks. New uploads, accounts, certificates, notes and conversations stay outside Git in `.local/`.

<details>
<summary>Backups and development</summary>

Use new folders outside the repo. Restore creates a separate copy.

```powershell
npm.cmd run library:backup -- ..\leerycs-backup
npm.cmd run library:restore -- ..\leerycs-backup ..\leerycs-restored
```

Run `npm.cmd test` for unit and integration tests or `npm.cmd run test:browser` for Playwright checks with Microsoft Edge. Use `npm.cmd run trial` for an isolated empty test library.

</details>
