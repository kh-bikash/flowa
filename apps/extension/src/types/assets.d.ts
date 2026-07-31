/**
 * esbuild turns a `.css` import into a side-effecting emit of a sibling stylesheet.
 * TypeScript has no built-in knowledge of that, so declare the module shape.
 */
declare module '*.css';
