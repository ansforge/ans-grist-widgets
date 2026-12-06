// Tests de tools/build.mjs — node --test tools/build.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { minifyWidget, sri, rewriteHtml, inlineHandlerNames, missingHandlers } from './build.mjs';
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

test('noms appelés par les gestionnaires inline', () => {
  const names = inlineHandlerNames(`<button onclick="setMode('unique')"></button><input onkeydown="if(event.key==='Enter')addCat()">`,
    'html`<div onclick="toggleCat(${js(c)})"></div>`');
  assert.deepEqual(names.sort(), ['addCat', 'setMode', 'toggleCat']);
});

test('check-html : un .js est contrôlé en entier, un .html par ses scripts inline', () => {
  assert.deepEqual(scriptsOf('a.js', 'x()'), [{ code: 'x()', lineOffset: 0 }]);
  assert.equal(scriptsOf('a.html', '<p>x</p>').length, 0);
});

test('widget réel : minifiable et tous ses gestionnaires inline résolus', async () => {
  const code = readFileSync('carte-france/assets/carte-france.js', 'utf8');
  const page = readFileSync('carte-france/index.html', 'utf8');
  const min = await minifyWidget(code);
  const names = inlineHandlerNames(page, min);
  assert.ok(names.includes('setMode') && names.includes('toggleDeptCat') && names.includes('saveCatEdit'), `noms détectés : ${names.join(', ')}`);
  assert.deepEqual(missingHandlers(page, min), []);
});

test('garde-fou : un nom appelé mais absent du code est signalé', () => {
  assert.deepEqual(missingHandlers('<button onclick="absente()"></button>', 'function presente(){}'), ['absente']);
  assert.deepEqual(missingHandlers('<button onclick="presente()"></button>', 'function presente(){}'), []);
});
