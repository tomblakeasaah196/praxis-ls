---
title: Tour de contrôle
summary: Votre écran d'accueil : les dossiers en cours sur une carte, ceux qui attendent un lieu, vos indicateurs clés, votre synthèse et la vue réunion.
---

La tour de contrôle est le premier écran que vous voyez après la connexion. Elle montre votre réseau
d'opérations d'un coup d'œil : chaque dossier d'opérations ouvert sur une carte et dans une liste, les
dossiers qui ne peuvent pas encore être tracés, vos indicateurs clés, ce qui vous attend et vos dernières
actions. Les équipes des opérations y tiennent leur réunion du matin ; pour les autres, c'est une page
d'accueil.

Ce que vous voyez dépend des accès que votre entreprise vous a donnés : un indicateur, un bouton ou un
panneau qui concerne un module que vous ne pouvez pas ouvrir n'est pas affiché. Les filtres, la carte,
**Live Shipments** (« Expéditions en cours ») et **Meeting View** (« Vue réunion ») ne s'affichent que si vous pouvez
ouvrir [Operations · Files](/operations/files) : sans eux, vos indicateurs viennent en premier.

Quelques mots utilisés sur cet écran : un tronçon est une partie d'un trajet, par exemple de port à port ; un
itinéraire est l'ensemble des tronçons d'un dossier, dans l'ordre ; un jalon est une étape du travail, par exemple le
dédouanement ; un indicateur est un chiffre clé.

## Votre réseau {#ct-overview screen=/}

Le haut de l'écran vous salue et indique quelles données vous regardez : **live** (« en direct ») dans LIVE,
**test** (« en test ») dans TEST ([LIVE et TEST](#gs-live-test)).

![Le haut de la tour de contrôle](shot:ct-overview)

| Élément | Ce qu'il montre |
|---|---|
| Le message d'accueil | Good morning, good afternoon ou good evening (« Bonjour » ou « Bonsoir »), avec votre prénom |
| Your network, live ou test (« Votre réseau, en direct » ou « en test ») | Les données affichées par l'écran. Dans TEST, le mot est rouge |
| La ligne en dessous | Le nombre de dossiers d'opérations actifs et le nombre de tâches qui attendent votre approbation. Chaque nombre ne s'affiche que si vous pouvez ouvrir ce qu'il compte. Les approbations sont les vôtres : celles qui attendent votre rôle, vous nommément, ou un module que vous approuvez |
| **Operations Files** (« Dossiers d'opérations ») | Ouvre [Operations · Files](/operations/files), la liste complète |
| **Invoices** (« Factures ») | Ouvre [Billing · Invoices](/billing/invoices) |
| **Meeting View** (« Vue réunion ») | Plus bas, entre les filtres et la carte, à droite : la tour en plein écran, pour une réunion ([Vue réunion](#ct-meeting-view)) |

Une carte peut vous proposer d'ajouter une clé d'accès, un moyen plus rapide de vous connecter. Appuyez sur
**Show me where** (« Me montrer où ») pour le faire, ou sur **Dismiss** (« Fermer ») pour la masquer ([Se connecter plus vite](#gs-quicker-ways)).

Sur un téléphone, le haut de l'écran est le même, et les filtres se replient sur une seule ligne en dessous.

![Le haut de la tour de contrôle sur un téléphone](shot:ct-overview-phone)

[Vidéo : votre réseau d'un coup d'œil](video:mt1-control-tower@00:32)

## Filtrer les opérations {#ct-filters screen=/}

Les filtres décident quels dossiers d'opérations la carte et **Live Shipments** (« Expéditions en cours »)
affichent. Ils ne changent pas le nombre en haut de l'écran, qui compte toujours tous les dossiers actifs.

Il n'y a pas de filtre pour un seul client. Pour ne voir que les marchandises d'un client, appuyez en haut sur
**Operations Files** (« Dossiers d'opérations ») et tapez le nom du client dans le champ de recherche de cette liste.

![Les filtres](shot:ct-filters)

| Filtre | Ce qu'il fait |
|---|---|
| **Transport Mode** (« Mode de transport ») | **All Modes** (« Tous les modes »), **Air** (« Aérien »), **Sea** (« Maritime »), **Land** (« Route »), **Rail** (« Ferroviaire »), ou **No Transport** (« Sans transport ») pour un travail qui ne déplace rien, par exemple l'entreposage ou le dédouanement |
| **Territory** (« Territoire ») | Un code de pays, par exemple `CM` |
| **Service Type** (« Type de service ») | L'un des types de service de votre entreprise, ou **All Service Types** (« Tous les types de service ») |
| **Date Field** (« Date utilisée ») | La date sur laquelle portent **From** (« Du ») et **To** (« Au »). Ce filtre ne change rien tant qu'aucun des deux n'a de date : **Created Date** (« Date de création »), **Updated Date** (« Date de modification »), **Planned Arrival** (« Arrivée prévue ») ou **Planned Delivery** (« Livraison prévue ») |
| **From** et **To** | La période, le jour en premier, par exemple `01/12/2026`. **From** est le jour le plus ancien : dans l'autre sens, aucun dossier n'est trouvé et rien ne vous prévient |
| **Layer** (« Situation ») | **Everything** (« Tout »), **On the Move** (« En mouvement ») (les dossiers qui ont un trajet à tracer) ou **At a Facility** (« Sur site ») (un travail fait en un seul lieu) |
| **Location** (« Localisation ») | **Any Location** (« Toutes les localisations »), **Verified Only** (« Vérifiées uniquement »), ou **Needs a Location** (« À localiser ») pour les dossiers dont le lieu manque ou n'est pas encore vérifié |
| **Completion** (« Avancement ») | **Open Only** (« Ouverts uniquement »), ou **Include Completed** (« Inclure les terminés ») pour faire revenir les dossiers terminés |
| **Page Size** (« Lignes par page ») | Le nombre de dossiers par page : 25, 50 ou 100 lignes |

### Filtrer la tour {#ct-filter}

1. Changez un ou plusieurs filtres. Rien ne bouge encore.
2. Appuyez sur **Apply Filters** (« Appliquer les filtres »). La carte et la liste changent. Les filtres
   choisis s'affichent en petites étiquettes à côté de **Filter Operations** (« Filtrer les opérations »),
   par exemple **Sea** ou **Including Completed** (« Terminés inclus »).
3. Pour tout afficher à nouveau, appuyez sur **Reset** (« Réinitialiser »). Les filtres s'effacent aussi quand vous quittez la
   tour de contrôle.

Quand il y a plus de dossiers qu'une page n'en contient, une ligne sous les filtres indique combien une page
en affiche, par exemple : Showing up to 50 operations (« Jusqu'à 50 dossiers affichés »). Appuyez sur **Next Page** (« Page suivante ») pour les
dossiers suivants, et sur **First Page** (« Première page ») pour revenir au début.

Sur un téléphone, appuyez sur **Filters** (« Filtres »). Les filtres s'ouvrent par-dessus l'écran, en quatre groupes :
**Transport**, **Place & Status** (« Lieu et statut »), **Dates** et **Results** (« Résultats »). Appuyez sur
**Apply Filters**. Pour tout afficher à nouveau, appuyez sur **Reset** (« Réinitialiser ») à côté de **Filters**, ou
appuyez sur **Clear** (« Effacer »), qui vide les champs, puis sur **Apply Filters**. **Next** (« Suivant ») et
**First** (« Début ») changent de page.

![Les filtres sur un téléphone](shot:ct-filters-phone)

[Vidéo : filtrer la tour](video:mt1-control-tower@01:04)

[Vidéo : les filtres sur un téléphone](video:mt1-control-tower@03:59)

## Carte des expéditions en cours {#ct-map screen=/}

La carte trace chaque dossier ouvert qui se déplace : une ligne par tronçon, de son point de
départ à sa destination, colorée selon le mode de transport. **Live Shipments** (« Expéditions en cours »),
à côté, liste les mêmes dossiers.

![La carte et Live Shipments](shot:ct-map)

| Élément | Ce qu'il montre |
|---|---|
| **Live Shipment Map** (« Carte des expéditions en cours ») | Sous le titre, le nombre de tronçons tracés et le nombre de dossiers ouverts concernés |
| Les lignes | Une par tronçon. Le maritime, le routier, l'aérien et le ferroviaire ont chacun leur couleur et leur icône dans la légende sous la carte |
| Un repère | Un lieu. Sa forme indique le type de lieu : un navire pour un port maritime, un avion pour un aéroport, des toits pour une ville, un entrepôt pour un terminal ou un dépôt |
| Un repère creux | Un point proche de l'adresse réelle, qui la remplace sur la carte. Le dossier garde l'adresse exacte |
| **Updated** (« Mis à jour ») | L'heure de ce que vous voyez. Praxis relit la carte quand vous revenez sur cet écran. Pour la relire tout de suite, appuyez sur l'anneau sous les deux flèches, en haut à gauche |
| **Full Screen** (« Plein écran ») | La carte seule, sur tout l'écran. Appuyez sur **Exit Full Screen** (« Quitter le plein écran ») ou sur `Esc` pour revenir |
| **Live Shipments** | Les dossiers ouverts de cette page, avec leur nombre à côté du titre, par exemple 12 shown (« 12 affichées ») |

Chaque ligne de **Live Shipments** montre la référence et le statut du dossier, le client, son trajet avec
chaque arrêt, l'étape où il en est et son échéance, ainsi qu'une barre des jalons franchis.

> **Tip:** Une fois la carte sélectionnée, passez d'un dossier à l'autre avec les touches fléchées et
> appuyez sur `Enter` pour en ouvrir un.

### Suivre un dossier {#ct-itinerary}

1. Appuyez sur un dossier dans **Live Shipments** (« Expéditions en cours »), ou sur sa ligne sur la carte.
   La carte zoome sur lui et les autres lignes s'estompent. **1 selected** (« 1 sélectionné ») s'affiche sous le titre de la
   carte.
2. Son itinéraire s'affiche à la place de la liste. Sous la référence, vous lisez l'étape où en est le dossier et son
   échéance. Vient ensuite chaque tronçon, d'où à où, avec ses dates, son transporteur et ses notes quand le dossier en
   a. ![L'itinéraire d'un dossier](shot:ct-itinerary)
3. Pour voir la suite, appuyez sur **Open the operations file** (« Ouvrir le dossier d'opérations »), puis sur son
   onglet **Milestones** (« Jalons ») : les étapes franchies, celle en cours et celles qui restent.
4. Pour revenir à la liste, appuyez sur **Close** (« Fermer »), sur **Clear Selection** (« Effacer la sélection ») ou sur
   `Esc`.

Sur un tronçon, **Optional** (« Facultatif ») signifie que le trajet peut s'en passer, et **No Transport** (« Sans
transport ») que rien ne se déplace, comme pour un dédouanement. À côté d'un lieu, **No Location** (« Sans position »)
signifie que Praxis ne sait pas où il se trouve, et **Unverified** (« Non vérifié ») que personne ne l'a confirmé.

Quand un tronçon n'a pas de lieu vérifié, l'itinéraire le signale : One leg has no verified location, so it
is not drawn on the map (« Un tronçon n'a pas de lieu vérifié : il n'est pas tracé sur la carte »). Corrigez
le lieu dans le dossier.

[Vidéo : la carte et l'itinéraire d'un dossier](video:mt1-control-tower@01:38)

## Hors de la carte {#ct-not-on-map screen=/}

Certains dossiers ouverts ne peuvent pas être tracés : un travail fait en un seul lieu, par exemple
l'entreposage, le dédouanement ou la représentation commerciale, et les dossiers dont le lieu manque
ou n'est pas encore vérifié. Ils sont listés sous la carte, pour qu'aucun dossier ouvert ne passe inaperçu. Un dossier peut être aux deux endroits :
une partie de son trajet est tracée, et une autre a un lieu à corriger.

![Les dossiers qui ne sont pas sur la carte](shot:ct-not-on-map)

| Élément | Ce qu'il montre |
|---|---|
| Un dossier | Sa référence, son service, le lieu et l'étape où il en est |
| **Needs a Location** (« À localiser ») | Le lieu de chargement manque alors que le service en demande un, ou le lieu de départ ou d'arrivée n'est pas vérifié. Ces dossiers viennent en premier |
| Une ligne en orange, par exemple **Port of loading missing** (« Port de chargement manquant ») | Ce qu'il faut ajouter au dossier. Ce peut aussi être l'aéroport ou la gare de départ. Sans cette ligne, le lieu est bien dans le dossier, mais personne ne l'a vérifié |
| Un nombre, par exemple 3 to fix (« 3 à corriger ») | Le nombre de dossiers qui attendent un lieu |
| **Fix locations in Operations** (« Corriger les localisations dans Opérations ») | Ouvre [Operations · Files](/operations/files) pour les ajouter ou les vérifier |

Appuyez sur un dossier pour ouvrir son itinéraire, à côté de la carte au-dessus ([Suivre un dossier](#ct-itinerary)) :
**Unverified** (« Non vérifié ») ou **No Location** (« Sans position ») s'affiche à côté du lieu à corriger. Appuyez à
nouveau sur le dossier pour le fermer. Quand aucun dossier ouvert n'a de lieu à corriger et que tous sont tracés, ce
panneau n'est pas affiché.

[Vidéo : ce qui n'est pas sur la carte](video:mt1-control-tower@02:20)

## Votre bandeau d'indicateurs {#ct-kpi-band screen=/}

Quatre indicateurs clés au plus, choisis pour votre rôle, se trouvent sous la carte, ou en haut quand vous n'avez pas
de carte. Appuyez sur l'un d'eux pour voir
ce qu'il compte.

![Votre bandeau d'indicateurs](shot:ct-kpi-band)

1. Appuyez sur un indicateur. Une fenêtre s'ouvre avec les chiffres qui le composent et un tableau de ce
   qu'il compte.
2. Appuyez sur le bouton en bas de la fenêtre pour ouvrir la liste complète, si vous pouvez l'ouvrir.

Ce qui est dans une autre devise est compté en francs, à son taux. Un bon de commande dont la devise n'a pas de
taux affiche un tiret et n'est pas compté dans le total.

### Choisir vos quatre indicateurs {#ct-kpi-edit}

1. Appuyez sur **Edit Tiles** (« Modifier les tuiles ») sous les indicateurs. **Your KPI Band** (« Votre
   bandeau d'indicateurs ») s'ouvre. ![Choisir vos indicateurs](shot:ct-kpi-picker)
2. Vos emplacements sont en haut, de gauche à droite, quatre au plus. Appuyez sur `✕` sur l'indicateur dont vous ne
   voulez plus : tant que les quatre emplacements sont pris, les indicateurs de la liste sont grisés et ne peuvent pas
   être ajoutés.
3. Tapez dans **Search metrics…** (« Rechercher un indicateur… ») pour trouver un indicateur, et appuyez
   dessus pour l'ajouter. Appuyez sur `←` ou `→` sur un indicateur du haut pour le déplacer.
4. Appuyez sur **Apply** (« Appliquer »). Le bandeau change pour vous seul.

**Restore Role Default** (« Rétablir le choix du rôle ») remet les indicateurs choisis pour votre rôle : appuyez sur
**Apply** pour les garder. **Clear My Choice** (« Effacer mon choix ») oublie le vôtre tout de suite et ferme la
fenêtre. Chacun des deux ne s'affiche que s'il a quelque chose à faire. Un indicateur marqué **Locked by your role**
(« Verrouillé par votre rôle ») ne peut pas être retiré. Seuls les indicateurs que votre rôle peut lire sont
proposés.

[Vidéo : choisir vos indicateurs](video:mt1-control-tower@02:42)

## Synthèse {#ct-briefing screen=/}

**Briefing** (« Synthèse »), sous vos indicateurs, montre ce qui attend : les dossiers d'opérations actifs,
ce qui attend une approbation, les alertes de conformité ouvertes (un papier d'un client, d'un fournisseur ou d'un employé qui
manque ou n'est plus à jour) et les écritures non comptabilisées (pas encore passées dans les comptes).
Chacun est un lien vers sa liste, et ne s'affiche que s'il y a quelque chose à compter et que vous pouvez
ouvrir la liste. **Nothing is waiting on you.** (« Rien ne vous attend. ») s'affiche quand il n'y a rien.

[Vidéo : la synthèse et l'activité](video:mt1-control-tower@03:12)

## Applications {#ct-applications screen=/}

**Applications** contient une carte pour chaque domaine que vous pouvez ouvrir. Appuyez sur une carte pour
ouvrir le domaine, ou sur une page qui y figure pour y aller directement. **More** (« Plus ») affiche les autres, et
**Less** (« Moins ») les masque à nouveau. **Browse everything** (« Tout parcourir ») ouvre la recherche
([Rechercher avec Ctrl+K](#gs-search)).

Pour choisir les cartes qui viennent en premier, appuyez sur votre nom, puis sur **My appearance** (« Mon apparence »), et cochez
les domaines sous **Control Tower shortcuts** (« Raccourcis de la Tour de contrôle »).

![La synthèse et les applications](shot:ct-briefing)

## Activité récente {#ct-recent-activity screen=/}

**Recent Activity** (« Activité récente ») montre vos propres dernières actions dans Praxis : ce que vous avez
créé, modifié, approuvé ou exporté. Appuyez sur une ligne pour voir ses détails, si vous pouvez ouvrir le journal d'audit de
l'entreprise : sinon, un message en rouge dit que vous n'en avez pas l'autorisation. Appuyez sur **Previous** (« Précédent »)
ou **Next** (« Suivant ») sous la liste pour en voir d'autres.
**No activity yet** (« Aucune activité pour l'instant ») s'affiche tant que vous n'avez rien fait.

## Vue réunion {#ct-meeting-view screen=/}

La vue réunion affiche la tour sur un grand écran, pour une réunion ou pour des visiteurs : la carte en grand, les
nombres clés au-dessus, et rien qui puisse être modifié par erreur. La barre du haut de Praxis reste. Toute la salle peut
lire les chiffres et les noms des dossiers de vos clients. Pour revenir, appuyez sur **Exit Meeting View** (« Quitter la
vue réunion ») ou sur `Esc`.

1. Appuyez sur **Meeting View** (« Vue réunion »). **Operations Meeting** (« Réunion des opérations »)
   s'ouvre par-dessus l'écran. ![La vue réunion](shot:ct-meeting)
2. Lisez les nombres en haut : **Active Files** (« Dossiers actifs »), **Moving** (« En mouvement »),
   **At a Facility** (« Sur site »), **Need a Location** (« À localiser ») et, si vous pouvez
   ouvrir les approbations, **Approvals Waiting** (« Approbations en attente »). Les filtres choisis
   s'affichent sur une seule ligne.
3. Appuyez sur la ligne d'un dossier sur la carte pour afficher son itinéraire à côté. Ce côté reste vide jusque-là.
4. Appuyez sur **Auto-Refresh Every 2 Min** (« Actualiser toutes les 2 min ») pour garder l'écran à jour
   pendant toute la réunion, et sur **Pause Auto-Refresh** (« Suspendre l'actualisation ») pour arrêter.
   **Refresh Now** (« Actualiser maintenant ») actualise tout immédiatement.
5. Appuyez sur `Alt+N` pour ouvrir [My Notes](#ws-notes) (« Mes notes ») par-dessus la réunion et noter ce
   qui se dit. `Esc` dans les notes les ferme, et la réunion reste à l'écran.
6. Appuyez sur **Exit Meeting View** (« Quitter la vue réunion ») ou sur `Esc` pour revenir.

**Read-Only View** (« Vue en lecture seule ») en bas signifie que rien ne peut être modifié depuis la vue
réunion.

[Vidéo : la vue réunion](video:mt1-control-tower@03:31)

## Premiers pas {#ct-getting-started screen=/}

Dans LIVE, avant le premier dossier d'opérations de votre entreprise, la carte et la liste n'ont rien à
afficher. Une liste **Getting started** (« Premiers pas ») prend leur place, et celle de vos indicateurs et de **Briefing**
(« Synthèse ») : les étapes qui préparent votre espace de travail, par exemple créer un client ou inviter votre
équipe. Vous ne voyez que celles que vous pouvez faire. Appuyez sur une étape marquée **To do** (« À faire ») pour la
faire. Praxis la marque lui-même **Done** (« Terminé ») une fois qu'elle est faite. La liste disparaît dès que le premier dossier est ouvert. TEST a ses données d'exemple dès le
départ : la liste ne s'y affiche donc jamais. Passez à LIVE pour la voir ([LIVE et TEST](#gs-live-test)).

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| No live shipments (« Aucune expédition en cours ») | Aucun dossier ouvert ne correspond aux filtres. | Appuyez sur **Reset** (« Réinitialiser »). Si vous avez saisi des dates, vérifiez que **From** est avant **To**. |
| No plottable routes. A file needs a verified origin and destination to be drawn. (« Aucun trajet à tracer. Il faut au dossier une origine et une destination vérifiées. ») | La carte n'a aucune ligne à tracer : les filtres ne laissent aucun dossier, ou aucun n'a de lieux vérifiés. | Appuyez sur **Reset**, ou regardez sous la carte. |
| No routes to plot (« Aucun trajet à tracer ») | Aucun des dossiers affichés n'a de trajet à tracer. | Regardez sous la carte, ou appuyez sur **Reset**. |
| No structured itinerary (« Aucun itinéraire détaillé ») | Le dossier n'a pas encore de tronçons. | Appuyez sur **Open the operations file** (« Ouvrir le dossier d'opérations ») et ajoutez ses tronçons. |
| Nothing is waiting on you. (« Rien ne vous attend. ») | Votre synthèse n'a aucun nombre. | Rien. |
| No activity yet (« Aucune activité pour l'instant ») | Vous n'avez encore rien fait dans Praxis. | Rien. |
| Test data: the Control Tower is in TEST. (« Données de test : la Tour de contrôle est en TEST. ») | Vous êtes dans TEST : les dossiers sont des données d'exemple. | Passez à LIVE pour votre vrai travail ([LIVE et TEST](#gs-live-test)). |
| N hidden (« Tuiles masquées : N ») | Certains indicateurs que vous avez choisis ne sont pas disponibles ici. | Appuyez sur **Edit Tiles** (« Modifier les tuiles ») pour en choisir d'autres. |

#### Voir aussi

- [Operations · Files](/operations/files)
- [Signaler un problème](#sf-report)
- [LIVE et TEST](#gs-live-test)

```legend ct-overview
1: Votre réseau, et ce qui est en cours
2: La liste complète des dossiers
3: Restreindre ce que montre la tour
4: La tour pour une réunion
```

```legend ct-overview-phone
1: Votre réseau, et ce qui est en cours
2: Les filtres, sur une seule ligne
```

```legend ct-filters
1: Le mode de transport du dossier
2: La date sur laquelle portent From et To
3: Les dossiers ouverts seulement, ou aussi les terminés
4: Affiche ce que vous avez choisi
5: Affiche tout à nouveau
```

```legend ct-filters-phone
1: Le mode de transport du dossier
2: Affiche ce que vous avez choisi
```

```legend ct-map
1: Chaque dossier ouvert qui se déplace
2: La carte seule, en plein écran
3: Les mêmes dossiers, en liste
4: Appuyer sur un dossier pour le suivre
```

```legend ct-itinerary
1: Le dossier choisi
2: Revient à la liste
3: Affiche à nouveau toutes les lignes
```

```legend ct-not-on-map
1: Les dossiers ouverts sans trajet à tracer
```

```legend ct-kpi-band
1: Appuyer sur un indicateur pour voir ce qu'il compte
2: Ouvre le choix de vos quatre indicateurs
```

```legend ct-kpi-picker
1: Trouve un indicateur
2: Les indicateurs de votre rôle
3: Enregistre votre choix
```

```legend ct-briefing
1: Ce qui attend
2: Un domaine par carte
```

```legend ct-meeting
1: La tour pour une réunion
2: Garde l'écran à jour
3: Actualise tout immédiatement
4: Revient à la tour
```
