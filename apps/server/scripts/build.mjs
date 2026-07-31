import { build } from 'esbuild';

/**
 * Bundle the server to a single file. Bundling (rather than `tsc` emit) is what
 * lets @lucid/shared stay a source-only workspace package — esbuild inlines its
 * TypeScript directly.
 *
 * `pg` is left external because it loads optional native/dynamic bindings that
 * do not survive bundling.
 */
await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'dist/index.js',
  sourcemap: true,
  minify: false,
  external: ['pg', 'pg-native'],
  // ESM output needs these shims for any dependency still reaching for CJS globals.
  banner: {
    js: [
      "import { createRequire as __lucidCreateRequire } from 'node:module';",
      'const require = __lucidCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'info',
});
