// Tests de tools/build.mjs — node --test tools/build.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { minifyWidget, sri, rewriteHtml, actionNames, whitelistedActions, missingHandlers, widgetDir } from './build.mjs';
import { join, resolve } from 'node:path';
import { scriptsOf } from './check-html.mjs';

const byText = (a, b) => a.localeCompare(b);

test('minification : les noms globaux restent appelables (gestionnaires inline)', async () => {
  const code = `'use strict';
    const APP = { mode: 'categorie' };
    function setMode(m) { APP.mode = m; return helperInterne(m); }
    function helperInterne(valeurLongue) { return valeurLongue.toUpperCase(); }
    const html = (s) => s.join('');`;
  const min = await minifyWidget(code);
  assert.ok(min.length < code.length);
  const ctx = {};
  vm.runInNewContext(min + ';globalThis.r=setMode("unique");globalThis.m=APP.mode;globalThis.h=typeof html;', ctx);
  assert.equal(ctx.r, 'UNIQUE');
  assert.equal(ctx.m, 'unique');
  assert.equal(ctx.h, 'function');
});

test('minification : les gabarits html`…` sont conservés', async () => {
  const min = await minifyWidget('function f(x){return html`<b title="${x}">${x}</b>`;}');
  assert.match(min, /html`<b title="\$\{\w+\}">\$\{\w+\}<\/b>`/);
});

test('empreinte SRI sha384 en base64', () => {
  const expected = 'sha384-' + createHash('sha384').update('abc').digest('base64');
  assert.equal(sri(Buffer.from('abc')), expected);
});

test('réécriture de index.html : balise remplacée une seule fois', () => {
  const page = '<body>\n<script src="assets/carte-france.js"></script>\n</body>';
  assert.equal(rewriteHtml(page, 'carte-france.js', 'carte-france.min.js', 'sha384-X'),
    '<body>\n<script src="assets/carte-france.min.js" integrity="sha384-X"></script>\n</body>');
  assert.throws(() => rewriteHtml('<body></body>', 'carte-france.js', 'carte-france.min.js', 'sha384-X'), /0 fois/);
  assert.throws(() => rewriteHtml(page + page, 'carte-france.js', 'carte-france.min.js', 'sha384-X'), /2 fois/);
  // Nom pris à la lettre : caractères spéciaux de regex sans effet, « . » ne remplace pas n'importe quel caractère
  assert.equal(rewriteHtml('<script src="assets/a+b(1).js"></script>', 'a+b(1).js', 'a.min.js', 'sha384-$&'),
    '<script src="assets/a.min.js" integrity="sha384-$&"></script>');
  assert.throws(() => rewriteHtml('<script src="assets/carte-franceXjs"></script>', 'carte-france.js', 'm.js', 'sha384-X'), /0 fois/);
});

test('actions déclarées par la page et les gabarits', () => {
  const names = actionNames(`<button data-click="setMode" data-args='["unique"]'></button><input data-keydown="addCat">`,
    'html`<div data-change="toggleCat" data-args="${args(c)}"></div>`');
  assert.deepEqual(names.sort(byText), ['addCat', 'setMode', 'toggleCat']);
});

test('liste blanche ACTIONS lue dans le code (source et minifié)', async () => {
  const code = 'function a(){} function b(){} const ACTIONS={a, b, "c-d": a}; const AUTRE={x:1};';
  assert.deepEqual([...whitelistedActions(code)].sort(byText), ['a', 'b', 'c-d']);
  assert.deepEqual([...whitelistedActions(await minifyWidget(code))].sort(byText), ['a', 'b', 'c-d']);
});
test('check-html : un .js est contrôlé en entier, un .html par ses scripts inline', () => {
  assert.deepEqual(scriptsOf('a.js', 'x()'), [{ code: 'x()', lineOffset: 0 }]);
  assert.equal(scriptsOf('a.html', '<p>x</p>').length, 0);
});

for (const w of ['carte-france', 'export-csv']) {
  test(`widget réel ${w} : minifiable et toutes ses actions dans la liste blanche`, async () => {
    const code = readFileSync(`${w}/assets/${w}.js`, 'utf8');
    const page = readFileSync(`${w}/index.html`, 'utf8');
    const min = await minifyWidget(code);
    assert.ok(actionNames(page, min).length > 5, 'actions détectées');
    assert.deepEqual(missingHandlers(page, min), []);
  });
}

test('garde-fou : une action absente de la liste blanche est signalée', () => {
  const code = 'function presente(){} const ACTIONS={presente};';
  assert.deepEqual(missingHandlers('<button data-click="absente"></button>', code), ['absente']);
  assert.deepEqual(missingHandlers('<button data-click="presente"></button>', code), []);
});

test('dossier du widget : nom simple uniquement, jamais en dehors du dossier courant', () => {
  const root = resolve('/depot');
  assert.equal(widgetDir('carte-france', root), join(root, 'carte-france'));
  assert.equal(widgetDir('export-csv', root), join(root, 'export-csv'));
  for (const bad of ['../autre', '..', '.', 'a/b', 'a\\b', '/etc', 'C:\\Windows', 'C:x', 'Carte', '-x', '', ' carte', 'carte\n', undefined, 42]) {
    assert.throws(() => widgetDir(bad, root), /nom de widget invalide/, JSON.stringify(bad));
  }
});
