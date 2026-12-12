// Tests de tools/build.mjs — node --test tools/build.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { minifyWidget, sri, rewriteHtml, actionNames, whitelistedActions, missingHandlers } from './build.mjs';
import { scriptsOf } from './check-html.mjs';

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
});

test('actions déclarées par la page et les gabarits', () => {
  const names = actionNames(`<button data-click="setMode" data-args='["unique"]'></button><input data-keydown="addCat">`,
    'html`<div data-change="toggleCat" data-args="${args(c)}"></div>`');
  assert.deepEqual(names.sort(), ['addCat', 'setMode', 'toggleCat']);
});

test('liste blanche ACTIONS lue dans le code (source et minifié)', async () => {
  const code = 'function a(){} function b(){} const ACTIONS={a, b, "c-d": a}; const AUTRE={x:1};';
  assert.deepEqual([...whitelistedActions(code)].sort(), ['a', 'b', 'c-d']);
  assert.deepEqual([...whitelistedActions(await minifyWidget(code))].sort(), ['a', 'b', 'c-d']);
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