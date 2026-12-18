import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const script = await build({
  entryPoints: ['studio/main.mjs'],
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  bundle: true,
  minify: true,
  write: false,
});
const css = await readFile('studio/style.css', 'utf8');
const html = await readFile('studio/index.html', 'utf8');
await mkdir('dist', { recursive: true });
await writeFile(
  'dist/studio.html',
  html
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => script.outputFiles[0].text.replaceAll('</script', '<\\/script')),
);
