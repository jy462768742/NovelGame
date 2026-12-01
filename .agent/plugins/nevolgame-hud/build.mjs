import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// 1. Build self-contained MCP Server (Node ESM, zero external node_modules at runtime)
await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'server.ts')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  minify: true,
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  sourcemap: false,
});

// 2. Build self-contained single-file HTML for MCP App UI
const uiResult = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'ui', 'app.ts')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
});

const jsBundle = uiResult.outputFiles[0].text;
const cssRaw = fs.readFileSync(path.join(__dirname, 'src', 'ui', 'styles.css'), 'utf8');
const htmlTemplate = fs.readFileSync(path.join(__dirname, 'src', 'ui', 'index.html'), 'utf8');

const finalHtml = htmlTemplate
  .replace('/* __INLINE_CSS__ */', () => cssRaw)
  .replace('/* __INLINE_JS__ */', () => jsBundle);

const outHtmlPath = path.join(distDir, 'app.html');
fs.writeFileSync(outHtmlPath, finalHtml, 'utf8');

const bytes = Buffer.byteLength(finalHtml, 'utf8');
console.log(`Built dist/server.mjs and dist/app.html (${(bytes / 1024).toFixed(1)} KB)`);
