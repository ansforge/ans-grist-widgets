#!/usr/bin/env node
// Préparation de la publication (GitHub Pages) d'un widget :
//   1. minifie assets/carte-france.js → assets/carte-france.min.js (terser) ;
//   2. calcule son empreinte SRI (sha384) ;
//   3. réécrit index.html pour charger la version minifiée avec son attribut integrity.
//
// Le dépôt garde la source lisible : index.html y charge assets/carte-france.js (développement local).
// Ce script n'est lancé qu'en intégration continue, sur la copie de travail du workflow pages.yml
// (il modifie index.html : ne pas commiter le résultat).
//
// Usage : node tools/build.mjs [dossier du widget]   (défaut : carte-france)

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify } from 'terser';

/**
 * Minifie le code du widget. Les noms globaux sont conservés (toplevel: false) : les gestionnaires
 * inline de la page (onclick="setMode('unique')", html`… onclick="toggleCat(…)"`) les appellent par leur nom.
 * @param {string} code
 * @returns {Promise<string>}
 */
export async function minifyWidget(code) {
  const out = await minify(code, {
    ecma: 2022,
    toplevel: false,
    compress: { passes: 2, toplevel: false },
    mangle: { toplevel: false },
    format: { comments: false, ascii_only: false },
  });
  if (!out.code) throw new Error('minification vide');
  return out.code;
}

/** Empreinte SRI d'un contenu (format de l'attribut integrity). */
export const sri = (buf) => `sha384-${createHash('sha384').update(buf).digest('base64')}`;

/**
 * Remplace la balise de la source par la version minifiée avec son empreinte.
 * Échoue si la balise attendue est absente ou présente plusieurs fois.
 */
export function rewriteHtml(htmlText, srcName, minName, integrity) {
  const tag = new RegExp(`<script src="assets/${srcName.replace(/\./g, '\\.')}"></script>`, 'g');
  const n = (htmlText.match(tag) || []).length;
  if (n !== 1) throw new Error(`balise <script src="assets/${srcName}"></script> trouvée ${n} fois (1 attendue)`);
  return htmlText.replace(tag, `<script src="assets/${minName}" integrity="${integrity}"></script>`);
}

/**
 * Noms appelés par les gestionnaires inline (onclick="nom(…)") de la page et du script :
 * ils doivent rester des noms globaux après minification.
 */
export function inlineHandlerNames(...texts) {
  const names = new Set();
  const re = /\bon[a-z]+="\s*(?:if\([^)]*\)\s*)?([A-Za-z_$][\w$]*)\s*\(/g;
  for (const t of texts) for (let m; (m = re.exec(t));) names.add(m[1]);
  return [...names];
}

/**
 * Noms appelés par les gestionnaires inline de la page et des gabarits du code minifié (sans commentaires,
 * qui peuvent citer des exemples) mais non déclarés globalement dans le code minifié.
 */
export function missingHandlers(htmlText, min) {
  const declared = (n) => new RegExp(`(?:function\\s+${n}\\s*\\(|(?:^|[,;{}\\s])${n}\\s*=)`).test(min);
  return inlineHandlerNames(htmlText, min).filter((n) => !declared(n));
}

async function main(dir = 'carte-france') {
  const srcName = `${dir}.js`, minName = `${dir}.min.js`;
  const srcPath = join(dir, 'assets', srcName), minPath = join(dir, 'assets', minName), htmlPath = join(dir, 'index.html');
  const code = readFileSync(srcPath, 'utf8');
  const htmlText = readFileSync(htmlPath, 'utf8');

  const min = await minifyWidget(code);
  // Garde-fou : chaque fonction appelée depuis un gestionnaire inline existe toujours sous son nom
  const lost = missingHandlers(htmlText, min);
  if (lost.length) throw new Error(`noms appelés par des gestionnaires inline absents du code minifié : ${lost.join(', ')}`);

  const buf = Buffer.from(min, 'utf8');
  writeFileSync(minPath, buf);
  const integrity = sri(buf);
  writeFileSync(htmlPath, rewriteHtml(htmlText, srcName, minName, integrity), 'utf8');
  const kb = (n) => `${(n / 1024).toFixed(1)} Ko`;
  console.log(`✓ ${minPath} : ${kb(Buffer.byteLength(code))} → ${kb(buf.length)}`);
  console.log(`✓ ${htmlPath} charge ${minName} (${integrity})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv[2]).catch((e) => { console.error(`✗ ${e.message}`); process.exitCode = 1; });
}
