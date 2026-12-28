# Salon Social Studio

A local desktop app for reviewing salon media, supervising Instagram, Facebook Page and TikTok Studio uploads through your existing Chrome login. No publishing API or AI service is used.

## Run

Requires Node.js 22.14 or newer and a recent Google Chrome.

```powershell
npm.cmd install
npm.cmd start
```

On macOS, use `npm install` and `npm start`. On Windows, you can also double-click `Start Social Studio.cmd` after dependencies are installed. Keep the app and Chrome open throughout an upload.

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

1. In **Setup**, save the salon details and the accounts you use. Enter the Instagram username for Instagram. For Facebook, paste the salon’s Page timeline URL and enter the exact **display name** shown above the post editor. You can also use the Page username or numeric ID. Leave unused platforms blank.
2. Open `chrome://extensions` in your signed-in Chrome profile. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this project's `chrome-extension` folder.
4. Open the **Salon Social Studio** extension, paste the pairing code copied from app Setup, and click **Connect**.
5. Open the target account in English. For Facebook, switch into your Page and open its timeline at `www.facebook.com/YourPage` or `www.facebook.com/profile.php?id=…`. The extension needs access to the selected site and Chrome's debugger to choose files. Chrome shows a debugging banner while it is attached.

**Upgrading from Instagram only?** Finish any active upload. Restart the desktop app, click **Reload** on the **Salon Social Studio** card at `chrome://extensions`, and allow Facebook access if prompted. Keep your original pairing and `.local` folder. Open the existing appointment and select **Facebook** to prepare it for the Page.

The bridge listens only on `127.0.0.1:17843`, accepts Chrome extension origins, and requires a local pairing secret. It does not read Chrome passwords or copy login cookies. Keep the pairing code and `.local` private.

## Review and approve

1. Add `Pending/Client name - YYYY-MM-DD/` containing your **already edited** photos or video. Example: `Pending/Client 001 - 2024-11-28/`. Let copying finish. The app refreshes every six seconds.
2. The queue starts with the oldest date in a folder name. On the same date, the folder with more confirmed posts comes first, then folder name breaks any remaining tie. Folders without recognized photos or videos stay in Pending and are left out of the queue. Invalid folder names are reported.
3. Review every file. Swipe/click right to include and left to exclude. Buttons and arrow keys work too. Exclusion renames the file to `deselected-originalname.ext`; Undo restores the prior decision and filename. Conflicting filenames are never overwritten.
4. The automated uploads support **1–10 JPG/PNG photos** or **one MP4 video**. HEIC/HEIF, MOV, WebP and other recognized media can be excluded, but need external conversion before inclusion. There is no automatic FFmpeg editing yet. Platform-side size, dimensions, duration or codec restrictions may still require your help; review your crop in Chrome if needed.
5. Select **Instagram** or **Facebook** under **Review your post**. Select the services shown, then use **Generate caption & hashtags**. Review the draft, confirm client permission, and approve the post. Captions include the saved phone and address/locality; approval checks these are present. Nothing uploads during review or approval.

Media selections and filenames are shared. A change clears pending approvals and keeps published records intact. The queue follows folders across platforms. Resolve any active upload before starting another.

## Skip a folder

On the oldest unpublished appointment, choose **Skip folder** next to **Redo job**, then **Move to Skipped**. You can skip before reviewing any files or after approving a draft. The app moves the entire folder from `Pending` to `Skipped`, clears its drafts and approvals, and opens the next oldest folder with media. Nothing uploads.

Use **Open Skipped** in the sidebar to find the files. To review a skipped folder again, move it back to `Pending`. Excluded files keep their `deselected-` prefix. If a folder with the same name already exists in `Skipped`, the app leaves both folders in place.

Resolve any running, paused or uncertain upload for the folder before skipping. If a post is already live, use **Move to Done** to skip the remaining platforms.

## Finish a folder

After a confirmed post, the current folder stays open. For example, after Facebook you can choose **Continue on Instagram**, **Continue on TikTok** or **Move to Done**.

- Continuing keeps the same files and uses the latest published caption and services as the starting point for a new draft. Existing drafts stay separate. Check permission and review the post on each platform. Switching platforms never submits a post.
- **Move to Done** lets you finish after one or two platforms. Confirm which platforms you want to skip. The app moves the entire folder, including excluded files and other contents, from Pending to Done. Skipped platforms remain unpublished.
- When all three posts are confirmed, the move happens automatically. An upload that is still running, paused or uncertain needs to be resolved first.

After either move, the next oldest folder with media opens for review. **Open Done** shows finished folders. **Activity** records the move and published platforms. If a folder with the same name already exists in Done, the app keeps the original in Pending. Rename the existing item in Done and use **Move to Done** again. There is no need to post again.

## Publish on TikTok

1. Restart the desktop app and reload extension 0.4.0 or later. Sign in to the salon account in Chrome and open TikTok Home or your own profile. Choose **TikTok** in Social Studio. From Home, the extension opens the sidebar’s **Profile** link in a background tab and checks the username and **Edit profile**. If needed, choose **Find profile again**.
2. Review the @username, selected files and caption, then confirm client permission. **Publish on TikTok** authorizes a public post now with a random **For You** sound and **Your brand** disclosure. Use this action for the salon’s own promotions. The extension checks the selected title but cannot establish music rights. See [TikTok’s disclosure guidance](https://support.tiktok.com/en/business-and-creator/creator-and-business-accounts/promoting-a-brand-product-or-service).
3. Keep the Studio editor selected in Chrome. The extension uploads the selected media, fills the description, chooses the track and applies the disclosure. It checks the profile, caption, photo count, sound title, **Now**, **Everyone** and **Your brand** before clicking **Post** once. It leaves your audience and scheduling choices unchanged.
4. If sound selection fails, close only the **Sounds** panel. With **Add sound** visible, choose **Retry sound** to retry just that step. For a prepared draft waiting at review, choose **Publish on TikTok** with the same editor selected. This keeps the existing photos, caption and sound. Restarting the app never publishes a waiting draft.
5. **Check publication** means Post may already have been clicked. Complete any TikTok prompts and check **Studio → Posts**. If TikTok is reviewing it, wait for **Everyone** before recording the link. Open the individual post, copy its direct photo or video URL and use **Record live link** in Social Studio. The app checks the account and media type and relies on you to verify publication. Recording the last platform moves the folder to Done.

## Publish to a Facebook Page

1. Choose **Facebook** on the appointment. Review the media, caption and permission, then click **Approve Facebook post**. Choose the matching Page tab and **Start Facebook upload**. If the tab is missing, check the saved URL against the timeline address after any redirects.
2. The extension uses an empty **Create post** dialog if one is open, or opens it for you. It verifies the Page address and author, selects the approved files, fills the caption and checks the text after leaving the editor. If the dialog is missing, open **What’s on your mind?** on the Page. Use **Photo/video** if prompted, then **I fixed it in Chrome — continue** in the app. Existing drafts with text or media are rejected.
3. In Chrome, check the author, audience, media, caption, contact details and hashtags. Leave boosts, scheduling and cross-posting off. Use **Caption checked — publish** in the app. If you see **Caption checked — next**, it opens Facebook’s **Post settings**. Inspect those options, then click **Settings checked — publish**.
4. If Facebook suggests **Hosting an event?** during submission, the extension looks for **Publish Original Post**. If the suggestion stays open, scroll to the bottom to find that option. **Continue** starts the event flow.
5. A missing confirmation puts the job in **Check publication**. Inspect the Page in another tab before taking further action. If the post is live, use **Confirm live post** and paste its Facebook post, photo, reel, video or permalink URL. The app does not automatically repeat Post.

This workflow targets the English desktop **Create post** dialog on the Page timeline. Meta Business Suite, groups, scheduling, boosts and dedicated reel editors are outside this flow. If Facebook switches a video to a different editor or changes its screens, check the draft, finish manually if necessary and confirm the live link.

## Publish to Instagram

1. Select the correct Instagram tab and click **Start Instagram upload**. The extension verifies the account using the Profile navigation link, hovers over the collapsed side menu when needed, opens Post/Create, loads files, proceeds through the default crop/edit screens, and fills the approved caption. It blurs the editor, rechecks the text, and pauses. Inspect the caption, phone, location, hashtags and media in Chrome, then click **Caption checked — publish** in the app to authorize Share. Check the published post's caption afterward too. Live caption persistence still needs validation with the updated extension.
2. If blocked, fix the screen in Chrome, then choose **I fixed it in Chrome — continue**. If the app cannot open Post, hover over Instagram's left menu, click **Post**, and leave the **empty Create new post** window open before continuing. Existing drafts containing media and unrelated dialogs are rejected so the app cannot take them over. For an account-check blocker, open the salon profile and make sure the Profile navigation link is visible.
3. **Check publication** means the app cannot verify the result of Share. It will not submit again. Check the salon profile in another tab, leaving the draft open. If the post is already live, use **Confirm live post** and paste its `/p/…/` or `/reel/…/` link. Only finish the draft manually if you have verified the post is missing and Instagram has stopped processing it.

On macOS and Windows you can move or resize Chrome, switch to full screen, or work in another tab or app. The extension targets the selected tab and activates Share or Post on the verified composer. Keep that tab open and avoid editing or navigating it during automated steps. Instagram and Facebook pause for your final approval. For TikTok, keep the Studio editor selected during publishing.

The sites may change their interfaces. Verify the result on the live account after publishing. Local checks exercise simulated composers. If a blocker cannot be resolved through Continue, complete the post manually and confirm its link instead of creating a second upload.

## Redo a job

The action bar at the bottom of the queue stays visible as you review media and edit the caption. Choose **Redo job** at the top of the selected appointment.

- **Repost after deleting a post.** Select the affected platform. Check that the post is no longer live on the salon profile. For a paused upload, leave **Reuse photos & caption** selected. Confirm the post is no longer live and click **Reopen draft**. This keeps media selections, services and caption while clearing the previous upload and approval. If the app recorded a possible or completed publication, reopening a draft is the only restart option.
- **Start from the beginning.** For drafts, approved posts and uploads paused before submission, use **Start over** to restore excluded filenames and clear selections, services, caption edits, permission and approval. When the other platform has an approved, active or published post, **Reset draft** keeps shared media and filenames intact.

Both options keep your files, activity history, salon settings and other appointments. Discard any open Chrome draft for that job before uploading again. Confirm client permission, approve the post and start a new upload. Redo is unavailable while an upload is running. If the post is still live, edit it on the original platform.

## Scope and next milestones

Implemented: oldest-first local queue, image/video previews, include/exclude/undo, durable decisions, caption editing, approval, Chrome pairing, supervised Instagram, Facebook Page and TikTok Studio workflows, progress/activity log, manual publication confirmation, restart recovery, and duplicate-submission guards.

You can review and approve later appointments in advance. Finish or skip the oldest folder before starting the next upload. The app never starts an upload when it advances the queue.

The app has service-specific caption templates and up to five relevant tags. Setup includes separate phone, address, branded-tag and local-tag fields. Existing phone numbers entered as the booking call to action migrate to the phone field automatically. If you leave the street address blank, the app uses the saved locality. Copying or generating text does not change live posts. See [the caption guide](marketing/CONTENT-STRATEGY.md) and [a sample makeup caption](marketing/Client%20001%20-%20caption.txt).

Automatic video rendering, slideshows and timed uploads are outside this version.

Local state and pairing data are in `.local/`. Keep that directory when restarting so the app remembers which posts may already have been submitted. Do not delete state to retry a failed post. Moving a folder preserves its files and the deselection prefixes.

## Checks

```powershell
npm.cmd test
npm.cmd run test:instagram-ui
npm.cmd run test:facebook-ui
npm.cmd run test:tiktok-ui
npm.cmd run build
npm.cmd run smoke
```

Tests cover named-date ordering, leap dates, rename/undo preservation, collision protection, path boundaries, upload restrictions, copy-in-progress checks, restart recovery, persistence, account mismatch, separate platform approvals, live-link validation and acknowledgement before publication. The Instagram UI checks exercise a local composer in a hidden Chromium window, including caption replacement, resizing during review and a single Share activation. The Facebook UI checks use a local Page fixture to verify author checks, file selection, caption persistence, direct Post and Post settings. The TikTok UI check covers Home and profile discovery, owner verification, the photo editor redirect, three files, a multiline description, random For You sound selection, draft recovery, promotional disclosure and a single acknowledged Post click. Smoke opens the built Electron renderer with Node access disabled and tests switching platforms, approval, reset, manual completion, automatic moves and queue advancement. These checks use synthetic appointments and never submit real posts.
