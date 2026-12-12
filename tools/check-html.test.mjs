// Tests du contrôle tools/check-html.mjs — node --test tools/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSource, inlineScripts, checkPage, inlineHandlers } from './check-html.mjs';

const rules = (code) => checkSource(code).map((i) => i.rule);

test('code conforme : aucune violation', () => {
  const ok = `
    setHtml(el, html\`<span class="dn" title="\${d.nom}">\${d.nom}</span>\`);
    setHtml(el, html\`<input \${d.visible && 'checked'} data-change="toggleVis" data-args="\${args(d.code)}" data-arg="checked">\`);
    setHtml(el, html\`<div class="cdot\${on && ' on'}" data-click="f" data-args="\${args(a, b)}">\${list}</div>\`);
    setHtml(el, html\`<input \${c ? 'checked' : ''}>\`);
    el.textContent = 'Texte sans balise';
    const label = \`dlabel mini\`;
    function setHtml(el, h) { el.innerHTML = h.s; }
  `;
  assert.deepEqual(checkSource(ok), []);
});

test('R1 : gabarit HTML sans html``', () => {
  assert.deepEqual(rules('const a = `<b>${x}</b>`;'), ['R1']);
});

test('R2 : chaîne littérale contenant du HTML', () => {
  assert.deepEqual(rules(`const a = '<b>' + x + '</b>';`), ['R2', 'R2']);
});

test('R3 : écriture directe dans le DOM hors de setHtml', () => {
  assert.deepEqual(rules('el.innerHTML = x;'), ['R3']);
  assert.deepEqual(rules('el.outerHTML = x;'), ['R3']);
  assert.deepEqual(rules(`el['innerHTML'] = x;`), ['R3']);
  assert.deepEqual(rules('el.insertAdjacentHTML("beforeend", x);'), ['R3']);
  assert.deepEqual(rules('document.write(x);'), ['R3']);
  assert.deepEqual(rules('function autre(el, h) { el.innerHTML = h; }'), ['R3']);
});

test('R4 : gestionnaire inline interdit dans un gabarit (CSP sans unsafe-inline)', () => {
  assert.deepEqual(rules('html`<div onclick="f(\'${d.code}\')"></div>`;'), ['R4']);
  assert.deepEqual(rules('html`<div class="a" onclick="g()"></div>`;'), ['R4']);
  assert.deepEqual(rules('html`<img src="x.png" onerror="g()">`;'), ['R4']);
  assert.deepEqual(rules('html`<div data-click="g" data-args="${args(a)}" title="onclick=x"></div>`;'), []);
});

test('détection des gestionnaires inline, attribut par attribut', () => {
  const names = (t) => inlineHandlers(t).map((h) => h.name);
  assert.deepEqual(names('<button onclick="x">'), ['onclick']);
  assert.deepEqual(names('<IMG SRC=x ONERROR=alert(1)>'), ['ONERROR']);                 // casse ignorée
  assert.deepEqual(names('<p title="a > b" onclick="f()">'), ['onclick']);               // > dans une valeur
  assert.deepEqual(names('<p title=\'x\' onload = 1>'), ['onload']);                     // espaces autour de =
  assert.deepEqual(names('<p data-onclick="x" title="onclick=1" value=onclick>'), []);   // pas des gestionnaires
  assert.deepEqual(names('<p b= onclick=1>'), []);                                       // valeur sans guillemets de b
  assert.deepEqual(names('<p onclick><p on=1>'), []);                                    // sans valeur ; « on » seul
  assert.deepEqual(names('<p onclick-x=1 onerror=2>'), ['onerror']);
  assert.deepEqual(inlineHandlers('ab\n<i onclick=1>').map((h) => h.index), [3]);       // position de la balise
});

test('R8 : page avec CSP stricte, sans gestionnaire ni script inline', () => {
  const csp = (src) => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${src}; style-src 'self' 'unsafe-inline'">`;
  const ok = `<html><head>${csp("'self' 'unsafe-eval'")}<!-- exemple : onclick="f()" --></head><body><button data-click="f">x</button><script src="a.js"></script></body></html>`;
  assert.deepEqual(checkPage(ok), []);
  assert.deepEqual(checkPage(ok.replace("'unsafe-eval'", "'unsafe-inline'")).map((i) => i.rule), ['R8']);
  assert.deepEqual(checkPage(ok.replace('data-click="f"', 'onclick="f()"')).map((i) => i.message.includes('onclick')), [true]);
  assert.deepEqual(checkPage(ok.replace('</body>', '<script>f()</script></body>')).map((i) => i.rule), ['R8']);
  assert.deepEqual(checkPage('<html><body></body></html>').map((i) => i.rule), ['R8']);
});

test('R5 : attribut sans guillemets ou URL dynamique', () => {
  assert.deepEqual(rules('html`<div class=${x}></div>`;'), ['R5']);
  assert.deepEqual(rules('html`<a href="${url}">lien</a>`;'), ['R5']);
});

test('R6 : valeur dynamique à la place d\'un attribut', () => {
  assert.deepEqual(rules('html`<input ${attrs}>`;'), ['R6']);
  assert.deepEqual(rules('html`<input ${ok && name}>`;'), ['R6']);
});

test('R7 : valeur dans <script> ou <style>', () => {
  assert.deepEqual(rules('html`<style>.a{color:${c}}</style>`;'), ['R7']);
  assert.deepEqual(rules('html`<script>var a=${x}</script>`;'), ['R7']);
  assert.deepEqual(rules('html`<style>.a{}</style><b>${x}</b>`;'), []);
});

test('contexte : un > dans une valeur d\'attribut ne ferme pas la balise', () => {
  assert.deepEqual(rules('html`<div title="a > b" onclick="f(${x})"></div>`;'), ['R4']);
});

test('extraction des scripts inline avec numéros de ligne', () => {
  const doc = '<html>\n<script src="a.js"></script>\n<script>\nel.innerHTML = x;\n</script>\n</html>';
  const [s] = inlineScripts(doc);
  assert.equal(inlineScripts(doc).length, 1);
  assert.equal(checkSource(s.code, { lineOffset: s.lineOffset })[0].line, 4);
});
