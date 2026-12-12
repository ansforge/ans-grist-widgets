# ans-grist-widgets

## Widgets sans backend

### Carte de France

Ce widget est inpiré (optimisé et sécurisé) de [carte-france](https://github.com/Bigorneau15652/map/tree/master/carte-france) proposé par [Bigorneau15652](https://github.com/Bigorneau15652).
Il a en particulier été enrichi des besoins relatifs aux produits du domaine Urgences.

URL : `https://ansforge.github.io/ans-grist-widgets/carte-france/` — accès requis : **Accès complet au document** (lecture de toutes les tables).

* Option pour afficher les numéros de départements sur la carte
* Gestion des entités 64A/64B et 76A/76B
* Gestion des catégories représentées par des emojis
* Ajout d'un compteur pour chaque catégorie de la légende
* Ajout d'un contour renforcé à la sélection d'une région/d'un département
* Gestion des catégories avec échelles de valeurs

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

#### Modèles personnels et modèles communs

* **Modèle personnel** : enregistré depuis le widget. La colonne `email` de `Modeles_export` est créée par le
  widget avec la **formule d'initialisation** `user.Email`, appliquée aux nouvelles lignes uniquement : c'est
  Grist qui y inscrit l'e-mail de la personne qui crée le modèle (le widget ne connaît pas l'utilisateur).
* **Modèle commun** : ligne **sans e-mail**, saisie à la main dans la table par le propriétaire du document,
  proposée à tous. Grist remplissant l'e-mail à la création de la ligne, vider ensuite la cellule `email`.
  Le widget charge un modèle commun mais ne le modifie ni ne le supprime, et refuse d'enregistrer un modèle
  personnel sous le même nom.

Le filtrage doit être fait par les **règles d'accès** du document : un filtre dans le widget ne protégerait
rien, la table restant consultable directement dans Grist. Le widget respecte ces règles et n'affiche alors
que les modèles de l'utilisateur et les modèles communs.

Dans Grist, *Règles d'accès* → *Ajouter des règles de table* → `Modeles_export`, puis, dans cet ordre :

| Condition | Permissions | Effet |
|---|---|---|
| `rec.email and rec.email != user.Email` | refuser **R U D** | les modèles personnels des autres sont invisibles, pour tous |
| `not rec.email and user.Access != OWNER` | refuser **U D** | modèles communs en lecture seule, sauf pour le propriétaire du document |
| `newRec.email != user.Email and (newRec.email or user.Access != OWNER)` | refuser **C U** | on ne crée ou ne modifie que ses propres modèles ; seul le propriétaire peut vider l'e-mail (modèle commun) |
| *Tous les autres* | autoriser tout | |

Si la colonne `email` est ajoutée à une table qui contient déjà des modèles, ceux-ci, sans e-mail,
deviennent des modèles communs (le widget le signale avant l'ajout) : renseigner leur e-mail pour les rendre
personnels.

## Ajouter un widget personnalisé dans une vue Grist

1) Ajouter une vue personnalisée à la page
![](docs/img/custom-widget-0.png)

3) Choisir le widget URL personnalisée
![](docs/img/custom-widget-1.png)

4) Renseigner l'URL du widget personnalisé
![](docs/img/custom-widget-2.png)



