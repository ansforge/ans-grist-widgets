# ans-grist-widgets

## Widgets sans backend

### Carte de France

URL : `https://ansforge.github.io/ans-grist-widgets/carte-france/` — accès requis : **Accès complet au document** (lecture de toutes les tables).

* Option pour afficher les numéros de départements sur la carte
* Gestion des entités 64A/64B et 76A/76B
* Gestion des catégories représentées par des emojis
* Ajout d'un compteur pour chaque catégorie de la légende
* Ajout d'un contour renforcé à la sélection d'une région/d'un département
* Gestion des catégories avec échelles de valeurs
* Regroupements de départements (une ligne `75/92/93/94` colore tous les départements du groupe)

Documentation détaillée (tables Grist, configuration, utilisation) : [docs/carte-france.md](docs/carte-france.md)

### Export CSV

URL : `https://ansforge.github.io/ans-grist-widgets/export-csv/` — accès requis : **Accès complet au document** (lecture de toutes les tables ; le widget n'écrit que dans la table des modèles d'export).

* Export d'une table, ou de plusieurs tables jointes, en fichier CSV téléchargé en un clic
* Jointure sur une colonne au choix, proposée automatiquement pour les colonnes référence (jointure gauche ou interne)
* Choix des colonnes exportées pour chaque table
* Modèles d'export enregistrés dans la table `Modeles_export` (nom, tables, jointures, colonnes, options), rechargeables en un clic et modifiables directement dans Grist
* Format Excel (France) : séparateur `;`, virgule décimale, accents reconnus ; ou format standard `,`
* Références exportées avec leur valeur affichée, dates au format `AAAA-MM-JJ`
* Neutralisation des formules (`=`, `+`, `-`, `@`) pour éviter leur exécution à l'ouverture dans un tableur
* Fichier produit dans le navigateur : aucune donnée envoyée à un service externe
* Modèles personnels (colonne `email` : e-mail de la personne qui l'a créé) et modèles communs (sans e-mail, proposés à tous)

Documentation détaillée (modèles personnels et communs, règles d'accès) : [docs/export-csv.md](docs/export-csv.md)

## Ajouter un widget personnalisé dans une vue Grist

1) Ajouter une vue personnalisée à la page
![](docs/img/custom-widget-0.png)

2) Choisir le widget URL personnalisée
![](docs/img/custom-widget-1.png)

3) Renseigner l'URL du widget personnalisé
![](docs/img/custom-widget-2.png)
