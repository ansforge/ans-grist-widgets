# Outillage de contrôle

## `check-html.mjs` — construction sûre du HTML

Les widgets affichent des données lues dans Grist (noms, codes, emojis…). Une valeur comme
`<img src=x onerror="…">` insérée telle quelle dans la page s'exécuterait chez tous les
utilisateurs, avec l'accès complet au document. Pour l'empêcher **par construction** :

- tout HTML est produit par le gabarit `` html`…` `` : chaque `${valeur}` est échappée automatiquement
  (sauf ce qui vient déjà de `` html`…` ``) ;
- l'insertion dans la page se fait uniquement par `setHtml(element, html`…`)` ;
- aucun gestionnaire inline (`onclick="…"`) : les actions sont déclarées par des attributs
  `data-click` / `data-change` / `data-input` / `data-keydown` (Entrée) et routées par `bindActions(ACTIONS)` :

  ```html
  <button data-click="pickColor" data-args="${args(couleur, nom)}">…</button>  <!-- pickColor(couleur, nom) -->
  <input data-change="toggleCat" data-args="${args(id)}" data-arg="checked">  <!-- toggleCat(id, el.checked) -->
  ```

  `data-args` est un tableau JSON (produit par `args(...)`) ; `data-arg` = `value` | `checked` | `el`
  ajoute la valeur, l'état ou l'élément en dernier argument. Seules les fonctions de la liste blanche
  `const ACTIONS = {…}` (fin du fichier JS) peuvent être appelées. Une nouvelle action doit y être ajoutée.

  Grâce à cela, la CSP n'autorise pas `'unsafe-inline'` dans `script-src` : même un HTML injecté
  malgré les règles ci-dessous ne pourrait exécuter aucun script ni gestionnaire.

Ce script vérifie statiquement le code JavaScript des widgets (fichiers `.js` et scripts inline des pages) et refuse :

| Règle | Interdit | À la place |
|---|---|---|
| R1 | un gabarit `` `…` `` contenant du HTML sans le préfixe `html` | `` html`…` `` |
| R2 | une chaîne `'…'` contenant du HTML | `` html`…` `` |
| R3 | `.innerHTML =`, `.outerHTML =`, `insertAdjacentHTML`, `document.write` (hors de `setHtml`) | `setHtml(el, html`…`)` |
| R4 | tout attribut `on…="…"` dans un gabarit | `data-click="f" data-args="${args(valeur)}"` |
| R5 | un attribut sans guillemets (`class=${x}`), une URL dynamique (`href`, `src`…) | `class="${x}"` ; pas d'URL issue des données |
| R6 | une valeur dynamique à la place d'un attribut (`<input ${x}>`) | une constante : `${ok && 'checked'}` |
| R7 | une valeur dans `<script>` ou `<style>` | — |
| R8 | dans une page `.html` : pas de CSP, `'unsafe-inline'` dans `script-src`, un gestionnaire `on…=` ou un `<script>` inline | CSP stricte, `data-click`, `<script src>` |

Limites connues : l'analyse ne suit pas les variables (une chaîne HTML construite autrement puis
passée à `setHtml` est refusée à l'exécution par `setHtml` lui-même, qui n'accepte que `` html`…` ``) ;
faire `.join('')` sur un tableau de `` html`…` `` produit du texte échappé (bug visible, pas une faille) :
passer le tableau directement, `` html`${tableau}` ``.

## Lancer les contrôles

```bash
npm ci            # une fois (installe acorn, l'analyseur JavaScript)
npm run check     # tests des outils + vérification des pages et scripts de carte-france et export-csv
```

En intégration continue : `.github/workflows/check-html.yml`, sur chaque pull request et sur `main`.
Pour qu'il bloque la fusion, l'ajouter aux contrôles obligatoires de la protection de branche.

Pour contrôler une nouvelle page ou un nouveau script, l'ajouter au script `check:html` de `package.json`.

## `build.mjs` — préparation de la publication

Lancé par `.github/workflows/pages.yml` avant chaque publication sur GitHub Pages (`npm run build`) :

Pour chaque widget (`carte-france`, `export-csv` ; ajouter les suivants au script `build` de `package.json` et à `pages.yml`) :

1. minifie `<widget>/assets/<widget>.js` en `<widget>.min.js` (terser, noms globaux conservés) ;
2. vérifie que chaque action utilisée par la page ou les gabarits (`data-click="setMode"`…) figure dans la liste blanche `ACTIONS` du code minifié ;
3. calcule l'empreinte SHA-384 du fichier minifié ;
4. remplace dans `index.html` la balise `<script src="assets/carte-france.js">` par
   `<script src="assets/carte-france.min.js" integrity="sha384-…">`.

Il modifie `index.html` : ne le lancer en local que sur une copie, et ne pas commiter le résultat.
L'argument est un nom de widget simple (`node tools/build.mjs export-csv`, depuis la racine du dépôt) :
tout chemin (`../…`, `/…`, `C:\…`) est refusé, l'outil n'écrit jamais en dehors du dossier courant.
Tests : `tools/build.test.mjs` (inclus dans `npm run check`).

**Prérequis GitHub (une fois)** : Settings → Pages → Build and deployment → Source : **GitHub Actions**.
Sans ce réglage, GitHub continue de publier directement la branche, avec la source non minifiée.
