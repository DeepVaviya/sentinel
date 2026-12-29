import { readFile, readdir, stat } from 'node:fs/promises';

export async function checkArtifacts(root = new URL('../../', import.meta.url)) {
  for (const name of ['backend/dist/server.js', 'frontend/dist/index.html', 'ml/models/model.json']) {
    const file = await stat(new URL(name, root)).catch(() => null);
    if (!file?.isFile() || !file.size) throw new Error('Missing or empty release file: ' + name);
  }
  const frontend = new URL('frontend/dist/', root);
  const files = await readdir(frontend, { recursive: true });
  if (files.some((name) => /\.map$|(^|[/\\])\.env($|\.)/i.test(name))) {
    throw new Error('Remove source maps and environment files from the public frontend build.');
  }
  const html = await readFile(new URL('index.html', frontend), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="\/?(assets\/[^"?]+)"/g)].map((match) => match[1]);
  const paths = new Set(files.map((file) => file.replaceAll('\\', '/')));
  if (!assets.some((file) => file.endsWith('.js')) || assets.some((file) => !paths.has(file))) {
    throw new Error('The frontend entry point is missing its compiled assets.');
  }
}
