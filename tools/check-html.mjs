#!/usr/bin/env node
// Contrôle statique de la construction du HTML dans les scripts des widgets (fichiers .js et scripts inline des .html).
// Garantit que toute donnée insérée dans la page passe par le gabarit html`…` (échappement
// automatique) et par setHtml() — voir tools/README.md pour les règles et leur raison d'être.
//
// Usage : node tools/check-html.mjs <fichier.html|fichier.js> [...]
// Code de sortie : 0 si conforme, 1 si au moins une violation, 2 en cas d'erreur d'analyse.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

const TAG_RE = /<\/?[a-zA-Z][\w-]*(?=[\s>/])|<!--/;          // ressemble à une balise HTML
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'srcdoc', 'xlink:href']);
const HTML_SINKS = new Set(['innerHTML', 'outerHTML']);
const HTML_SINK_CALLS = new Set(['insertAdjacentHTML', 'write', 'writeln', 'createContextualFragment']);
const SINK_ALLOWED_IN = 'setHtml';                             // seule fonction autorisée à écrire innerHTML

// Gestionnaires d'événement dans les balises : <button onclick="…">, <img onerror=…>.
// Lecture attribut par attribut (les valeurs entre guillemets peuvent contenir > : title="a > b" onclick="…").
const TAG_START_RE = /<[a-z][\w-]*/gi;                          // début de balise
const ATTR_NAME_RE = /\s+([^\s=>"']+)/y;                        // nom d'attribut
const ATTR_EQ_RE = /\s*=\s*/y;                                  // « = » qui suit le nom
const ATTR_VALUE_RE = /"[^"]*"|'[^']*'|[^\s>"']+/y;             // valeur : "…", '…' ou sans guillemets
const HANDLER_NAME_RE = /^on[a-z]+$/i;

/** Premier gestionnaire on…= de chaque balise : [{ name, index }] (index : début de la balise). */
export function inlineHandlers(text) {
  const out = [];
  for (const tag of text.matchAll(TAG_START_RE)) {
    const name = firstHandler(text, tag.index + tag[0].length);
    if (name) out.push({ name, index: tag.index });
  }
  return out;
}
// Parcourt les attributs à partir de pos ; renvoie le nom du premier gestionnaire, ou null en fin de balise
function firstHandler(text, pos) {
  for (;;) {
    ATTR_NAME_RE.lastIndex = pos;
    const attr = ATTR_NAME_RE.exec(text);
    if (!attr) return null;
    ATTR_EQ_RE.lastIndex = ATTR_NAME_RE.lastIndex;
    const hasEq = ATTR_EQ_RE.test(text);
    if (hasEq && HANDLER_NAME_RE.test(attr[1])) return attr[1];
    pos = ATTR_NAME_RE.lastIndex;
    if (!hasEq) continue;
    ATTR_VALUE_RE.lastIndex = ATTR_EQ_RE.lastIndex;
    if (!ATTR_VALUE_RE.test(text)) return null;            // « = » sans valeur : balise mal formée
    pos = ATTR_VALUE_RE.lastIndex;
  }
}

const isHtmlTag = (n) => n?.type === 'TaggedTemplateExpression' && n.tag.type === 'Identifier' && n.tag.name === 'html';
const propName = (m) => (m.computed ? (m.property.type === 'Literal' ? m.property.value : null) : m.property.name);

// Expression dont la valeur ne peut être qu'une constante littérale (ou rien) :
// 'checked', cond && 'checked', cond ? 'a' : 'b'
function isConstant(n) {
  if (!n) return false;
  if (n.type === 'Literal') return true;
  if (n.type === 'TemplateLiteral') return n.expressions.length === 0;
  if (n.type === 'ConditionalExpression') return isConstant(n.consequent) && isConstant(n.alternate);
  if (n.type === 'LogicalExpression' && n.operator === '&&') return isConstant(n.right);
  return false;
}

// Contexte HTML à la fin d'un préfixe de gabarit (les ${…} précédents y sont remplacés par « x »).
// Petit analyseur à états, suffisant pour les gabarits du widget (pas un parseur HTML complet).
//   text | tag (entre deux attributs) | attr (valeur entre guillemets) | unquoted-attr | rawtext (<script>/<style>)
function htmlContext(prefix) {
  const s = { state: 'text', tagName: '', closing: false, attr: '', quote: '', rawTag: '' };
  let i = 0;
  while (i < prefix.length) i = CONTEXT_STEPS[s.state](s, prefix, i) + 1;
  return (CONTEXT_RESULTS[s.state] ?? CONTEXT_TAG)(s);
}
const isWs = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
const TAG_OPEN_RE = /^<(\/?)([a-zA-Z][\w-]*)/;
// Un pas de l'analyseur par état : lit le caractère prefix[i] (ou plus loin), met à jour s,
// renvoie l'indice du dernier caractère consommé (i - 1 : le caractère sera relu dans le nouvel état)
const CONTEXT_STEPS = {
  text(s, prefix, i) {
    const m = TAG_OPEN_RE.exec(prefix.slice(i, i + 64));
    if (!m) return i;
    s.closing = !!m[1]; s.tagName = m[2].toLowerCase(); s.state = 'between';
    return i + m[0].length - 1;
  },
  rawtext(s, prefix, i) {
    if (prefix.slice(i, i + s.rawTag.length + 2).toLowerCase() !== `</${s.rawTag}`) return i;
    s.closing = true; s.tagName = s.rawTag; s.state = 'between';
    return i + s.rawTag.length + 1;
  },
  between(s, prefix, i) {
    const c = prefix[i];
    if (c === '>') endOfTag(s);
    else if (!isWs(c) && c !== '/') { s.attr = c; s.state = 'name'; }
    return i;
  },
  name(s, prefix, i) {
    const c = prefix[i];
    if (c === '>') { s.state = 'between'; return i - 1; }
    if (c === '=') s.state = 'beforeValue';
    else if (isWs(c)) s.state = 'afterName';
    else s.attr += c;
    return i;
  },
  afterName(s, prefix, i) {
    const c = prefix[i];
    if (c === '>') { s.state = 'between'; return i - 1; }
    if (c === '=') s.state = 'beforeValue';
    else if (!isWs(c)) { s.attr = c; s.state = 'name'; }
    return i;
  },
  beforeValue(s, prefix, i) {
    const c = prefix[i];
    if (c === '"' || c === "'") { s.quote = c; s.state = 'quoted'; }
    else if (!isWs(c)) s.state = 'unquoted';
    return i;
  },
  quoted(s, prefix, i) {
    if (prefix[i] === s.quote) s.state = 'between';
    return i;
  },
  unquoted(s, prefix, i) {
    const c = prefix[i];
    if (c === '>') { s.state = 'between'; return i - 1; }
    if (isWs(c)) s.state = 'between';
    return i;
  },
};
// Fin de balise : contenu brut après <script>/<style> ouvrant, texte sinon
function endOfTag(s) {
  const raw = !s.closing && (s.tagName === 'script' || s.tagName === 'style');
  if (raw) s.rawTag = s.tagName;
  s.state = raw ? 'rawtext' : 'text';
}
// Contexte renvoyé selon l'état final (entre deux attributs, nom d'attribut… : 'tag')
const CONTEXT_TAG = () => ({ kind: 'tag' });
const CONTEXT_RESULTS = {
  rawtext: (s) => ({ kind: 'rawtext', tag: s.rawTag }),
  quoted: (s) => ({ kind: 'attr', name: s.attr.toLowerCase() }),
  beforeValue: () => ({ kind: 'unquoted-attr' }),
  unquoted: () => ({ kind: 'unquoted-attr' }),
  text: () => ({ kind: 'text' }),
};

/**
 * Analyse un code JavaScript et renvoie la liste des violations.
 * @param {string} code
 * @param {{lineOffset?: number}} [opts] décalage de ligne (script inline dans un .html)
 * @returns {{line:number,column:number,rule:string,message:string}[]}
 */
export function checkSource(code, { lineOffset = 0 } = {}) {
  const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  const issues = [];
  const report = (node, rule, message) =>
    issues.push({ line: node.loc.start.line + lineOffset, column: node.loc.start.column + 1, rule, message });
  const enclosingFunctionName = (ancestors) => {
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const a = ancestors[i];
      if (a.type === 'FunctionDeclaration' || a.type === 'FunctionExpression') return a.id?.name ?? null;
    }
    return null;
  };

  walk.fullAncestor(ast, (node, _state, ancestors) => {
    const parent = ancestors[ancestors.length - 2];

    // R1 — gabarit contenant du HTML sans le préfixe html
    if (node.type === 'TemplateLiteral' && !(isHtmlTag(parent) && parent.quasi === node)) {
      if (node.quasis.some((q) => TAG_RE.test(q.value.cooked ?? q.value.raw))) {
        report(node, 'R1', 'Gabarit contenant du HTML : utiliser html`…` (échappement automatique).');
      }
    }

    // R2 — chaîne littérale contenant du HTML
    if (node.type === 'Literal' && typeof node.value === 'string' && TAG_RE.test(node.value)) {
      report(node, 'R2', 'Chaîne contenant du HTML : utiliser html`…`.');
    }

    // R3 — écriture directe dans le DOM en HTML
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression'
        && HTML_SINKS.has(propName(node.left)) && enclosingFunctionName(ancestors) !== SINK_ALLOWED_IN) {
      report(node, 'R3', `Affectation directe à .${propName(node.left)} : utiliser setHtml(element, html\`…\`).`);
    }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression'
        && HTML_SINK_CALLS.has(propName(node.callee))) {
      report(node, 'R3', `Appel à .${propName(node.callee)}() interdit : utiliser setHtml(element, html\`…\`).`);
    }

    // R4 à R7 — contexte de chaque ${…} dans un gabarit html`…`
    if (isHtmlTag(node)) {
      const { quasis, expressions } = node.quasi;
      // R4 — gestionnaire inline (onclick="…") : bloqué par la CSP, utiliser data-click / data-change…
      const [handler] = inlineHandlers(quasis.map((q) => q.value.cooked ?? q.value.raw).join('x'));
      if (handler) report(node, 'R4', `Gestionnaire inline ${handler.name}="…" interdit (CSP sans 'unsafe-inline') : utiliser data-click / data-change / data-input / data-keydown.`);
      let prefix = '';
      expressions.forEach((expr, i) => {
        prefix += (quasis[i].value.cooked ?? quasis[i].value.raw);
        const ctx = htmlContext(prefix);
        if (ctx.kind === 'rawtext') {
          report(expr, 'R7', `Valeur insérée dans <${ctx.tag}> : l'échappement HTML n'y protège pas.`);
        } else if (ctx.kind === 'unquoted-attr') {
          report(expr, 'R5', 'Valeur d\'attribut sans guillemets : entourer de "…".');
        } else if (ctx.kind === 'tag' && !isConstant(expr)) {
          report(expr, 'R6', 'Valeur dynamique à la place d\'un attribut : seule une constante est permise (ex. ${ok && \'checked\'}).');
        } else if (ctx.kind === 'attr' && URL_ATTRS.has(ctx.name) && !isConstant(expr)) {
          report(expr, 'R5', `URL dynamique dans ${ctx.name}="…" interdite (risque javascript:).`);
        }
        prefix += 'x';
      });
    }
  });
  return issues.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** Extrait les scripts inline (sans src) d'un document HTML, avec leur ligne de départ. */
export function inlineScripts(htmlText) {
  const out = [];
  const re = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (let m; (m = re.exec(htmlText));) {
    const start = m.index + m[0].indexOf('>') + 1;
    out.push({ code: m[1], lineOffset: htmlText.slice(0, start).split('\n').length - 1 });
  }
  return out;
}

/**
 * R8 — règles propres aux pages .html :
 *  - une Content-Security-Policy est déclarée, sans 'unsafe-inline' dans script-src ;
 *  - aucun gestionnaire inline (onclick="…") ni script inline : la CSP les bloquerait.
 */
export function checkPage(htmlText) {
  const issues = [];
  const lineOf = (i) => htmlText.slice(0, i).split('\n').length;
  // Commentaires remplacés par des espaces (mêmes positions, donc mêmes numéros de ligne)
  const text = htmlText.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const csp = /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(?:"([^"]*)"|'([^']*)')/i.exec(text);
  if (!csp) issues.push({ line: 1, column: 1, rule: 'R8', message: 'Aucune Content-Security-Policy déclarée (<meta http-equiv="Content-Security-Policy">).' });
  else {
    const scriptSrc = (/(?:^|;)\s*script-src\s+([^;]*)/i.exec(csp[1] ?? csp[2]) || [])[1] ?? '';
    if (/'unsafe-inline'/i.test(scriptSrc)) issues.push({ line: lineOf(csp.index), column: 1, rule: 'R8', message: 'script-src autorise \'unsafe-inline\' : tout script ou gestionnaire injecté s\'exécuterait. Utiliser data-click / data-change….' });
  }
  for (const h of inlineHandlers(text)) {
    issues.push({ line: lineOf(h.index), column: 1, rule: 'R8', message: `Gestionnaire inline ${h.name}="…" bloqué par la CSP : utiliser data-click / data-change / data-input / data-keydown.` });
  }
  for (const s of inlineScripts(text)) {
    if (s.code.trim()) issues.push({ line: s.lineOffset, column: 1, rule: 'R8', message: 'Script inline bloqué par la CSP : le placer dans un fichier assets/*.js.' });
  }
  return issues;
}

/** Code à contrôler d'un fichier : le fichier entier pour un .js / .mjs, ses scripts inline pour un .html. */
export function scriptsOf(file, text) {
  return JS_FILE_RE.test(file) ? [{ code: text, lineOffset: 0 }] : inlineScripts(text);
}
const JS_FILE_RE = /\.m?js$/i;

/**
 * Violations d'un fichier : son code, puis (page .html) les règles de la page.
 * error : erreur d'analyse ; issues contient alors les violations trouvées avant l'erreur.
 */
function fileIssues(file) {
  const text = readFileSync(file, 'utf8');
  const issues = [];
  try {
    for (const { code, lineOffset } of scriptsOf(file, text)) issues.push(...checkSource(code, { lineOffset }));
    if (!JS_FILE_RE.test(file)) issues.push(...checkPage(text));
  } catch (error) {
    return { issues, error };
  }
  return { issues, error: null };
}

// Une violation par ligne ; annotation d'erreur dans GitHub Actions
function formatIssue(file, i, gha) {
  return gha
    ? `::error file=${file},line=${i.line},col=${i.column},title=${i.rule}::${i.message}`
    : `${file}:${i.line}:${i.column}  ${i.rule}  ${i.message}`;
}

function main(files) {
  if (!files.length) { console.error('Usage : node tools/check-html.mjs <fichier.html|fichier.js> [...]'); return 2; }
  const gha = !!process.env.GITHUB_ACTIONS;
  let total = 0;
  for (const file of files) {
    const { issues, error } = fileIssues(file);
    for (const i of issues) console.log(formatIssue(file, i, gha));
    if (error) { console.error(`${file}: erreur d'analyse JavaScript : ${error.message}`); return 2; }
    total += issues.length;
  }
  console.log(total ? `\n✗ ${total} violation(s) — voir tools/README.md` : `✓ Construction du HTML conforme (${files.join(', ')})`);
  return total ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
