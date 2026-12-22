/**
 * Verifica el build antes de empaquetar:
 *  1. Ningún valor de los archivos .env locales quedó embebido en dist/.
 *  2. El código no accede a import.meta.env ni a process.env (la config debe ser explícita).
 *  3. No hay objetos literales de variables VITE_* (lo que hace Vite al reemplazar import.meta.env).
 *  4. index.js y server.js no importan React; existen todos los entry points y sus tipos.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const distPath = join(root, 'dist');

if (!existsSync(distPath)) {
  console.error('check:dist -> no existe dist/. Ejecutá "npm run build" primero.');
  process.exit(1);
}

/** Quita comentarios para no dar falsos positivos con la documentación JSDoc. */
function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}])\/\/.*$/gm, '$1');
}

/** Valores de los .env locales (los que nunca deben terminar en el paquete). */
function readLocalEnvValues() {
  const values = new Set();
  for (const file of readdirSync(root)) {
    if (!file.startsWith('.env') || file === '.env.example') continue;
    const content = readFileSync(join(root, file), 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const value = match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value.length >= 6) values.add(value);
    }
  }
  return values;
}

/** Código fuente concatenado: un valor que ya está escrito en src/ (p. ej. el scope por defecto) no es una fuga. */
function readSources(dir) {
  let all = '';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) all += readSources(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) all += readFileSync(full, 'utf8');
  }
  return all;
}

const sources = readSources(join(root, 'src'));
const envValues = new Set([...readLocalEnvValues()].filter((value) => !sources.includes(value)));
const forbidden = [
  { pattern: /import\.meta\.env/, reason: 'usa import.meta.env' },
  { pattern: /process\.env/, reason: 'usa process.env' },
  { pattern: /\bVITE_[A-Z0-9_]+["']?\s*:\s*["']/, reason: 'contiene un objeto literal de variables VITE_* (.env embebido)' },
];
const reactFree = new Set(['index.js', 'server.js']);
const errors = [];

for (const file of readdirSync(distPath)) {
  if (!file.endsWith('.js')) continue;
  const raw = readFileSync(join(distPath, file), 'utf8');
  const code = stripComments(raw);

  for (const { pattern, reason } of forbidden) {
    if (pattern.test(code)) errors.push(`${file}: ${reason}`);
  }
  for (const value of envValues) {
    if (raw.includes(value)) errors.push(`${file}: contiene un valor de un archivo .env local`);
  }
  if (reactFree.has(file) && /from\s*["']react(?:\/jsx-runtime|-dom)?["']/.test(code)) {
    errors.push(`${file}: importa React (solo dist/react.js puede hacerlo)`);
  }
}

for (const entry of ['index', 'react', 'server']) {
  if (!existsSync(join(distPath, `${entry}.js`))) errors.push(`falta dist/${entry}.js`);
  if (!existsSync(join(distPath, 'types', `${entry}.d.ts`))) errors.push(`falta dist/types/${entry}.d.ts`);
}

if (errors.length > 0) {
  console.error('check:dist FALLÓ:\n' + [...new Set(errors)].map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

console.log(
  `check:dist OK: ${envValues.size} valores de .env locales verificados, sin acceso a variables de entorno ni React en index/server.`
);
