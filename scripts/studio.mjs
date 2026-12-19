import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
for (const [entry, css, html, output] of [
  ['main', 'style', 'index', 'studio'],
  ['evaluation', 'evaluation', 'evaluation', 'evaluation'],
]) {
  const script = await build({
    entryPoints: ['studio/' + entry + '.mjs'],
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    bundle: true,
    minify: true,
    write: false,
  });
  const style = await readFile('studio/' + css + '.css', 'utf8');
  const template = await readFile('studio/' + html + '.html', 'utf8');
  await mkdir('dist', { recursive: true });
  await writeFile(
    'dist/' + output + '.html',
    template
      .replace('/*STYLE*/', () => style)
      .replace('/*SCRIPT*/', () => script.outputFiles[0].text.replaceAll('</script', '<\\/script')),
  );
}
