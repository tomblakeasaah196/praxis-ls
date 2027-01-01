---
title: Données de base · Vos services, coûts et tarifs
summary: Les services que vous vendez et leurs chaînes de jalons, le catalogue de chaque montant facturé et de chaque coût avec sa comptabilisation OHADA, les tarifs que lit le chiffrage, par transporteur et par type de conteneur, et les référentiels d'exploitation, les listes dans lesquelles choisit chaque formulaire.
---

Quatre écrans décrivent ce que votre entreprise vend et ce que cela lui coûte. Les **Service Types**
(« Types de service ») sont les services que vous vendez (fret maritime à l'import, dédouanement,
entreposage) : chaque dossier d'opérations est ouvert sur l'un d'eux, et chacun porte la chaîne de jalons
avec laquelle démarre un nouveau dossier. Le **Financial Dictionary** (« Catalogue des frais ») réunit
chaque montant que vous facturez et chaque coût que vous supportez, chacun avec les règles de
comptabilisation OHADA qui disent comment il arrive au grand livre. **Expense Rates** (« Tarifs »)
contient ce qu'une ligne vous coûte, par transporteur et par type de conteneur : c'est ce que lit une fiche
de coût. **Operating Standards** (« Référentiels d'exploitation ») contient les listes dans lesquelles choisit
chaque formulaire, comme les régimes douaniers, les types de conteneur et les transporteurs.

Ils s'alimentent mutuellement : un type de service liste les lignes du catalogue avec lesquelles il
est vendu, un devis et un chiffrage choisissent leurs lignes dans le catalogue, et le calcul des
coûts prend le prix de chaque ligne dans son tarif.

## Qui peut faire quoi {#mds-access}

Ce que vous pouvez faire sur ces écrans dépend de votre rôle. Voici les rôles avec lesquels démarre une
nouvelle entreprise ; votre administrateur peut les modifier dans [Control · Roles](/control/roles).

| Rôle | Types de service | Catalogue des frais | Tarifs | Référentiels d'exploitation |
|---|---|---|---|---|
| Super Admin | Voir, ajouter, modifier, archiver | Voir, ajouter, modifier, désactiver | Voir, définir, importer | Voir |
| Accountant | Voir | Voir, ajouter, modifier, désactiver | Voir, définir, importer | Voir |
| Finance | Voir | Voir, ajouter, modifier | Voir, définir, importer | Voir, ajouter, modifier, désactiver |
| Operations | Voir, et modifier les jalons | Voir | Voir | Voir |
| Sales, Management (« Comité de direction ») et les autres rôles | Voir | Voir | Voir | Voir |
| CEO | Tout | Tout | Tout | Tout |

Un bouton que vous ne pouvez pas utiliser n'est pas affiché. Une personne qui peut seulement consulter un
registre voit la liste et chaque page, sans **New Service Type** (« Nouveau type de service »), **New Item**
(« Nouvelle ligne »), **Edit** (« Modifier ») ni **Import** (« Importer »), et une cellule de tarif
affiche son montant sans rien ouvrir.

Les jalons d'un service appartiennent à Operations : les modifier relève du droit sur les jalons, pas de celui
sur les types de service, si bien qu'un responsable des opérations tient les étapes sans modifier les services
eux-mêmes.

## Types de service {#mds-service-types screen=/master/service-types}

Service Types liste les services que vous vendez, avec la page de celui qui est sélectionné à côté de la
liste.

Les types de service se modifient en LIVE. TEST montre les mêmes et reprend chaque modification tout seul :
un dossier d'entraînement demande donc exactement ce que demande un vrai dossier
([LIVE et TEST](#gs-live-test)).

![La liste Service Types et la page d'un service](shot:mds-service-types)

| Élément | Ce qu'il montre |
|---|---|
| Le champ de recherche | Trouve un service par son nom ou par sa clé |
| **Show archived** (« Afficher les archivés ») | Liste aussi les services archivés, marqués **Archived** (« Archivé ») |
| **Sort by** (« Trier par ») | Trie la liste autrement, par exemple par dernière modification |
| La liste | Tous les services, par nom, avec leur clé, leur statut et, en gris, le jour de leur dernière modification. **No Milestones** (« Aucun jalon ») signale un service sans étapes |
| **Scheduling Policy** (« Politique de planification ») | Ouvre la politique que suivent tous les services, avec les personnes prévenues d'un retard ([Choisir qui est prévenu d'un retard](#mds-st-late)) |
| **New Service Type** (« Nouveau type de service ») | Ouvre le formulaire pour ajouter un service ([Ajouter un type de service](#mds-st-new)) |
| La page | Le service sélectionné : son nom, sa clé, ses pastilles, la ligne de préparation, les chiffres et les onglets |

Les pastilles à côté du nom indiquent si le service est **Active** (« Actif ») ou archivé, s'il s'agit d'un
service **System** (« Système ») livré avec le produit, et son territoire, par exemple **International
Import** (« Import international »).

La ligne de préparation indique ce dont dispose un service : des jalons, au moins une ligne du catalogue, un
premier dossier, une première facture définitive. Un service sans étapes affiche **No Milestones**
(« Aucun jalon ») à la place, avec **Add the Stages** (« Ajouter les étapes ») pour la personne qui peut les
ajouter. Une fois les étapes en place, elle indique **Ready** (« Prêt ») et coche le reste au fur et à mesure.

Quand deux services actifs ont la même carte et le même territoire sur le formulaire de devis du site web, un
avis au-dessus de la liste indique **Quote requests cannot tell these apart** (« Les demandes de devis ne
peuvent pas les distinguer ») et les nomme. Changez la carte ou le territoire de l'un d'eux, ou appuyez sur
**Dismiss** (« Fermer ») pour fermer l'avis.

Les chiffres en dessous sont les dossiers du service (et combien sont encore en cours), son nombre d'étapes,
les lignes du catalogue avec lesquelles il est vendu et ce qu'il a facturé,
dans la devise de base de votre entreprise. Appuyez sur un chiffre pour ouvrir l'onglet correspondant.

L'onglet **Overview** (« Vue d'ensemble ») montre son identité, sa durée habituelle et ce que le formulaire de
devis du site web propose pour lui.

Une recherche amène la page sur le premier service trouvé. Un lien vers un service depuis un autre endroit,
par exemple Ctrl+K, ouvre cet écran sur ce service. Sur un téléphone, la liste occupe tout l'écran : appuyez sur
un service pour ouvrir sa page, puis sur retour pour revenir à la liste.

[Vidéo : la liste Service Types et la page d'un service](video:mds1-services-costs-rates@00:31)

### Ajouter un type de service {#mds-st-new needs="MOD-79 create"}

1. En LIVE, appuyez sur **New Service Type** (« Nouveau type de service »).
2. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Key** (« Clé ») | Le code du service en majuscules, par exemple `RAIL_TRANSIT`. Il ne peut pas être modifié plus tard | Oui |
   | **Territory** (« Territoire ») | Où le service s'exerce : à l'import, à l'export, en local ou de bout en bout | Non |
   | **Name (FR)** (« Nom (FR) ») | Le nom en français, tel que les documents l'impriment | Oui |
   | **Name (EN)** (« Nom (EN) ») | Le nom en anglais | Non |
   | **Usual Duration** (« Durée habituelle ») | Le temps que prend un travail de ce service, en **Working Days** (« Jours ouvrés »), **Calendar Days** (« Jours calendaires ») ou **Months** (« Mois »), 365 au maximum. Elle date un nouveau dossier quand personne n'y saisit de date | Oui |
   | **Reference Code** (« Code de référence ») | Deux lettres ou chiffres repris dans les références des dossiers, par exemple `SM` | Non |
   | **Quote Form Asks For** (« Le formulaire de devis demande ») | Ce que le formulaire de devis du site web demande à un visiteur pour ce service | Non |
   | **Quote Form Card** (« Carte du formulaire de devis ») | Le texte de la carte du service sur le formulaire de devis | Non |
   | **Incoterms Offered** (« Incoterms proposés ») | Les incoterms qu'un visiteur peut choisir pour ce service, parmi ceux qui sont actifs dans les [Référentiels d'exploitation](#mds-standards) | Non |

3. Appuyez sur **Create** (« Créer »).

Un nouveau service n'a encore ni étapes ni lignes du catalogue : sa ligne de préparation indique donc
**No Milestones** (« Aucun jalon »). Donnez-lui les deux avant l'ouverture du premier dossier
([Modifier les jalons d'un service](#mds-st-chain), [L'onglet Dictionary](#mds-st-dictionary)). Son onglet
**Details** (« Détails ») contient déjà un court formulaire, établi d'après son mode de transport : adaptez-le au
service ([L'onglet Details](#mds-st-details)).

### Modifier, archiver ou restaurer un type de service {#mds-st-edit needs="MOD-79 edit"}

1. En LIVE, sélectionnez le service dans la liste.
2. Appuyez sur **Edit** (« Modifier »), modifiez ce qu'il faut et appuyez sur **Save** (« Enregistrer »). La
   **Key** (« Clé ») ne peut pas être modifiée.
3. {needs="MOD-79 delete"} Pour cesser d'utiliser un service, appuyez sur **Archive** (« Archiver »), lisez
   ce que cela entraîne et appuyez sur **Archive Service Type** (« Archiver le type de service »).
4. Pour réutiliser un service archivé, cochez **Show archived** (« Afficher les archivés »), sélectionnez-le
   et appuyez sur **Restore** (« Restaurer »).

> **Important:** Un service archivé est masqué dans toutes les listes de choix : aucun nouveau dossier,
> aucun chiffrage ni aucun devis ne peut l'utiliser, et sa page sur votre site web est mise hors
> ligne. Les dossiers déjà ouverts le conservent.

Une nouvelle **Usual Duration** (« Durée habituelle ») donne leurs dates aux prochains dossiers. Les dossiers
déjà ouverts gardent les leurs. Un service livré avec le produit reste compté en jours, et un accord, comme la
représentation commerciale, en mois.

Un service **System** (« Système ») ne peut pas être archivé : il est livré avec le produit et d'autres
écrans s'appuient sur lui. Vous pouvez quand même le renommer.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Service type '<key>' already exists (« Le type de service “<key>” existe déjà ») | Un autre service a déjà cette clé | Choisissez une autre clé |
| A system service type cannot be archived (« Un type de service du système ne peut pas être archivé ») | Le service est livré avec le produit | Renommez-le si le nom ne vous convient pas, ou cessez de le proposer dans vos devis |
| Two characters, letters or digits, like SM (« Deux caractères, lettres ou chiffres, par exemple SM ») | Le code de référence n'est pas composé de deux lettres ou chiffres | Saisissez-en deux, par exemple `SM` |
| 365 at most. (« 365 au maximum. ») | La durée habituelle est trop longue | Saisissez un nombre de 1 à 365 |
| Service type not found (« Type de service introuvable ») | Le service a été supprimé pendant que la page était ouverte | Actualisez la page et sélectionnez-le de nouveau |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. (« Les types de service sont les mêmes en Live et en Test, et se modifient en Live. Passez en Live pour faire des modifications. ») | Vous êtes en TEST, où les types de service se lisent seulement | Passez en LIVE et faites-y la modification : TEST suit tout seul |

## L'onglet Milestones {#mds-st-milestones screen=/master/service-types?tab=Milestones}

L'onglet Milestones montre, dans l'ordre, les étapes avec lesquelles démarre chaque nouveau dossier de ce
service : le nom de chacune, sa part du temps, le nombre de jours que cela représente à peu près et son
responsable.

![Les jalons d'un service](shot:mds-st-milestones)

| Élément | Ce qu'il montre |
|---|---|
| Les étapes | Ce avec quoi démarre le prochain dossier |
| **Edit** (« Modifier ») et les trois points | Modifient une étape, la déplacent, en ajoutent une à côté ou la retirent ([Modifier les jalons d'un service](#mds-st-chain)) |
| **Scheduling Policy** (« Politique de planification ») | La politique propre à ce service : ce que deviennent les dates quand une étape finit en avance ou en retard, et combien de temps avant sa date une étape s'affiche **Due Soon** (« Échéance proche ») |

La même liste se trouve dans [Operations · Milestones](/operations/milestones), sous **Every Service**
(« Chaque service »).

Dans un dossier, chaque étape dit où elle en est :

| Elle affiche | Ce que cela signifie |
|---|---|
| **On Plan** (« Dans les temps ») | Sa date n'est pas encore proche |
| **Due Soon** (« Échéance proche ») | Sa date tombe dans les deux jours ouvrés, ou dans le délai fixé dans **Scheduling Policy** |
| **At Risk** (« À risque ») | Une étape avant elle est en retard : sa propre date peut glisser |
| **Late** (« En retard ») | Sa date est passée et elle n'est pas terminée |

Quand une étape est terminée, la fenêtre nomme la suivante, avec **Start the next one** (« Démarrer le jalon
suivant ») déjà coché. Décochez pour démarrer l'étape suivante plus tard.

### Donner à un service sa propre politique {#mds-st-policy needs="MOD-70 edit"}

1. Dans l'onglet **Milestones** du service, appuyez sur **Scheduling Policy** (« Politique de planification »).
2. Cochez **Give this service a policy of its own** (« Donner à ce service sa propre politique ») et réglez ce
   qui diffère de la politique que suivent tous les services.
3. Appuyez sur **Save Policy** (« Enregistrer la politique »).

| Réglage | Ce qu'il décide |
|---|---|
| **When a Stage Finishes Early** (« Quand une étape se termine en avance ») | **Hold the promise** (« Garder la date promise ») : la date donnée au client ne bouge pas. **Always pull the promise forward** (« Avancer aussi la date promise ») : elle avance avec le travail |
| **When a Promised Date Can No Longer Be Met** (« Quand une date promise ne peut plus être tenue ») | **Hold the date and raise the breach** (« Garder la date et signaler le retard ») : la date reste, et le responsable et le CEO sont prévenus. **Release the lock and move the date** (« Lever le verrou et déplacer la date ») : elle bouge avec le travail, et les mêmes personnes sont prévenues |
| **Due Soon Within (Working Hours)** (« Seuil « Échéance proche » (heures ouvrées) ») | Combien de temps avant sa date une étape s'affiche **Due Soon** : 19 heures ouvrées au départ, soit deux jours environ |
| **Empty Container Back After (Days)** (« Retour du conteneur vide après (jours) ») | Combien de jours après la livraison un conteneur vide est attendu en retour : 1 au départ |

### Choisir qui est prévenu d'un retard {#mds-st-late needs="MOD-70 edit"}

Praxis regarde chaque dossier ouvert de LIVE deux fois par jour, le matin et le soir, et prévient de ce qui
est devenu en retard depuis la fois précédente, par la cloche et par e-mail.

| Qui | Ce dont la personne est prévenue |
|---|---|
| Le responsable du dossier | Chaque étape de ses dossiers devenue en retard, et une date promise qui ne peut plus être tenue |
| Les rôles cochés sous **Also Tell** (« Informer aussi ») | La même chose, pour tous les dossiers, et le jour où un conteneur commence à coûter un supplément au port |
| Le CEO | Seulement une date promise qui ne peut plus être tenue, et le jour où un conteneur commence à coûter un supplément au port |

Le responsable du dossier est aussi averti avant qu'un conteneur commence à coûter un supplément au port, et
reçoit un rappel pour un conteneur vide à rendre.

Chaque personne reçoit un seul message à la fois, avec une liste quand plusieurs étapes sont en retard, et
n'est prévenue qu'une fois de chaque chose. Un travail terminé entre-temps n'est pas mentionné.

1. Appuyez sur **Scheduling Policy** (« Politique de planification ») en haut de **Service Types**
   (« Types de service »), à côté de **New Service Type** (« Nouveau type de service »).
   ![La politique de planification de tous les services](shot:mds-st-late)
2. Sous **Also Tell** (« Informer aussi »), cochez les rôles de votre entreprise. Chacun indique combien de
   personnes le détiennent. Operations et Sales sont cochés dès le départ.
3. Sous **Remind of an Empty Container** (« Rappeler un conteneur vide »), cochez les jours où le responsable
   reçoit un rappel : de **3 Days Before** (« 3 jours avant ») à **The Same Day** (« Le jour même »).
4. Cochez **Show the client our estimated dates too** (« Montrer aussi au client nos dates estimées ») si le
   portail client doit les montrer à côté des dates promises. La case n'est pas cochée au départ.
5. Appuyez sur **Save Policy** (« Enregistrer la politique »).

Chaque personne choisit si ces messages lui parviennent aussi par e-mail : la ligne est **Files & Deadlines**
(« Dossiers et échéances ») dans
[Choisir comment les notifications vous parviennent](#ws-notifications-preferences).

### Modifier les jalons d'un service {#mds-st-chain needs="MOD-31 create"}

1. En LIVE, ouvrez l'onglet **Milestones** (« Jalons ») du service.
2. Appuyez sur **Edit** (« Modifier ») sur une étape, modifiez-la et appuyez sur **Save Changes**
   (« Enregistrer les modifications »). Les trois points à côté la déplacent, ajoutent une étape avant ou après
   elle, ou la retirent.
   ![Modifier une étape d'un service](shot:mds-st-chain)

Il n'y a rien à publier : chaque modification est enregistrée aussitôt, et le prochain dossier démarre avec
elle. Les dossiers déjà ouverts gardent les étapes qu'ils ont reçues. Les parts totalisent toujours 100 %, car
les autres étapes s'adaptent. Toute la fenêtre, avec ses règles, est expliquée dans
[Les étapes d'un service](#ms-services).

Un service compte entre 1 et 15 étapes. La plupart ont une seule liste, **Main** (« Principal »). Deux sortes
de services ont plusieurs parties, parce qu'ils ne se terminent pas à une date de livraison :

| Service | Ses parties | Quand ses étapes sont attendues |
|---|---|---|
| Entreposage | **Inbound** (« Entrées »), **Steady (Cadence)** (« Régime courant (cadence) »), **Outbound** (« Sorties ») | Les entrées comptent depuis l'ouverture du dossier. Les sorties n'ont pas de date tant que l'ordre de sortie n'est pas terminé, puis comptent à partir de lui |
| Un accord compté en mois, comme la représentation commerciale | **Mandate** (« Mandat »), **Steady (Cadence)**, **Renewal** (« Renouvellement ») | Le mandat compte depuis l'ouverture du dossier. Le renouvellement se décide le jour où l'accord se termine |

Les étapes **Steady (Cadence)** reviennent chaque jour, semaine, mois, trimestre ou année : elles n'ont pas
de date et ne sont jamais en retard.

Une étape qui se termine quand le dossier est terminé ne se termine pas à la main : elle se clôt avec le
dossier.

Si des dossiers de ce service ont été ouverts avant qu'il ait des étapes, la page dit combien. Appuyez sur
**Give the Milestones** (« Donner les jalons ») et confirmez. Les dossiers terminés et annulés sont laissés tels
quels, et un dossier qui a déjà des jalons n'est pas touché.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| A service keeps at least one stage. (« Un service garde au moins une étape. ») | Vous avez voulu retirer la dernière | Ajoutez d'abord une autre étape |
| This service has no stages yet. Add them first. (« Ce service n'a pas encore d'étapes. Ajoutez-les d'abord. ») | Vous avez appuyé sur **Give the Milestones** et quelqu'un vient de retirer les étapes | Ajoutez les étapes, puis appuyez de nouveau |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. (« Les types de service sont les mêmes en Live et en Test, et se modifient en Live. Passez en Live pour faire des modifications. ») | Vous êtes en TEST, où les étapes se lisent seulement | Passez en LIVE et modifiez-les là : TEST suit tout seul |

## L'onglet Details {#mds-st-details screen=/master/service-types?tab=Details}

L'onglet Details définit ce qu'enregistre un dossier de ce service. Il se modifie en LIVE, et TEST suit
tout seul.

- **Equipment on the File** (« Équipement du dossier ») : cochez **This service moves containers** (« Ce
  service transporte des conteneurs ») si c'est le cas. Ses dossiers comptent alors leurs conteneurs par type
  et ont une place pour le numéro de chaque conteneur.
- Les champs : chaque champ que demande un dossier de ce service, son libellé en français et en anglais, son
  type, ce qu'il signifie (**Means** (« Signifie »)), s'il est **Required** (« Obligatoire ») et si le client le
  voit. Appuyez sur un libellé pour le corriger sur place, et sur **Add a Field** (« Ajouter un champ ») pour en
  ajouter un.
- **Client Sees** (« Vu par le client ») imprime le champ sur les documents du client une fois qu'il est rempli,
  et montre les principaux dans le portail client. Un document déjà émis ne change pas.
- Les choix d'un champ comme le régime douanier, l'incoterm ou l'unité de poids sont les mêmes pour tous les
  services. La fenêtre du champ les liste, avec un lien pour les modifier dans les
  [Référentiels d'exploitation](#mds-standards).
- **Filled Automatically** (« Rempli automatiquement ») signale un champ que personne ne saisit : le
  dossier le remplit. Les marques et numéros viennent des conteneurs, par exemple `02*40'HC`, ou du nombre
  de colis quand il n'y a pas de conteneur, par exemple `24*PKG`.
- La version en vigueur est en lecture seule. **New Version from Live** (« Nouvelle version depuis celle en
  vigueur ») en démarre une nouvelle à partir d'elle, si bien qu'une modification ne touche jamais les dossiers
  déjà ouverts. Modifiez la nouvelle, puis appuyez sur **Publish** (« Publier ») : les dossiers suivants demandent la nouvelle
  version.

Un champ livré avec le service peut être retiré (**Retire** (« Retirer »)) mais pas supprimé ; un champ que vous
avez ajouté peut être supprimé (**Delete** (« Supprimer »)) tant qu'aucun dossier ne l'a utilisé. Les deux
demandent d'abord confirmation.

## L'onglet Dictionary {#mds-st-dictionary screen=/master/service-types?tab=Dictionary}

L'onglet Dictionary liste les lignes du catalogue avec lesquelles ce service est vendu : ce sont les
lignes qu'un devis ou un chiffrage de ce service propose en premier.

![Les lignes avec lesquelles un service est vendu](shot:mds-st-dictionary)

| Colonne | Ce qu'elle montre |
|---|---|
| **Code** | Le code de la ligne. Appuyez dessus pour ouvrir la ligne dans le catalogue des frais |
| **Label** (« Libellé ») | Le nom de la ligne |
| **Core** (« Habituel ») | Coché pour une ligne que porte chaque devis de ce service ; décoché pour un supplément |
| **Category** (« Catégorie »), **Shipping Line** (« Compagnie maritime »), **Default Price** (« Tarif standard »), **Currency** (« Devise ») | La catégorie de la ligne, son transporteur, son tarif standard et sa devise |
| **State** (« État ») | Si la ligne est active |

{needs="MOD-79 edit"} Pour ajouter une ligne, cherchez-la sous **Add a Line to This Service** (« Ajouter une
ligne à ce service ») et choisissez-la. Pour en retirer une, appuyez sur **Remove** (« Retirer ») sur sa
rangée et confirmez : la ligne reste dans le catalogue, seul ce service cesse de la proposer.

Les lignes qui s'appliquent à toute opération sont listées sous le tableau, derrière **Also Applicable to
Any Service** (« Applicable aussi à tout service »), et ne peuvent pas être retirées ici.

[Vidéo : les lignes avec lesquelles un service est vendu](video:mds1-services-costs-rates@01:59)

## Les onglets Files, Commercial et Automation {#mds-st-files screen=/master/service-types?tab=Files}

**Files** (« Dossiers ») liste les 25 dossiers d'opérations les plus récents de ce service : référence,
client, statut, avancement des jalons, étape en cours, montant facturé et date d'ouverture. **See all in
Operations →** (« Tout voir dans Opérations → ») ouvre [Operations · Files](/operations/files) filtré sur
ce service. Une personne qui ne voit pas les chiffres financiers ne voit aucun montant facturé.

**Commercial** rassemble l'argent autour du service, dans votre devise de base : ce qui a été proposé en
devis, le taux de réussite, le coût prévu et le coût réel, ce qui a été facturé et la marge réalisée. En
dessous, **Sell** (« Vente »), **Bill** (« Facturation ») et **Spend** (« Dépenses ») listent les devis,
factures proforma, simulations de charges additionnelles, factures finales, avoirs, encaissements, chiffrages,
demandes de décaissement et factures fournisseurs de ses dossiers, chacun ouvrant son propre écran. Ce qui a
été facturé est compté après les avoirs.

![Les chiffres commerciaux d'un service](shot:mds-st-commercial)

**Automation** (« Automatisation ») indique ce qui se fait tout seul pour ce service : les jalons avec lesquels
s'ouvre un nouveau dossier, ce que l'IA Praxis peut faire avec les types de service, et qui peut les modifier.

**Assumptions** (« Réserves sur les délais ») contient les réserves sur les délais, montrées à un client à côté des
dates prévisionnelles, en français et en anglais. Comme **Milestones** (« Jalons »), il n'est montré qu'à la
personne qui peut voir les jalons. **Website** (« Site web »), quand votre entreprise
dispose du site web, contient la page publique du service.

[Vidéo : les chiffres commerciaux d'un service](video:mds1-services-costs-rates@02:19)

## Catalogue des frais {#mds-dictionary screen=/master/financial-dictionary}

Le catalogue des frais liste chaque montant que vous facturez et chaque coût que vous supportez, avec la
page de la ligne sélectionnée à côté de la liste. Chaque ligne de devis, de chiffrage, de bon de
commande, de demande de décaissement et de facture en provient.

![Le catalogue des frais et la page d'une ligne](shot:mds-dictionary)

| Élément | Ce qu'il montre |
|---|---|
| Le champ de recherche | Trouve une ligne par son code ou par son nom dans l'une ou l'autre langue. Il cherche parmi toutes les lignes, pas seulement celles qui sont affichées |
| **All** (« Tous »), **Revenue** (« Prestation »), **Expense** (« Dépense »), **Disbursement** (« Débours »), **Asset** (« Actif ») | N'affiche qu'un seul sens |
| **Show Inactive** (« Afficher les inactives ») | Liste aussi les lignes désactivées, marquées **Inactive** (« Inactif ») |
| **Sort by** (« Trier par ») | Trie la liste autrement, par exemple par dernière modification |
| La liste | Toutes les lignes, par code, avec leur sens et, en gris, le jour de leur dernière modification. Au-delà d'une page de lignes, la pagination se trouve en bas |
| **New Item** (« Nouvelle ligne ») | Ouvre le formulaire pour ajouter une ligne ([Ajouter une ligne au catalogue](#mds-dict-new)) |
| La roue dentée | Ouvre **Dictionary Settings** (« Paramètres du catalogue ») ([Paramètres du catalogue](#mds-dict-settings)) |
| Le ⋮ à côté de la roue dentée | Contient **Import** (« Importer ») ([Importer des lignes du catalogue](#mds-dict-import)) |

Le code d'une ligne indique son sens : `#R` pour une prestation, `#E` pour une dépense, `#D` pour un débours
(payé pour le client et refacturé à l'identique) et `#A` pour un actif, par exemple un dépôt qui vous est
rendu.

Un service que vous achetez pour le revendre, comme le fret maritime, terrestre ou aérien, a deux lignes sous
un même nom. `Fret Maritime` (`#R`) est ce que le client paie, avec votre marge et votre TVA. `Fret
Maritime (charge propre)` (`#E`) reçoit la facture du transporteur. Le tarif d'un transporteur peut être
défini sur l'une ou l'autre.

La page de la ligne montre ses noms, ses pastilles (sens, **Active** (« Actif ») ou **Inactive**), combien
de chiffrages, demandes de décaissement, factures, bons de commande et tarifs l'utilisent (appuyez sur l'un
d'eux pour les ouvrir, si votre rôle le permet), et ses onglets :

| Onglet | Ce qu'il montre |
|---|---|
| **Overview** (« Vue d'ensemble ») | Son identité et ses réglages commerciaux : tarif standard, rubrique client, unité, si elle est facturable, type de prestataire |
| **Spend** (« Dépenses ») | Ce qui a été dépensé sur cette ligne au cours d'une période ([L'onglet Spend](#mds-dict-spend)) |
| **Cost & Evolution** (« Coût et évolution ») | Ses tarifs dans le temps, par transporteur |
| **OHADA Posting** (« Comptabilisation OHADA ») | Ses règles de comptabilisation ([Les règles de comptabilisation](#mds-dict-posting)) |
| **Service Tiers** (« Types de service ») | Les services avec lesquels elle est vendue, et si elle y est habituelle ou en supplément |
| **Compliance** (« Justificatifs et TVA ») | Le justificatif qu'exige un paiement sur cette ligne |

Sur un téléphone, la liste occupe tout l'écran : appuyez sur une ligne pour ouvrir sa page, puis sur retour
pour revenir à la liste.

[Vidéo : le catalogue des frais et la page d'une ligne](video:mds1-services-costs-rates@02:38)
[Vidéo : la page d'une ligne sur un téléphone](video:mds1-services-costs-rates@05:15)

### Ajouter une ligne au catalogue {#mds-dict-new needs="MOD-05 create"}

1. Appuyez sur **New Item** (« Nouvelle ligne »). Le formulaire a trois étapes : **Basics** (« Général »), **Details**
   (« Détails ») et **Review** (« Vérification »).
   ![Le formulaire de nouvelle ligne](shot:mds-dict-new)
2. Choisissez sa **Direction** (« Nature ») : **Revenue** (« Prestation »), **Expense** (« Dépense »),
   **Disbursement** (« Débours ») ou **Asset** (« Actif »). Le code en découle.
3. Remplissez les informations de base :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Name (FR)** (« Nom (FR) ») | Le nom en français, tel qu'une facture l'imprime | Oui |
   | **Name (EN)** (« Nom (EN) ») | Le nom en anglais | Non |
   | **Category** (« Catégorie ») | Service, débours, frais généraux, actif ou autre | Oui |
   | **Sub-Category** (« Sous-catégorie ») | Un regroupement plus fin, tiré de votre liste dans les [Référentiels d'exploitation](#mds-standards) | Non |
   | **Client Heading** (« Rubrique client ») | La rubrique sous laquelle elle est imprimée sur une facture | Non |
   | **Applicability** (« Applicabilité ») | **Service-Scoped** (« Lié à des services ») (proposée avec ses services), **Any Operation** (« Toute opération »), ou **Overhead / Admin** (« Frais généraux / administration ») (jamais sur un dossier) | Oui |
   | **Service Types** (« Types de service »), ou **Suggested On** (« Proposée sur ») pour une ligne **Any Operation** | Les services sur lesquels **Suggest Charges** (« Suggérer des frais ») la propose. Cochez **Core** (« Habituel ») quand presque tous les dossiers de ce service en ont besoin. **Apply as Core** (« Ajouter aux frais habituels ») en ajoute plusieurs d'un coup : **All Services** (« Tous les services »), **All Sea** (« Tout le maritime »), **All Air** (« Tout l'aérien ») ou **All Land** (« Tout le terrestre », route et rail) | Pour une ligne **Service-Scoped** |

4. Définissez ses règles de comptabilisation sous **OHADA Posting** (« Comptabilisation OHADA »)
   ([Les règles de comptabilisation](#mds-dict-posting)).
5. Appuyez sur **Next** (« Suivant ») et remplissez les détails : son unité, si elle est **Billable**
   (« Facturable »), si **Justification Required** (« Justification exigée »), son **Receipt Requirement**
   (« Reçu à fournir »), et son **Standard Rate** (« Tarif standard ») si votre rôle peut définir des
   tarifs.
6. Appuyez sur **Next**, vérifiez la **Review** et appuyez sur **Create Item** (« Créer la ligne »).

Une ligne que vous ne refacturez pas à un client (frais bancaires, fournitures de bureau, transport de votre
propre personnel) n'est pas **Billable** : un chiffrage la compte, et un devis ou une facture la refuse. Une
ligne facturable a besoin d'une règle Sale, sinon aucune facture ne peut la porter.

[Vidéo : le formulaire de nouvelle ligne](video:mds1-services-costs-rates@03:16)

### Modifier ou désactiver une ligne {#mds-dict-edit needs="MOD-05 edit"}

1. Sélectionnez la ligne et appuyez sur **Edit** (« Modifier »).
2. Modifiez ce qu'il faut et appuyez sur **Save Changes** (« Enregistrer les modifications »).
3. {needs="MOD-05 delete"} Pour cesser d'utiliser une ligne, appuyez sur **Deactivate** (« Désactiver »),
   lisez ce qui l'utilise encore et appuyez sur **Deactivate Line** (« Désactiver la ligne »).

Changer la **Direction** (« Nature ») d'une ligne lui donne un nouveau code, et demande d'abord confirmation : son ancien
numéro est libéré. Passer une ligne en **Overhead / Admin** (« Frais généraux / administration ») la retire des services qui la proposent, après
confirmation aussi. Une ligne désactivée n'est plus proposée sur les nouveaux documents ; les documents qui la
portent déjà la conservent. Si une nouvelle ligne d'une fiche de coût, d'un devis ou d'une facture la nomme encore,
l'enregistrement est refusé et le message indique la ligne à utiliser à la place.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| A billable line needs a Sale rule, or no invoice can carry it. Add a Sale rule, or untick Billable. (« Une ligne facturable demande une règle Vente, sinon aucune facture ne peut la porter. Ajoutez une règle Vente, ou décochez “Facturable”. ») | La ligne est facturable et n'a pas de règle Sale | Appuyez sur **+ Rule** (« + Règle ») et ajoutez une règle Sale, ou décochez **Billable** (« Facturable ») |
| Every posting rule needs a debit and a credit account. (« Chaque règle de comptabilisation demande un compte au débit et un compte au crédit. ») | Il manque un compte à une règle | Choisissez les deux comptes |
| Add at least one posting rule. (« Ajoutez au moins une règle de comptabilisation. ») | La ligne n'a aucune règle | Appuyez sur **+ Rule** |
| Account <code> cannot be posted to: it is a heading or is not in your chart of accounts. Pick an account under it. (« Rien ne peut être imputé au compte <code> : c'est un compte de regroupement, ou il n'est pas dans votre plan comptable. Choisissez un de ses sous-comptes. ») | Le compte est un compte de regroupement | Choisissez un compte en dessous |
| Account <code> belongs to one client or supplier, and this line is used for all of them. Choose the general account: 4111 for clients, 4011 for suppliers. (« Le compte <code> est celui d'un seul client ou fournisseur, alors que cette ligne sert pour tous. Choisissez le compte général : 4111 pour les clients, 4011 pour les fournisseurs. ») | Une règle nomme le compte propre à un seul tiers | Choisissez le compte général : 4111 pour les clients, 4011 pour les fournisseurs |
| That client heading is no longer in use. Pick another heading, or leave it empty. (« Cette rubrique client n'est plus utilisée. Choisissez-en une autre, ou laissez le champ vide. ») | La rubrique a été désactivée dans les référentiels d'exploitation | Choisissez une autre rubrique |
| That provider kind is not in your list. Add it in Operating Standards first. (« Ce type de prestataire n'est pas dans votre liste. Ajoutez-le d'abord dans les Référentiels d'exploitation. ») | Ce type de prestataire ne fait pas partie des vôtres | Ajoutez-le dans les [Référentiels d'exploitation](#mds-standards), dans la liste **Provider Kinds** (« Types de prestataire ») |
| The line could not be given a code just now. Please save again. (« La ligne n'a pas pu recevoir de code. Enregistrez à nouveau. ») | Deux lignes ont été enregistrées au même moment | Appuyez de nouveau sur **Save Changes** (« Enregistrer les modifications ») |

### Les règles de comptabilisation {#mds-dict-posting needs="MOD-05 edit"}

Une règle de comptabilisation indique sur quels comptes une ligne est comptabilisée dans un contexte :
**Sale** (« Vente ») (sur une facture au client), **Purchase** (« Achat ») (sur la facture d'un
fournisseur) ou **Disbursement** (« Débours ») (payé pour le client et refacturé à l'identique). Une ligne
a au plus une règle par contexte.

![Les règles de comptabilisation d'une ligne](shot:mds-dict-posting)

1. Dans le formulaire de la ligne, appuyez sur **+ Rule** (« + Règle »). Le prochain contexte libre est
   choisi pour vous.
2. Choisissez les comptes **Debit** (« Débit ») et **Credit** (« Crédit »). La liste montre la classe sur
   laquelle un contexte comptabilise habituellement ; appuyez sur **browse all** pour tout autre compte.
   Pour ce que les clients doivent et ce que vous devez aux fournisseurs, choisissez le compte général, 4111
   ou 4011, jamais le compte d'un seul client ou d'un seul fournisseur.
3. Choisissez son **Tax Code** (« Code de taxe ») quand la ligne porte de la TVA. Une règle **Sale** propose la
   TVA collectée ; une règle **Purchase** propose la TVA déductible d'une facture fournisseur.
4. Appuyez sur **Save Changes** (« Enregistrer les modifications »).

Le formulaire propose des règles pour une nouvelle ligne à partir de son sens et de sa catégorie, et pour
une ligne facturable il propose aussi la règle Sale. Vérifiez-les avant d'enregistrer. Une personne qui
tient le catalogue sans le plan comptable choisit quand même ses comptes dans la liste ; **Create
Account** (« Créer le compte ») n'est proposé qu'à la personne qui peut en ajouter un.

> **Tip:** Une facture qui refuse une ligne la nomme : *Line #E002 Bank Charges has no Sale rule, so it
> cannot be posted on this document.* Ouvrez cette ligne ici et ajoutez la règle.

[Vidéo : les règles de comptabilisation d'une ligne](video:mds1-services-costs-rates@03:09)

### L'onglet Spend {#mds-dict-spend}

Spend montre ce qui a été dépensé sur une ligne au cours d'une période, dans votre devise de base : ce qui
est **Estimated** (« Estimé ») sur les chiffrages, ce qui est **Committed** (« Engagé ») sur les bons
de commande et les demandes de décaissement pas encore comptabilisés, et ce qui est **Actual** (« Réel ») dans le
grand livre.

1. Choisissez la période : **This month** (« Ce mois-ci »), **Quarter** (« Trimestre »), **12 months** (« 12 mois ») ou
   **Custom** (« Personnalisé »).
2. Pour la restreindre à un dossier, cherchez-le dans **Operations file** (« Dossier d'opérations »).
3. Appuyez sur un chiffre pour lister ses documents sous **Underlying Documents** (« Documents
   sous-jacents »).

Vous ne voyez que les documents des écrans que vous pouvez ouvrir : les chiffrages avec Costing, les
bons de commande avec Procurement, les demandes de décaissement avec Payment Requests, les chiffres du grand livre
avec la visibilité financière. Quand quelque chose est laissé de côté, l'onglet le signale. Un document dans
une devise sans taux de change à sa date est exclu des totaux et compté à part.

### Importer des lignes du catalogue {#mds-dict-import needs="MOD-05 create"}

1. Appuyez sur le ⋮ à côté de la roue dentée, puis sur **Import** (« Importer »).
2. Appuyez sur **1 · Download Template** (« 1 · Télécharger le modèle ») et remplissez-le, une ligne par
   rangée.
3. Appuyez sur **2 · Upload Filled Sheet** (« 2 · Importer la feuille remplie ») et choisissez le fichier.
4. Vérifiez l'aperçu : chaque rangée est valide ou refusée, avec la raison. Un nom déjà présent dans le
   catalogue est signalé, pour que la même feuille ne soit pas importée deux fois.
5. Appuyez sur **3 · Commit** (« 3 · Valider »), qui compte les rangées valides. **Export Rejected Rows (.xlsx)** (« Exporter les lignes rejetées (.xlsx) ») télécharge les rangées refusées pour que vous les corrigiez.

Seules les 2 000 premières rangées d'une feuille sont lues. La rangée d'exemple du modèle est ignorée. Un
prix figurant dans la feuille n'est importé que si votre rôle peut définir des tarifs ; sinon les lignes
sont importées sans lui, et l'aperçu le signale.

### Paramètres du catalogue {#mds-dict-settings needs="MOD-05 edit"}

La roue dentée ouvre **Dictionary Settings** (« Paramètres du catalogue »), qui a deux onglets :

| Onglet | À quoi il sert |
|---|---|
| **Lines to Pair** (« Lignes à apparier ») | Relie les deux lignes d'un même service : celle facturée au client et votre propre coût. Choisissez l'autre ligne, ou appuyez sur **Stands alone** (« Ligne autonome ») quand il n'y en a pas |
| **Posting Review** (« Revue des imputations ») | Compare les comptes de chaque ligne avec ceux que propose Praxis. Appuyez sur **Start the review** (« Lancer la revue »), puis sur **Open in edit** (« Ouvrir en modification ») sur une ligne pour la corriger |

Les sous-catégories, les unités, les rubriques client et les autres listes dans lesquelles choisissent les
formulaires du catalogue sont dans les [Référentiels d'exploitation](#mds-standards). Un lien dans la fenêtre
les ouvre.

## Tarifs {#mds-rates screen=/master/expense-rates}

Expense Rates contient ce que vous coûte chaque ligne du catalogue, par transporteur et par type de
conteneur. Un chiffrage le lit : pour une ligne, un transporteur et un type de conteneur, il prend
le tarif le plus récent en vigueur à sa date, et à défaut le tarif standard de la ligne.

![La grille de tarifs d'une ligne](shot:mds-rates)

| Élément | Ce qu'il montre |
|---|---|
| Le champ de recherche, les sens et **Sort by** (« Trier par ») | Trouvent une ligne, comme dans le catalogue. La pagination de la liste se trouve en bas |
| **Rate History** (« Historique des tarifs ») | Ouvre la ligne sur l'onglet **Cost & Evolution** (« Coût et évolution ») du catalogue |
| **Standard Rate** (« Tarif standard ») | Le tarif appliqué quand aucun tarif de transporteur ne s'applique |
| **Sea Carriers** (« Transporteurs maritimes »), **Air Carriers** (« Transporteurs aériens »), **Land** (« Transporteurs terrestres »), **Authorities** (« Douane et port »), **Other** (« Autre ») | Une grille par type de transporteur : une rangée par transporteur, une colonne par type de conteneur pour une ligne qui varie selon le type de conteneur |
| Une cellule | Le tarif en vigueur, ou **Set** (« Définir ») quand il n'y en a pas. Un tarif prévu pour plus tard s'affiche en dessous, par exemple *From 01 Jan 2027: 1,720,000* |
| **Apply One Rate to All** (« Appliquer un tarif à tous ») | Définit un même tarif pour plusieurs transporteurs à la fois ([Appliquer un tarif à plusieurs transporteurs](#mds-rate-apply)) |
| **Add Carrier** (« Ajouter un transporteur ») ou **Add Authority** (« Ajouter une autorité ») | Ajoute celui qui manque, sous son type, pour la personne qui peut ajouter aux référentiels d'exploitation |
| La roue dentée, **Carriers & Authorities** (« Transporteurs et autorités ») | Ouvre les transporteurs et les autorités que listent les grilles, dans les référentiels d'exploitation ([Les transporteurs et les autorités](#mds-carriers)) |
| Le ⋮ | Contient **Import** (« Importer ») ([Importer des tarifs](#mds-rate-import)) |

Une ligne marquée **Varies by Container Type** (« Varie selon le type de conteneur ») a une colonne par type
de conteneur, après **Any Type** (« Tout type »). Seuls les transporteurs actifs sont listés.

[Vidéo : la grille de tarifs d'une ligne](video:mds1-services-costs-rates@03:38)

### Définir un tarif {#mds-rate-set needs="MOD-10 edit"}

Un tarif n'est jamais modifié une fois entré en vigueur : un nouveau tarif le clôt la veille, si bien que
l'historique reste complet.

1. Sélectionnez la ligne et ouvrez l'onglet du type de transporteur.
2. Appuyez sur la cellule du transporteur et du type de conteneur. La boîte de dialogue affiche le
   **Current Rate** (« Taux actuel »), et le **Next Rate** (« Prochain tarif ») s'il y en a un prévu pour
   plus tard.
   ![Définir un tarif](shot:mds-rate-set)
3. Saisissez le **Rate** (« Taux »). Choisissez une autre devise avec **Other Currency** (« Autre
   devise ») s'il ne s'agit pas de votre devise de base.
4. Cochez **Price includes VAT** (« Prix TTC (TVA incluse) ») si le montant dont vous disposez inclut la
   TVA : le tarif conservé est le montant hors TVA. Un débours n'a pas cette case, car un débours ne porte
   aucune TVA de votre part.
5. Choisissez **Effective From** (« En vigueur à partir du »), le jour où le tarif commence. En dessous, la
   boîte de dialogue indique ce qu'il advient du tarif actuel.
6. Ajoutez une **Note** si c'est utile, et appuyez sur **Save Rate** (« Enregistrer le tarif »).

Enregistrer un tarif avec le même jour de début que le tarif actuel le remplace : cela corrige un tarif
saisi le jour même. Un tarif prévu pour un jour ultérieur clôt le tarif actuel la veille.

Pour annuler un tarif prévu pour plus tard, ouvrez sa cellule et appuyez sur **Withdraw Rate** (« Retirer
le tarif »), puis confirmez. Le tarif actuel reste en vigueur après ce jour. Un tarif entré en vigueur ne
peut pas être retiré : définissez-en un nouveau.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| A rate from <date> is already set here. Withdraw it first, or start this rate after that day. (« Un tarif en vigueur à partir du <date> est déjà défini ici. Retirez-le d'abord, ou faites commencer celui-ci après cette date. ») | Un tarif prévu pour plus tard bloque le vôtre | Retirez-le, ou faites commencer le vôtre après ce jour |
| This rate has been in force since <date> and cannot be changed. Set a new rate from a later day. (« Ce tarif est en vigueur depuis le <date> et ne peut pas être modifié. Définissez un nouveau tarif à partir d'une date ultérieure. ») | Vous avez choisi le jour de début d'un tarif déjà en vigueur | Choisissez une date **Effective From** (« En vigueur à partir du ») ultérieure |
| This rate has been in force since <date>, so it cannot be withdrawn. Set a new rate instead. (« Ce tarif est en vigueur depuis le <date> : il ne peut pas être retiré. Définissez plutôt un nouveau tarif. ») | Seul un tarif prévu pour plus tard peut être retiré | Définissez un nouveau tarif à partir du jour où il doit changer |
| A disbursement is always entered HT: it carries no VAT of ours, so “Price includes VAT” does not apply to it. (« Un débours est toujours saisi hors taxe : il ne porte pas notre TVA, donc “Prix TTC (TVA incluse)” ne s'y applique pas. ») | La ligne est un débours | Décochez **Price includes VAT** (« Prix TTC (TVA incluse) ») |
| No VAT rate is set up for this line, so a VAT-inclusive price cannot be converted. Enter the HT figure instead. (« Aucun taux de TVA n'est défini pour cette ligne : un prix TTC ne peut pas être converti. Saisissez plutôt le montant hors taxe. ») | La ligne n'a pas de code de taxe | Saisissez le montant hors TVA, ou donnez un code de taxe à la ligne |
| Set the company's base currency first, or name a currency for this rate. (« Définissez d'abord la devise de base de l'entreprise, ou indiquez une devise pour ce tarif. ») | Votre entreprise n'a pas encore de devise de base | Choisissez une devise avec **Other Currency** (« Autre devise ») |
| The rate cannot be negative. (« Le tarif ne peut pas être négatif. ») | Le tarif est inférieur à zéro | Saisissez zéro ou plus |

[Vidéo : définir un tarif pour plus tard](video:mds1-services-costs-rates@04:00)
[Vidéo : retirer un tarif prévu pour plus tard](video:mds1-services-costs-rates@04:35)

### Appliquer un tarif à plusieurs transporteurs {#mds-rate-apply needs="MOD-10 edit"}

1. Ouvrez l'onglet du type de transporteur et appuyez sur **Apply One Rate to All** (« Appliquer un tarif à
   tous »).
2. Choisissez le **Container Type** (« Type de conteneur »), saisissez le **Rate** (« Taux »), sa
   **Currency** (« Devise ») et **Effective From** (« En vigueur à partir du »).
3. Tous les transporteurs sont cochés : décochez ceux qui facturent autrement.
4. Appuyez sur **Apply to** (« Appliquer à »), qui compte les transporteurs cochés.

Le tarif actuel de chaque transporteur coché est clos la veille.

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Tick at least one carrier. (« Cochez au moins un transporteur. ») | Aucun transporteur n'est coché | Cochez-en un ou plusieurs |

### Importer des tarifs {#mds-rate-import needs="MOD-10 create"}

1. Appuyez sur le ⋮, puis sur **Import** (« Importer »).
2. Appuyez sur **Download Template** (« Télécharger le modèle ») et remplissez-le : un tarif par rangée,
   avec le code de la ligne, le transporteur, le type de conteneur, le tarif, sa devise et sa date
   **Effective from** (« En vigueur à partir du ») au format `dd/mm/yyyy`.
3. Appuyez sur **Upload Filled Sheet** (« Importer la feuille remplie ») et choisissez le fichier.
4. Vérifiez l'aperçu : rangées **All** (« Tous »), **Valid** (« Valide ») ou **Rejected** (« Rejeté »),
   chaque rangée refusée avec sa raison.
5. Appuyez sur le bouton qui se termine par **Valid Rows** (« lignes valides »), qui les compte.

Les rangées sont chargées de la plus ancienne à la plus récente, selon la même règle que la grille : chaque
tarif clôt le précédent la veille de son début. Une rangée sans devise prend votre devise de base.

## Référentiels d'exploitation {#mds-standards screen=/master/operating-standards}

**Operating Standards** (« Référentiels d'exploitation ») réunit sur une page les listes dans lesquelles
choisit chaque formulaire. Une modification ici s'affiche aussitôt sur chaque dossier, chaque devis et chaque
tarif. Tout le monde peut les lire ; seule la personne qui détient le droit sur les référentiels
d'exploitation peut y ajouter et les modifier.

![Les régimes douaniers dans les référentiels d'exploitation](shot:mds-standards)

Les listes sont à gauche, en quatre groupes. Sur un téléphone, choisissez-en une dans **List** (« Liste »), en
haut.

| Groupe | Ses listes |
|---|---|
| **Customs & Shipping** (« Douane et transport ») | **Customs Regimes** (« Régimes douaniers »), **Incoterms**, **Container Types** (« Types de conteneur »), **Load Modes** (« Modes de chargement »), **Weight Units** (« Unités de poids ») |
| **Carriers** (« Transporteurs ») | **Carriers & Authorities** (« Transporteurs et autorités »), **Provider Kinds** (« Types de prestataire ») |
| **Documents** | **Document Types** (« Types de documents ») |
| **Charges** (« Frais ») | **Sub-Categories** (« Sous-catégories »), **Units** (« Unités »), **Proof Sources** (« Sources de justificatif »), **Client Headings** (« Rubriques client ») |

L'ⓘ à côté du nom d'une liste dit à quoi elle sert et où elle est utilisée. Chaque liste montre :

| Élément | Ce qu'il montre |
|---|---|
| Le champ de recherche | Trouve une valeur par son code ou par son nom |
| **Sort by** (« Trier par ») | Trie la liste autrement, par exemple par dernière modification |
| **All** (« Tous »), **Import**, **Export** | Sur **Customs Regimes** seulement : n'affiche qu'un sens |
| **Code**, **Name** (« Nom ») | Le code, et le nom dans les deux langues. Un régime douanier a son code **CAMCIS** et son **Old Code** (« Ancien code ») |
| Les autres colonnes | Ce dont cette liste a besoin : **When to Use It** (« Quand l'utiliser ») pour un régime ou un incoterm, **TEU** (« EVP ») et **Size Key** (« Taille ») pour un type de conteneur, **Kilograms in One** (« Kilogrammes par unité ») pour une unité de poids |
| **Status** (« Statut ») | **Active** (« Actif ») ou **Inactive** (« Inactif »). **System** (« Système ») signale une valeur livrée avec le produit |
| ↑ et ↓ | Sur **Client Headings** seulement : l'ordre dans lequel les rubriques sont imprimées sur les devis et les factures |

### Ajouter une valeur à une liste {#mds-standard-new needs="MOD-84 create"}

1. Appuyez sur la liste, à gauche.
2. Appuyez sur le bouton en haut à droite, par exemple **New Customs Regime** (« Nouveau régime douanier ») ou
   **New Container Type** (« Nouveau type de conteneur »).
   ![La fenêtre d'un nouveau régime douanier](shot:mds-standard-new)
3. Remplissez la fenêtre. **Name (FR)** (« Nom (FR) ») est toujours nécessaire, et **Name (EN)**
   (« Nom (EN) ») est le nom qu'affiche un formulaire en anglais. Le reste dépend de la liste :

   | Liste | Ce qu'elle demande aussi |
   |---|---|
   | **Customs Regimes** | Le **CAMCIS Code** (« Code CAMCIS »), l'**Old Code** ou les deux, la **Direction** (« Sens »), et **When to Use It** dans chaque langue |
   | **Incoterms** | Les trois lettres, s'il vaut pour **Sea and Inland Waterway Only** (« Mer et voies navigables uniquement »), et **When to Use It** |
   | **Container Types** | Un **Code**, le **TEU**, la **Size Key** qui sert à trouver ses tarifs, la **Family** (« Famille »), les autres noms sous lesquels on le connaît et le **Marks Token** (« Marque imprimée ») imprimé dans les marques et numéros |
   | **Weight Units** | Le **Symbol** (« Symbole ») écrit après un chiffre, et les **Kilograms in One** |
   | Les autres listes | Un code. Laissez-le vide : il est formé à partir du nom |

4. Appuyez sur **Add to the List** (« Ajouter à la liste »). Chaque formulaire propose la valeur aussitôt.

### Modifier ou désactiver une valeur {#mds-standard-edit needs="MOD-84 edit"}

1. Appuyez sur **Edit** (« Modifier ») sur sa rangée, modifiez ce qu'il faut et appuyez sur **Save Changes**
   (« Enregistrer les modifications »). Un code ne peut pas être modifié plus tard, sauf le
   **CAMCIS Code** (« Code CAMCIS ») d'un régime. Le nom d'un incoterm et le
   poids d'une unité livrés avec le produit ne peuvent pas être modifiés non plus.
2. Pour cesser de proposer une valeur, appuyez sur **Deactivate** (« Désactiver ») sur sa rangée et confirmez.
   Ce qui l'utilise déjà la conserve.
3. Pour la proposer de nouveau, appuyez sur **Activate** (« Activer »).

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| The code <code> is already in this list. If it does not show, it was deactivated: activate it again. (« Le code <code> est déjà dans cette liste. S'il n'apparaît pas, il a été désactivé : réactivez-le. ») | La valeur existe déjà | Trouvez-la dans la liste et appuyez sur **Activate** si elle affiche **Inactive** |
| Enter the French name. (« Saisissez le nom en français. ») | **Name (FR)** est vide | Saisissez-le |
| Enter at least one of the two codes. (« Saisissez au moins l'un des deux codes. ») | Un régime douanier n'a ni code CAMCIS ni ancien code | Saisissez celui que vous avez |
| An Incoterm code has 3 letters, like FOB. (« Un code Incoterm compte 3 lettres, comme FOB. ») | Le code ne compte pas trois lettres | Corrigez-le |
| A container type needs a TEU greater than 0. (« Un type de conteneur doit avoir un EVP supérieur à 0. ») | **TEU** est vide ou à zéro | Saisissez-le, par exemple `1` pour un conteneur de 20 pieds |
| A container type needs a size: its rates are looked up by it. (« Un type de conteneur doit avoir une taille : elle sert à trouver ses tarifs. ») | **Size Key** est vide | Saisissez-la, par exemple `20` |
| Say what one weighs in kilograms, more than 0. (« Indiquez ce qu'une unité pèse en kilogrammes, plus de 0. ») | **Kilograms in One** est vide ou à zéro | Saisissez-le, par exemple `1000` pour une tonne |

### Les transporteurs et les autorités {#mds-carriers needs="MOD-84 view"}

**Carriers & Authorities** (« Transporteurs et autorités ») liste ceux qui transportent ou manutentionnent la
marchandise et ceux qui fixent un tarif officiel : ce sont les rangées des grilles de
[Tarifs](#mds-rates). Choisissez un **Kind** (« Type ») pour n'en voir qu'un : **Shipping Line** (« Compagnie
maritime »), **Airline** (« Compagnie aérienne »), **Haulier** (« Transporteur routier »), **Rail Operator** (« Opérateur ferroviaire »),
**Barge Operator** (« Opérateur fluvial »), **Courier** (« Messagerie »), **Port Authority** (« Autorité portuaire »), **Customs
Authority** (« Autorité douanière ») ou **Other** (« Autre »).

1. {needs="MOD-84 create"} Pour en ajouter un, appuyez sur **New Carrier or Authority** (« Nouveau transporteur
   ou autorité »), saisissez son **Name** (« Nom »), choisissez son **Kind** et appuyez sur **Add to the List**
   (« Ajouter à la liste »). Laissez **Code** vide : il est formé à partir du nom. **Carrier Code** (« Code
   transporteur ») est son code international, par exemple celui par lequel commence un connaissement ou une
   lettre de transport aérien.
2. {needs="MOD-84 edit"} Pour cesser d'en utiliser un, appuyez sur **Deactivate** (« Désactiver ») sur sa
   rangée et confirmez.

La personne qui ouvre des dossiers d'opérations peut aussi ajouter un transporteur depuis le dossier, avec son
nom et son type. Il s'affiche ensuite ici, prêt à recevoir ses tarifs.

> **Important:** Les nouveaux chiffrages cessent d'utiliser les tarifs d'un transporteur désactivé.
> Les chiffrages déjà établis conservent leurs montants.

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| The code <code> is already used by another carrier or authority of this kind. (« Le code <code> est déjà utilisé par un autre transporteur ou une autre autorité de ce type. ») | Deux transporteurs d'un même type ne peuvent pas partager un code | Choisissez un autre code |
| Type a name. (« Saisissez un nom. ») | **Name** est vide | Saisissez-le |

[Vidéo : les transporteurs et les autorités](video:mds1-services-costs-rates@05:04)

#### Voir aussi

- [Données de base · Clients, fournisseurs et entités juridiques](/master/clients)
- [Operations · Milestones](/operations/milestones)

```legend mds-service-types
1: Ajoute un service
2: Liste aussi les services archivés
3: Modifie ses noms et ses réglages
4: Ce dont le service a encore besoin
```

```legend mds-st-milestones
1: Modifie cette étape
2: La déplace, en ajoute une à côté ou la retire
```

```legend mds-st-late
1: Cochez les rôles à prévenir des retards
2: Garde votre choix
```

```legend mds-st-chain
1: Les autres étapes s'y adaptent
2: Le prochain dossier démarre avec
```

```legend mds-st-dictionary
1: Ouvre la ligne dans le catalogue
2: Cesse de la proposer avec ce service
```

```legend mds-st-commercial
1: Ses devis et ses factures proforma
2: Ses chiffrages, ses demandes de décaissement et ses factures fournisseurs
```

```legend mds-dictionary
1: Ajoute une ligne
2: Liste aussi les lignes désactivées
3: Modifie la ligne
4: Cesse de la proposer sur les nouveaux documents
```

```legend mds-dict-new
1: Le sens, dont découle le code
2: Ses services, plusieurs d'un coup
3: Les détails, puis la vérification
```

```legend mds-dict-posting
1: Les règles de comptabilisation de la ligne
```

```legend mds-rates
1: Ses tarifs dans le temps
2: Un même tarif pour plusieurs transporteurs
3: Le tarif en vigueur, et un tarif prévu pour plus tard
4: Les transporteurs et les autorités pour qui un tarif peut être défini
```

```legend mds-rate-set
1: Le nouveau tarif
2: Le jour où il commence
3: L'enregistre
```

```legend mds-standards
1: Une autre liste
2: Trouve un code ou un nom
3: En ajoute un
```

```legend mds-standard-new
1: Le code actuel, l'ancien, ou les deux
2: Chaque formulaire le propose aussitôt
```
