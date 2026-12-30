# localStorage Debug

A zero-dependency, mobile- and desktop-friendly page for inspecting, exporting, importing, and editing browser `localStorage`.

Live page: **https://kssilveira.github.io/localstorage-debug/**

## Why this works across GitHub Pages apps

Browsers scope `localStorage` by **origin** (scheme + host + port), not by URL path. Because all GitHub Pages project sites under this account share the origin `https://kssilveira.github.io`, this page can read and write the full `localStorage` used by `liftlog`, `math-leaderboard`, `chronociv`, and any other `kssilveira.github.io/*` app.

Everything runs 100% locally in your browser with no external scripts, network requests, or analytics.

## Android → Desktop debug workflow

1. Open `https://kssilveira.github.io/localstorage-debug/` on your Android device.
2. In **Export**, choose **All keys** (or select specific keys) and tap **Download JSON**, **Share**, or **Copy JSON**.
3. Transfer the exported `.json` file (or pasted JSON) to your desktop.
4. Open `https://kssilveira.github.io/localstorage-debug/` on desktop (or run locally via `./serve.sh`).
5. Drop/select the file or paste the JSON under **Import**, pick a mode (**Merge overwrite**, **Merge keep existing**, or **Replace all**), review the diff preview, and click **Apply Import**.
6. Inspect, filter, sort, pretty-print, edit, or delete individual keys. Use **Undo Last Change** in the header if you want to revert an in-session change.

## Local development

```bash
./serve.sh        # serves on http://localhost:8080
./serve.sh 9000   # optional custom port
```

## Tests

```bash
node --test tests/storage-utils.test.js
```
