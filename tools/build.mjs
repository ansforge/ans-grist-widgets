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
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify } from 'terser';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

/**
 * Minifie le code du widget. Les noms globaux sont conservés (toplevel: false) : la liste blanche ACTIONS
 * et les sondes de test les désignent par leur nom.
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
  // Recherche de texte exacte (pas de regex : rien à échapper dans le nom du fichier)
  const tag = `<script src="assets/${srcName}"></script>`;
  const n = htmlText.split(tag).length - 1;
  if (n !== 1) throw new Error(`balise ${tag} trouvée ${n} fois (1 attendue)`);
  // Remplacement par fonction : un « $ » éventuel dans le texte inséré n'est pas interprété
  return htmlText.replace(tag, () => `<script src="assets/${minName}" integrity="${integrity}"></script>`);
}

/**
 * Actions déclarées par la page et les gabarits du script : data-click="nom", data-change="nom"…
 * (voir « Actions de l'interface » dans le code des widgets).
 */
export function actionNames(...texts) {
  const names = new Set();
  const re = /\bdata-(?:click|change|input|keydown)="([A-Za-z_$][\w$]*)"/g;
  for (const t of texts) for (let m; (m = re.exec(t));) names.add(m[1]);
  return [...names];
}

/** Clés de l'objet littéral `const ACTIONS = {…}` (liste blanche des actions) d'un code JavaScript. */
export function whitelistedActions(code) {
  const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  const keys = new Set();
  walk.simple(ast, {
    VariableDeclarator(n) {
      if (n.id.type === 'Identifier' && n.id.name === 'ACTIONS' && n.init?.type === 'ObjectExpression') {
        for (const p of n.init.properties) if (p.type === 'Property') keys.add(p.key.name ?? p.key.value);
      }
    },
  });
  return keys;
}

/**
 * Actions utilisées par la page et les gabarits du code minifié (sans commentaires, qui peuvent citer
 * des exemples) mais absentes de la liste blanche ACTIONS : leur clic ne ferait rien.
 */
export function missingHandlers(htmlText, min) {
  const allowed = whitelistedActions(min);
  return actionNames(htmlText, min).filter((n) => !allowed.has(n));
}

/**
 * Dossier d'un widget à partir de l'argument de la ligne de commande.
 * Seul un nom simple est accepté (carte-france, export-csv…) : pas de chemin, pas de « .. »,
 * pour que l'outil ne lise ni n'écrive jamais en dehors du dossier courant (racine du dépôt).
 */
export function widgetDir(name, root = process.cwd()) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(`nom de widget invalide : ${JSON.stringify(name)} (lettres minuscules, chiffres et tirets uniquement)`);
  }
  const dir = resolve(root, name);
  if (relative(root, dir) !== name) throw new Error(`le widget ${name} doit être un dossier de ${root}`);
  return dir;
}

async function main(name = 'carte-france') {
  const dir = widgetDir(name);
  const srcName = `${name}.js`, minName = `${name}.min.js`;
  const srcPath = join(dir, 'assets', srcName), minPath = join(dir, 'assets', minName), htmlPath = join(dir, 'index.html');
  const code = readFileSync(srcPath, 'utf8');
  const htmlText = readFileSync(htmlPath, 'utf8');

  const min = await minifyWidget(code);
  // Garde-fou : chaque action de la page (data-click…) figure dans la liste blanche ACTIONS du code minifié
  const lost = missingHandlers(htmlText, min);
  if (lost.length) throw new Error(`actions de la page absentes de la liste blanche ACTIONS : ${lost.join(', ')}`);

  const buf = Buffer.from(min, 'utf8');
  writeFileSync(minPath, buf);
  const integrity = sri(buf);
  writeFileSync(htmlPath, rewriteHtml(htmlText, srcName, minName, integrity), 'utf8');
  const kb = (n) => `${(n / 1024).toFixed(1)} Ko`;
  console.log(`✓ ${join(name, 'assets', minName)} : ${kb(Buffer.byteLength(code))} → ${kb(buf.length)}`);
  console.log(`✓ ${join(name, 'index.html')} charge ${minName} (${integrity})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv[2]).catch((e) => { console.error(`✗ ${e.message}`); process.exitCode = 1; });
}
