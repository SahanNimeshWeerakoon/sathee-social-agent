# Salon Social Studio — first milestone

A local Electron app for reviewing salon media and supervising Instagram uploads through your existing Chrome login. No publishing API or AI service is used. Windows is tested locally; Mac startup instructions and Command-key support are included, but a live macOS upload still needs validation on a Mac.

## Run

Requires Node.js 22.14 or newer and a recent Google Chrome.

```powershell
npm.cmd install
npm.cmd start
```

Alternatively, double-click `Start Social Studio.cmd` after dependencies are installed. Keep the app and Chrome open throughout an upload.

### macOS after transferring through GitHub

1. Install Node.js 22.14 or newer compatible LTS from https://nodejs.org/ and Google Chrome.
2. Clone the repository with GitHub Desktop, or use Terminal and `git clone YOUR_REPOSITORY_URL`. Pull the latest changes before testing uploads.
3. In Terminal, type `cd ` (with a trailing space), drag the cloned project folder from Finder into Terminal, and press Return.
4. Run:

   ```bash
   npm ci
   npm start
   ```

   Install dependencies on the Mac itself. Windows `node_modules` and downloaded Electron binaries are not portable. `npm start` builds the app and opens Electron; its first run may download the runtime for your Mac's architecture.

5. To use the Finder launcher later, run `chmod +x "Start Social Studio.command"` once inside the project folder, then double-click that file. The `.cmd` launcher is for Windows.
6. In Chrome on the Mac, open `chrome://extensions`, enable Developer mode, click **Load unpacked**, and select this clone's `chrome-extension` folder. Copy the pairing code from the Mac app's Setup page and connect the extension. Sign into the salon's Instagram account in Chrome.

GitHub does **not** transfer the contents of `Pending`, `Done`, or `.local`: these are excluded by `.gitignore`. To preserve your media and publishing history, close Social Studio on both machines and copy `Pending/`, `Done/`, and **only** `.local/state.json` from the old machine into the Mac clone separately (for example, by USB or AirDrop). Finder shows hidden folders with Command+Shift+Period. Do not upload these private files to GitHub. Let the Mac create its own Electron profile and pairing code. Copying the state file before first launch also preserves salon settings, media decisions, and published-post records.

The Instagram extension chooses Command+A on macOS and Control+A on Windows/Linux when replacing captions.

## Connect Chrome once

1. Open **Setup** in the app and save the salon details and exact Instagram username.
2. Open `chrome://extensions` in your signed-in Chrome profile. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this project's `chrome-extension` folder.
4. Open the **Salon Social Studio** extension, paste the pairing code copied from app Setup, and click **Connect**.
5. Keep Instagram open, signed in to the salon account, with the interface in English. The extension needs permission to interact with Instagram and to choose files through Chrome's debugger. Chrome displays a debugging banner while it is attached.

The bridge listens only on `127.0.0.1:17843`, accepts Chrome extension origins, and requires a local pairing secret. It does not read Chrome passwords or copy login cookies. Keep the pairing code and `.local` private.

## First supervised upload

1. Add `Pending/Client name - YYYY-MM-DD/` containing your **already edited** photos or video. Example: `Pending/Client 001 - 2024-11-28/`. Let copying finish. The app refreshes every six seconds.
2. The queue is sorted by the date in each folder name, then folder name for ties. Creation time is never used to order appointments. Invalid folder names are reported.
3. Review every file. Swipe/click right to include and left to exclude. Buttons and arrow keys work too. Exclusion renames the file to `deselected-originalname.ext`; Undo restores the prior decision and filename. Conflicting filenames are never overwritten.
4. This milestone supports **1–10 JPG/PNG photos** or **one MP4 video**. HEIC/HEIF, MOV, WebP and other recognized media can be excluded, but need external conversion before inclusion. There is no automatic FFmpeg editing yet. Platform-side size, dimensions, duration or codec restrictions may still require your help; review your crop in Chrome if needed.
5. Select the services shown, then use **Generate caption & hashtags**. Review the draft, confirm client permission, and approve the post. Captions include the saved phone and address/locality; approval checks these are present. Nothing uploads during review or approval.
6. Select the correct Instagram tab and click **Start Instagram upload**. The extension verifies the account using the Profile navigation link, hovers over the collapsed side menu when needed, opens Post/Create, loads files, proceeds through the default crop/edit screens, and fills the approved caption. It blurs the editor, rechecks the text, and pauses. Inspect the caption, phone, location, hashtags and media in Chrome, then click **Caption checked — publish** in the app to authorize Share. Check the published post's caption afterward too. Live caption persistence still needs validation with the updated extension.
7. If blocked, fix the screen in Chrome, then choose **I fixed it in Chrome — continue**. If the app cannot open Post, hover over Instagram's left menu, click **Post**, and leave the **empty Create new post** window open before continuing. Existing drafts containing media and unrelated dialogs are rejected so the app cannot take them over. For an account-check blocker, open the salon profile and make sure the Profile navigation link is visible.
8. Once Share may have been clicked, the app will not automatically submit again. Check the salon profile; if necessary finish manually, then paste the live `/p/…/` or `/reel/…/` link and confirm publication in the app.

The extension is designed for the current English desktop Instagram workflow. Instagram may change its UI. Live compatibility must be validated with your account; local automated checks do not prove a real post was published. If a blocker cannot be resolved through Continue, complete the post manually and confirm its link instead of creating a second upload.

## Scope and next milestones

Implemented: oldest-first local queue, image/video previews, include/exclude/undo, durable decisions, caption editing, approval, Chrome pairing, supervised Instagram workflow, progress/activity log, manual publication confirmation, restart recovery, and duplicate-submission guards.

Facebook and TikTok are clearly marked **Next milestone**. Folders deliberately remain in Pending after Instagram publishes: they can move to Done only after all three platforms are supported and confirmed published. Published Instagram appointments are excluded from the next Instagram upload selection. A later appointment can be reviewed and approved ahead of time, but the app always waits for Start upload.

The app has service-specific caption templates and up to five relevant tags. Setup includes separate phone, address, branded-tag and local-tag fields. Existing phone numbers entered as the booking call to action migrate to the phone field automatically. Full street address is optional; the saved locality is used if it is blank. For an already published post, draft a replacement and use **Copy caption**, then edit the existing post in Instagram. Copying or generating text does not change live posts. See `marketing/CONTENT-STRATEGY.md` for the source-backed approach and `marketing/Client 001 - caption.txt` for a ready-to-paste repair caption.

Not yet implemented: automatic video rendering/slideshow creation, three-platform orchestration, a daily preparation worker, or automatic moves to Done. This version is manually started and never runs a timed upload. The full workflow will prepare the next appointment in the background and wait for the following day's supervised upload.

Local state and pairing data are in `.local/`. Keep that directory when restarting so the app remembers which posts may already have been submitted. Do not delete state to retry a failed post. Original media is retained; only the deselection prefix is changed.

## Checks

```powershell
npm.cmd test
npm.cmd run test:instagram-ui
npm.cmd run build
npm.cmd run smoke
```

Tests cover named-date ordering, leap dates, rename/undo preservation, collision protection, path boundaries, upload restrictions, copy-in-progress checks, restart recovery, persistence, account mismatch, and acknowledgement-before-Share behavior. Smoke opens the built Electron renderer in a hidden window and checks it renders with Node access disabled.
