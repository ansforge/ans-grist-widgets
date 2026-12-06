# Schéma Grist – Carte de France

## Table 1 : `Departements`

| Colonne | Type Grist | Description |
|---------|-----------|-------------|
| `code_dept` | Text | Code INSEE du département (ex: `01`, `75`, `971`) |
| `nom_dept` | Text | Nom complet (ex: `Ain`, `Paris`) |
| `code_region` | Text | Code INSEE de la région (ex: `84`) |
| `nom_region` | Text | Nom de la région (ex: `Auvergne-Rhône-Alpes`) |
| `visible` | Bool | `true` = couleur normale · `false` = département grisé |

> Importer les 101 lignes depuis le CSV fourni (`departements.csv`).

---

## Table 2 : `Categories`

| Colonne | Type Grist | Description |
|---------|-----------|-------------|
| `nom` | Text | Nom de la catégorie (ex: `Élevage bovin`) |
| `couleur` | Text | Couleur : nom FR (`rouge`, `bleu`…) ou HEX (`#e74c3c`) |
| `couleur_cumul` | Text | Couleur si ce dept est dans plusieurs catégories sélectionnées (optionnel, sinon couleur cumul globale du widget) |
| `selectionnee` | Bool | `true` = catégorie active sur la carte |
| `emoji` | Text | Optionnel. Si renseigné (ex : `🐄`), la catégorie ne colore pas le fond de carte : son emoji est affiché sous le numéro du département (si l'échelle le permet). Plusieurs catégories emoji sont séparées par un espace. |
| `colonne` | Text | Uniquement pour le **format en colonnes** (voir Table 3 bis) : nom de la colonne de la table dédiée qui porte cette catégorie (identifiant Grist ou libellé, accents/espaces/casse ignorés). Modifiable via ✏️ → Colonne source ; créée automatiquement au premier choix si elle n'existe pas. |
| `valeurs` | Text | Optionnel. Si renseigné, la catégorie est une **catégorie à valeurs** : chaque département prend la couleur de sa valeur. Une entrée par valeur, séparées par `;` ou un retour à la ligne : `valeur=couleur libellé` (libellé optionnel, couleur en nom FR ou HEX). Ex : `1=#ffffb2 Faible; 2=#fecc5c; 3=orange Moyen; 4=#f03b20; 5=#bd0026 Fort`. Une catégorie à valeurs active s'affiche **seule** (les autres catégories sont décochées). Prioritaire sur `emoji` si les deux sont renseignés. |

**Couleurs nommées disponibles :** bleu, rouge, vert, jaune, orange, violet, rose, marron, gris, noir, blanc, cyan

**Couleur + emojis :** un département peut appartenir à une catégorie « couleur » (fond de carte) et à plusieurs catégories « emoji » à la fois. Les emojis ne s'affichent pas sur les départements grisés (`visible = false`).

**Exemple :**
```
Élevage bovin     | rouge    |        | false
Élevage caprin    | vert     |        | false
Grande culture    | jaune    |        | false
Viticulture       | violet   |        | false
Population dense  | bleu     |        | false
```

---

## Table 3 : `Dept_Categories`

| Colonne | Type Grist | Description |
|---------|-----------|-------------|
| `dept` | Ref → Departements | Référence vers la ligne Departements |
| `categorie` | Ref → Categories | Référence vers la ligne Categories |
| `valeur` | Numeric ou Text | Valeur du département pour une **catégorie à valeurs** (doit correspondre à une valeur de la colonne `valeurs` de la catégorie, ex. `1` à `5`). Une valeur décimale prend la couleur du **premier niveau supérieur ou égal** : chaque niveau couvre ]niveau précédent ; niveau] (`2,4` → `3`, `0,5` → `1`) ; au-delà du dernier niveau, elle est hors échelle (gris). Créée automatiquement par le widget au premier choix de valeur si elle n'existe pas. |

**Exemple :**
```
dept=63 (Puy-de-Dôme) | categorie=Élevage bovin       |
dept=63 (Puy-de-Dôme) | categorie=Grande culture      |
dept=15 (Cantal)      | categorie=Niveau d'équipement | valeur=4    ← catégorie à valeurs
```

---

## Table 3 bis (alternative) : format en colonnes

À choisir dans ⚙️ → **Format des affiliations : en colonnes**, avec la table dédiée (et, si besoin, sa colonne département). Remplace alors la table 3.

| Colonne | Type Grist | Description |
|---------|-----------|-------------|
| `dept` | Ref → Departements, ou Text (code) | Une ligne par département. Détectée automatiquement : colonne configurée, sinon première colonne `Ref:Departements`, sinon `dept` / `departement` / `code_dept` / `code`. Un code `1` est lu `01`. |
| *une colonne par catégorie* | Bool, Numeric, Text, Choice, ChoiceList | Rattachée à une catégorie par la colonne `colonne` de `Categories`. **Catégorie simple** : le département appartient à la catégorie si la cellule est cochée, un nombre ≠ 0, un texte non vide ou une liste non vide. **Catégorie à valeurs** : la cellule est la valeur (mêmes règles que `valeur` ci-dessus, `0` compris). |

**Exemple :**
```
dept                 | Bovins | Caprins | Niveau_equipement
63 (Puy-de-Dôme)     | ☑      | ☐       | 2,4    → niveau 3
15 (Cantal)          | ☑      | ☑       | 4
```
avec dans `Categories` : `Élevage bovin → colonne = Bovins`, `Niveau d'équipement → colonne = Niveau_equipement`.

Dans ce format, le widget est en **lecture seule** pour les affiliations (pastilles et listes de valeurs non modifiables) : la saisie se fait dans la table.

---

## Configuration du widget dans Grist

1. Dans la vue, ajouter un **Custom Widget**
2. URL : `https://<votre-compte>.github.io/map/carte-france/`
3. Lier le widget à la table **`Categories`**
4. Accès requis : **Accès complet au document** (le widget lit plusieurs tables et enregistre les modifications faites depuis son interface : catégories, couleurs, valeurs, affiliations)

---

## Workflow d'utilisation

### Afficher une catégorie
→ Dans la table `Categories`, cocher `selectionnee = true` sur une ou plusieurs lignes  
→ La carte se met à jour automatiquement

### Griser des départements
→ Dans la table `Departements`, mettre `visible = false`  
→ Ces départements apparaissent en semi-transparent

### Mode choroplèthe
→ Sélectionner « Choroplèthe » dans la barre d'outils du widget  
→ Le dégradé de couleur est calculé sur la colonne `valeur` (optionnelle) de la table `Departements`

### Catégorie à valeurs
→ Renseigner la colonne `valeurs` de la catégorie (ou ✏️ → Valeurs dans le widget, bouton « Échelle 1–5 »)  
→ Cocher la catégorie : les autres catégories sont décochées, elle s'affiche seule  
→ Choisir la valeur de chaque département dans la liste déroulante du panneau Départements (`—` retire le département)

### Sauvegarder le zoom
→ Cliquer « 💾 Sauver vue » dans la barre d'outils  
→ Le zoom et le centrage sont mémorisés pour toutes les sessions Grist futures
