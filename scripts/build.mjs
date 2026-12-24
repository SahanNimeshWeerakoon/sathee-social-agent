import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
await build({ entryPoints: ['src/main.ts'], outfile: 'dist/main.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'], sourcemap: true });
await build({ entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
await mkdir('dist/ui', { recursive: true });
await build({ entryPoints: ['src/ui/App.tsx'], outfile: 'dist/ui/app.js', bundle: true, platform: 'browser', jsx: 'automatic', target: 'chrome140', minify: true, sourcemap: true, define: { 'process.env.NODE_ENV': '"production"' } });
const html = (await readFile('src/ui/index.html', 'utf8')).replace('<script type="module" src="./App.tsx"></script>', '<link rel="stylesheet" href="./app.css"><script type="module" src="./app.js"></script>');
await writeFile('dist/ui/index.html', html);
