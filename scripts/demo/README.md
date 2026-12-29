# Demo media

Regenerates `assets/demo.mp4`, `assets/demo.gif`, `assets/og-preview.png` and the copies in `website/`.

Needs `ffmpeg` on PATH. From the repository root:

```sh
npm ci && npx playwright install chromium
node scripts/demo/record.mjs
```

The script serves `website/` on port 19005 and works through the real page in Chromium. The pointer and the caption bar
are added for the recording. The token at the end is the example from GitHub's documentation, not a real one.
