# TabMigrate UI and Repository Refresh Implementation Plan

> **For Codex:** Implement this plan task-by-task and verify after each task.

**Goal:** Refresh the TabMigrate interface and simplify the public repository without changing the existing conversion contracts.

**Architecture:** Keep the static, dependency-free deployment model. Move browser UI code into `src/app.js` and `src/styles.css`; leave the normalized model and format adapters as the stable conversion layer.

**Tech Stack:** HTML, CSS, browser JavaScript, Node.js smoke tests, GitHub Actions.

---

### Task 1: Extract the browser UI stylesheet

**Files:**
- Create: `src/styles.css`
- Modify: `index.html`

**Steps:**

1. Move the page styles into `src/styles.css`.
2. Use the approved light workbench palette, compact upload area, responsive conversion grid, visible focus states, and mobile single-column layout.
3. Link the stylesheet from `index.html`.
4. Remove the old inline `<style>` block.

**Validation:**

Run `git diff --check`. Expected: no whitespace errors.

### Task 2: Extract and refine browser behavior

**Files:**
- Create: `src/app.js`
- Modify: `index.html`

**Steps:**

1. Move the existing file handling and conversion event code into `src/app.js`.
2. Preserve metadata validation, source detection, conversion statistics, downloads, and error handling.
3. Add the source/target swap control.
4. Keep the conversion button disabled until a main backup file is selected.
5. Use accessible labels, status announcements, and button titles.

**Validation:**

Run `npm run verify`. Expected: all syntax and smoke tests pass.

### Task 3: Simplify the HTML shell

**Files:**
- Modify: `index.html`

**Steps:**

1. Replace the large centered drop-zone page with the approved workbench structure.
2. Keep the existing format scripts and load `src/app.js` after them.
3. Keep the public GitHub link small and secondary.
4. Remove emoji-heavy decorative copy and Cloudflare/deployment wording from the app UI.

**Validation:**

Serve the repository with `python -m http.server 8080` and check desktop and narrow viewport layout in a browser.

### Task 4: Simplify public repository files

**Files:**
- Modify: `README.md`
- Delete: `src/formats/index.js`
- Delete: `CODE_OF_CONDUCT.md`
- Delete: `SECURITY.md`
- Delete: `CONTRIBUTING.md`
- Delete: `wrangler.toml`

**Steps:**

1. Rewrite README around the user workflow and supported formats.
2. Keep privacy, metadata preservation, testing, and minimal contribution instructions.
3. Remove deployment setup that belongs in the hosting dashboard.
4. Remove the unused format registry stub and unnecessary policy files.

**Validation:**

Run `rg` to confirm deleted deployment and registry references are gone, then run `npm run verify`.

### Task 5: Verify, review, and publish

**Files:**
- Modify: none unless verification finds an issue.

**Steps:**

1. Run `npm run verify`.
2. Run `git diff --check`.
3. Start a local static server and inspect the UI at desktop and mobile widths.
4. Review the final diff for unrelated changes or secret material.
5. Commit and push to `main`.

**Expected result:**

- Existing conversion smoke tests remain green.
- The public page is a compact local conversion tool.
- The repository is smaller and easier to understand.
