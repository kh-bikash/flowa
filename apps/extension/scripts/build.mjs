import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { context } from 'esbuild';

import { renderIcons } from './icons.mjs';

const watch = process.argv.includes('--watch');
const outdir = 'dist';

await rm(outdir, { recursive: true, force: true });
await mkdir(`${outdir}/icons`, { recursive: true });

// manifest.json, popup.html, options.html — copied verbatim so the manifest stays
// the single source of truth for entry-point filenames.
await cp('public', outdir, { recursive: true });

for (const { size, bytes } of renderIcons()) {
  await writeFile(`${outdir}/icons/icon-${size}.png`, bytes);
}

const ctx = await context({
  entryPoints: {
    background: 'src/background/index.ts',
    // The CSS each page imports is emitted alongside as popup.css / options.css,
    // which is what the HTML links to.
    popup: 'src/popup/main.ts',
    options: 'src/options/main.ts',
  },
  outdir,
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  platform: 'browser',
  // Inline source maps: an extension is loaded from disk, and a separate .map
  // file is one more thing to keep in step with the bundle.
  sourcemap: 'inline',
  // MV3's default CSP forbids eval and remote script, so everything must be
  // bundled in. No `define` of process.env either — nothing here reads it.
  logLevel: 'info',
});

if (watch) {
  await ctx.watch();
  console.log('watching for changes — load apps/extension/dist as an unpacked extension');
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
