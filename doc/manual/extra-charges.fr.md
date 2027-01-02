---
title: Charges additionnelles d'un import maritime
summary: Ce que coûte un import maritime quand ses conteneurs restent trop longtemps au port ou reviennent en retard, avant l'arrivée de la facture, et comment le porter sur un chiffrage, un devis ou un PDF.
---

Un conteneur qui reste trop longtemps au port coûte de l'argent chaque jour, et un conteneur vide rendu en
retard aussi. Praxis compte ces charges pour vous : jusqu'à quand tout est gratuit, ce qui est dû
aujourd'hui, ce que chaque jour de plus ajoute, et le total pour le jour que vous voulez essayer. Cela concerne
les imports maritimes livrés dans le pays et ceux qui continuent vers le Tchad ou la République centrafricaine.

Utilisez le dossier d'opérations quand il existe : il connaît déjà sa compagnie maritime, son port et ses
conteneurs. Utilisez le simulateur de Sales & CRM avant l'ouverture d'un dossier, par exemple pour répondre à un
client qui demande un prix.

## Ce qui est compté {#xc-charges needs="MOD-28 view or MOD-29 view"}

| Charge | Qui la facture | Quand |
|---|---|---|
| **Demurrage** (« Surestaries ») | La compagnie maritime | Chaque jour où le conteneur reste au port après ses jours de franchise |
| **Storage** (« Magasinage ») | Le port | Chaque jour après les jours de franchise du port. À Douala, seuls les jours ouvrables comptent |
| **Yard Occupancy** (« Encombrement ») | Le port | Une fois par conteneur, quand il reste plus de 15 jours à Douala |
| **Reefer Plugging** (« Branchement frigo ») | Le port | Chaque jour où un conteneur frigorifique est branché |
| **Detention** (« Détention ») | La compagnie maritime | Chaque jour de retard du conteneur vide |

La compagnie maritime compte le jour du déchargement comme premier jour de franchise. Le port compte à partir du
lendemain. Les jours de franchise dépendent de la compagnie maritime, du genre de conteneur et de sa destination.

### Qui fait quoi {#xc-who}

Voici les droits d'une nouvelle entreprise. Votre administrateur peut les modifier.

| Qui | Ce qu'il peut faire |
|---|---|
| Les ventes | Calculer les charges dans le simulateur, et les ajouter à un devis. Les ventes ne peuvent pas ouvrir un dossier d'opérations |
| Les opérations | Voir les charges d'un dossier, modifier ses dates, et mettre à jour son chiffrage. Les opérations ne peuvent pas les ajouter à un devis |
| La direction, les Finances | Voir les deux. Elles confirment les tarifs |
| Le DG | Tout |

Quand les charges d'un dossier doivent aller sur un devis, les opérations donnent donc aux ventes la compagnie maritime, le port,
le jour de déchargement et les conteneurs. Les ventes les saisissent dans le simulateur, et y appuient sur **Add to a Quotation**
(« Ajouter à un devis »).

### Lire le mot Estimate {#xc-estimate needs="MOD-28 view or MOD-29 view"}

Un **Estimate** (« Estimation ») rouge à côté des charges signifie qu'un tarif ou une date n'est pas certain.
Appuyez sur le ⓘ à côté pour savoir pourquoi :

| Raison | Que faire |
|---|---|
| The shipping line's own rates are not entered. « Les tarifs propres à la compagnie maritime ne sont pas saisis. » | Les tarifs d'une autre compagnie sont utilisés. Saisissez les bons : [Tenir les tarifs à jour](#xc-rates-edit) |
| The port's own rates are not confirmed. « Les tarifs propres au port ne sont pas confirmés. » | Comparez-les à la liste de prix du port, puis enregistrez-les |
| Some containers have no unloading date, so the ship's arrival is used. « Certains conteneurs n'ont pas de date de déchargement : l'arrivée du navire est utilisée. » | Saisissez **Discharged** (« Déchargé ») sur chaque conteneur du dossier. S'il n'y a pas de case pour cela, le service compte seulement ses conteneurs par type : voir [L'onglet Details](#mds-st-details) |
| Some empty containers came back with no day out of the port, so the day they came back is used. « Des conteneurs vides sont revenus sans date de sortie du port : la date de leur retour est utilisée. » | Saisissez **Out of Port** (« Sortie du port ») sur ces conteneurs |
| No container has its own day out of the port, so the day given on the empty container's stage is used for all of them. « Aucun conteneur n'a sa propre date de sortie du port : la date indiquée à l'étape du conteneur vide est utilisée pour tous. » | Saisissez **Out of Port** (« Sortie du port ») sur chaque conteneur |
| The destination was not recognised. « La destination n'a pas été reconnue. » | Choisissez vous-même la **Destination** |
| No place of delivery was given, so the port's own area is used. « Aucun lieu de livraison n'est indiqué : la zone du port est utilisée. » | Saisissez le lieu de livraison sur le dossier, ou choisissez vous-même la **Destination** |
| A container type does not say its size, so 40' is used. « Un type de conteneur ne précise pas sa taille : le 40' est utilisé. » | Choisissez un type de conteneur qui indique 20' ou 40' |

Sans le mot **Estimate**, tous les tarifs et toutes les dates utilisés sont confirmés.

## Les charges additionnelles d'un dossier {#xc-file needs="MOD-29 view"}

Ouvrez le dossier depuis [Operations · Files](/operations/files), puis son onglet **Extra Charges** (« Charges
additionnelles »). Il est aussi derrière les trois points, **Operations file actions** (« Actions du dossier d'opérations »). Il s'affiche pour un import
maritime, et pour un transit routier vers un pays voisin. Vous ne saisissez rien : les montants viennent du dossier.

| Ce que vous voyez | Ce que cela signifie |
|---|---|
| **Free Until** (« Franchise jusqu'au ») | Le dernier jour de franchise au port, pour le conteneur dont la franchise se termine en premier. **Reefer Plugging** (« Branchement frigo ») n'a pas de franchise : il est facturé dès le premier jour |
| **Cost Today** (« Coût aujourd'hui ») | Ce qui est dû aujourd'hui, hors TVA |
| **Each Extra Day** (« Chaque jour de plus ») | Ce qu'un jour de plus au port ajoute, hors TVA |
| **Estimated Gate-Out** (« Date de sortie du port prévue ») | Le jour où vous attendez la sortie des conteneurs du port. Le tableau compte jusqu'à ce jour |
| **Empty Back After (Days)** (« Vide rendu après (jours) ») | Combien de jours après la sortie du port le vide est rendu. **Detention** (« Détention ») est comptée à partir de là |
| **Estimated Discount (%)** (« Remise estimée (%) ») | La remise que vous attendez de la compagnie maritime sur ses propres charges, **Demurrage** (« Surestaries ») et **Detention** (« Détention »). Une fois enregistrée sur le dossier, elle s'imprime sur le PDF pour le client, sous réserve de l'accord de la compagnie maritime |

Le tableau donne chaque charge avec ses jours, le jour où elle commence et son montant. Appuyez sur **Storage**
(« Magasinage ») pour voir comment le montant est partagé, par exemple entre l'autorité portuaire et le terminal. Avec
plusieurs conteneurs, appuyez sur **See Each Container** (« Voir chaque conteneur ») : chacun a ses propres dates et son propre
montant. Quand ils ne paient pas tous le même nombre de jours, le tableau donne le plus petit et le plus grand, par
exemple 15 à 24, et le jour où le premier commence. Un conteneur sorti du port garde le jour de sa sortie. La date que vous essayez vaut pour ceux qui y sont encore.

### Changer ce dont les charges dépendent {#xc-file-save needs="MOD-29 edit"}

1. Sur le dossier, ouvrez l'onglet **Extra Charges** (« Charges additionnelles »).
2. Indiquez **Estimated Gate-Out** (« Date de sortie du port prévue »). Les montants changent aussitôt.
3. Sous **What They Depend On** (« Ce dont elles dépendent »), vérifiez la **Destination**. Les jours de franchise et
   le prix du magasinage la suivent.
4. Quand la compagnie maritime a accordé autre chose que ses jours habituels, saisissez **Free Time in Port (Days)**
   (« Franchise au port (jours) ») ou **Free Time for the Empty (Days)** (« Franchise du vide (jours) »). Laissés vides, les
   jours habituels sont utilisés, affichés en gris. Avec des conteneurs ordinaires et frigorifiques ensemble, les
   deux s'affichent, **11 / 2** par exemple : le ⓘ dit lequel est lequel.
5. Quand vous attendez une remise de la compagnie maritime, saisissez-la dans **Estimated Discount (%)** (« Remise estimée (%) »).
6. Appuyez sur **Save on the File** (« Enregistrer sur le dossier »). Pour revenir à ce qui était enregistré, appuyez
   plutôt sur **Undo** (« Annuler »).

Les deux champs **Free Time** sont aussi dans le formulaire du dossier : vous pouvez les remplir à son ouverture.

> **Tip:** Émettez le bon de livraison quand les conteneurs sortent. Praxis inscrit le jour de sortie du port sur chaque
> conteneur du bon, et les charges s'arrêtent là. Vous pouvez corriger ce jour sur le conteneur, dans
> **Out of Port** (« Sortie du port »).

### Mettre à jour le chiffrage {#xc-costing needs="MOD-29 view, MOD-46 edit"}

1. Dans l'onglet **Extra Charges** (« Charges additionnelles ») du dossier, appuyez sur **Update Costing** (« Mettre à jour le
   chiffrage »).
2. Si vous avez des changements non enregistrés, appuyez sur **Save and Continue** (« Enregistrer et continuer »).
3. Lisez ce qui va changer : chaque charge avec le montant **On the Costing** (« Sur le chiffrage ») et le **New Amount**
   (« Nouveau montant »).
4. Appuyez sur le bouton du bas. Son nom dit ce qui se passe :

   | Le chiffrage est | Le bouton | Ce qui se passe |
   |---|---|---|
   | Pas encore créé | **Create Costing** (« Créer le chiffrage ») | Un brouillon est créé avec ces charges |
   | En brouillon | **Update Costing** | Les montants sont inscrits sur le brouillon |
   | Approuvé | **Send for Approval** (« Envoyer pour approbation ») | Le chiffrage approuvé reste tel quel. Les nouveaux montants partent en approbation comme sa version suivante, avec votre raison dans **Why It Changes** (« Pourquoi il change ») |
   | En attente d'une décision | Aucun | Attendez la décision, puis réessayez |

Une version approuvée prend la place des lignes du chiffrage. Une version rejetée ne change rien, et la personne qui
l'a proposée en lit la raison. La personne qui a proposé une version ne peut pas l'approuver.

Les charges sont inscrites à leur coût exact, sans marge ni frais.

### Ajouter les charges à un devis {#xc-quotation needs="MOD-27 create or MOD-27 edit"}

1. Dans l'onglet **Extra Charges** (« Charges additionnelles ») du dossier, ou dans une simulation, appuyez sur **Add to a
   Quotation** (« Ajouter à un devis »).
2. Choisissez **New Quotation** (« Nouveau devis »), ou **One Already Started** (« Un devis déjà commencé ») et indiquez le
   brouillon. Un devis qui attend son approbation n'est pas dans la liste.
3. Quand il n'y a pas de dossier d'opérations, choisissez le **Client** d'un nouveau devis. Vous pouvez aussi le faire plus tard,
   avant de l'envoyer.
4. Appuyez sur **Create Quotation** (« Créer le devis ») ou **Add to the Quotation** (« Ajouter au devis »). Le devis
   s'ouvre.

Chaque charge devient une ligne, au montant exact. Les ajouter de nouveau change les lignes déjà présentes et ne les
ajoute jamais deux fois. La remise estimée n'est pas incluse.

Les lignes ne portent aucun bénéfice pour votre entreprise. Pour y gagner quelque chose, modifiez les prix sur le devis, comme dans
[Chiffrer la feuille de calcul](#sales-quotations-price).

### Envoyer les charges au client {#xc-pdf needs="MOD-28 view or MOD-29 view"}

1. Appuyez sur **PDF for the Client** (« PDF pour le client »). Dans une simulation enregistrée, appuyez plutôt sur **View** (« Voir »), en haut.
2. Vérifiez la page : elle dit quand la franchise se termine, chaque charge, la remise estimée quand il y en a une, et le
   total avec la TVA. Les conteneurs
   qui n'ont pas les mêmes dates ont chacun leur ligne. Quand il y a trop de dates pour une seule page, il y a une
   ligne par type de conteneur.
3. Imprimez-la, téléchargez-la ou envoyez-la par e-mail avec les boutons de la page.

> **Important:** Une page que le client a reçue ne peut pas être reprise. Avant qu'elle parte, vérifiez les dates, le nombre de
> conteneurs et le total, et cherchez le mot **Estimate** (« Estimation ») à côté des charges : s'il y est, dites au client que le
> montant peut changer. Le client voit ce que facturent le port et la compagnie maritime, et jamais votre marge.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Not enough to count the extra charges yet « Pas encore assez d'informations pour calculer les charges additionnelles » | Les conteneurs, le port ou la date d'arrivée manquent. La ligne en dessous précise lequel | Appuyez sur **Add Containers** (« Ajouter des conteneurs ») ou **Edit the File** (« Modifier le dossier ») |
| The estimated gate-out of 20/12/2026 has passed and containers are still in the port. The charges are counted to today. « La date de sortie du port prévue, le 20/12/2026, est passée et des conteneurs sont encore au port. Les charges sont comptées jusqu'à aujourd'hui. » | Le jour enregistré est passé | Indiquez une nouvelle date dans **Estimated Gate-Out** (« Date de sortie du port prévue ») et enregistrez |
| The costing already has these amounts. There is nothing to change. « Le chiffrage porte déjà ces montants. Il n'y a rien à changer. » | Le chiffrage est à jour | Rien |
| The costing is waiting for a decision. Update it once it is decided. « Le chiffrage attend une décision. Mettez-le à jour une fois la décision prise. » | Quelqu'un doit encore l'approuver | Relancez l'approbateur, puis appuyez de nouveau sur **Update Costing** (« Mettre à jour le chiffrage ») |
| Creating a costing is not in your access. Ask someone who prepares them. « Créer un chiffrage ne fait pas partie de vos accès. Adressez-vous à une personne qui les prépare. » | Le dossier n'a pas de chiffrage et vous ne pouvez pas en créer | Demandez à la personne qui prépare les chiffrages |
| No extra charge is due on these dates, so there is nothing to quote. « Aucune charge additionnelle n'est due à ces dates : il n'y a rien à chiffrer dans un devis. » | Tout est encore gratuit ce jour-là | Essayez un jour plus tardif |
| This operations file is closed. Reopen it to change its papers. « Ce dossier est clôturé. Rouvrez-le pour modifier ses documents. » | Le dossier est terminé ou annulé | Un dossier clos le reste : ses charges se lisent seulement |
| There is no exchange rate between EUR and XAF. Add it in Master Data, Currencies. « Il n'y a pas de taux de change entre EUR et XAF. Ajoutez-le dans Données de référence, Devises. » | Une liste de prix est dans une autre devise | Ajoutez le taux dans [Master Data · Currencies](/master/currencies) |

## Être prévenu avant que cela coûte {#xc-warnings needs="MOD-29 view"}

Praxis regarde chaque matin, un peu après 07:00, tous les imports maritimes ouverts, et prévient par la cloche et par
e-mail :

| Quand | Qui est prévenu |
|---|---|
| Trois jours avant la fin de la franchise au port | La personne responsable du dossier |
| Le premier jour qui coûte, avec le prix de chaque jour de plus | La personne responsable, les rôles cochés sous **Also Tell** (« Informer aussi ») et le DG |

Chacun des deux messages est envoyé une fois par dossier. Si le navire a du retard et que les dates changent, vous êtes
prévenu de nouveau à l'approche de la nouvelle date. Plusieurs dossiers concernés le même matin arrivent en un seul
message.

Un dossier sans responsable est signalé à toutes les personnes qui peuvent modifier les dossiers : donnez donc un
responsable à chaque dossier. Les rôles se choisissent dans **Scheduling Policy** (« Politique de planification ») :
[Choisir qui est prévenu d'un retard](#mds-st-late).

En **TEST**, personne n'est prévenu, car ces dossiers servent à s'exercer.

## Le simulateur {#xc-simulator screen=/sales/extra-charge-simulation}

Le simulateur répond à la même question avant l'ouverture d'un dossier. L'onglet **Simulations** liste ce qui a été
calculé et enregistré, avec la compagnie maritime, le jour de sortie des conteneurs et le total hors TVA. Appuyez sur une
simulation pour l'ouvrir. Les chiffres du haut ne montrent que celles faites **For a File** (« Pour un dossier »), ou **Without a
File** (« Sans dossier »).

![Une simulation pour un conteneur, avec ses charges](shot:xc-simulation)

### Calculer les charges {#xc-simulate needs="MOD-28 view"}

1. Ouvrez [Sales & CRM · Extra-charge Simulation](/sales/extra-charge-simulation) et appuyez sur **New Simulation**
   (« Nouvelle simulation »). Elle s'ouvre sur sa propre page.
2. S'il existe un dossier, choisissez-le : tout ce qu'il connaît est rempli. S'il n'y en a pas, ou si votre rôle ne
   peut pas ouvrir les dossiers, laissez le champ vide.
3. Choisissez **Shipping Line** (« Compagnie maritime ») et **Port**.
4. Saisissez **Unloaded On** (« Déchargé le »), le jour où les conteneurs descendent du navire.
5. Choisissez la **Destination**.
6. Sous **Containers** (« Conteneurs »), saisissez leur nombre et choisissez le type. Appuyez sur **Add a Container** (« Ajouter un
   conteneur ») pour un autre type.
7. Indiquez **If They Leave the Port On** (« S'ils sortent du port le »). Les charges apparaissent à côté du formulaire
   pendant la saisie, et sous le formulaire sur un téléphone.

![Les charges d'une simulation sur un téléphone](shot:xc-simulation-phone)

### Enregistrer une simulation {#xc-simulation-save needs="MOD-28 create or MOD-28 edit"}

1. Appuyez sur **Save Simulation** (« Enregistrer la simulation »), en haut de la page.
2. Pour la modifier plus tard, ouvrez-la depuis la liste et changez ce qu'il faut.
3. Appuyez sur **Save Changes** (« Enregistrer les modifications ») pour y garder les changements. Pour garder les deux,
   appuyez sur **Simulation actions** (« Actions sur la simulation »), les trois points, puis sur **Save as New** (« Enregistrer comme nouvelle »).

**View** (« Voir ») montre une simulation enregistrée telle qu'elle s'imprime.

Une simulation enregistrée montre ce qu'elle disait ce jour-là. Dès que vous changez quelque chose, elle est recalculée avec
les tarifs du jour.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Fill in the unloading date and the containers « Indiquez la date de déchargement et les conteneurs » | Une information nécessaire est encore vide | Saisissez la date, une quantité et un type de conteneur |
| Saved before the present calculation « Enregistrée avant le calcul actuel » | Une ancienne simulation. Seul son total a été gardé | Remplissez-la et appuyez sur **Save as New** (« Enregistrer comme nouvelle ») |
| You do not have the right to do this in Operations: Files. Ask an administrator. « Vous n'avez pas l'autorisation de faire cela dans Operations: Files. Demandez à un administrateur. » | Vous avez cherché un dossier, et votre rôle ne peut pas ouvrir les dossiers | Laissez **Operations File** (« Dossier d'opérations ») vide et remplissez le reste vous-même |
| This port is no longer in the list. Choose another one. « Ce port n'est plus dans la liste. Choisissez-en un autre. » | Le port a été retiré depuis | Choisissez un autre port |
| This shipping line is no longer in the list. Choose another one. « Cette compagnie maritime n'est plus dans la liste. Choisissez-en une autre. » | La compagnie maritime a été retirée depuis | Choisissez une autre compagnie |
| There are no port rates for this country yet. Ask Praxis support to add the first ones. « Il n'y a pas encore de tarifs portuaires pour ce pays. Demandez au support Praxis d'ajouter les premiers. » | Aucune liste de prix n'existe pour ce pays | Écrivez à Praxis depuis [Support](/support) |

## Les tarifs {#xc-rates screen=/sales/extra-charge-simulation?tab=rates}

Tous les montants viennent de l'onglet **Rates** (« Tarifs »). Il contient une liste de prix par port et une par
compagnie maritime.

![Les tarifs des ports et des compagnies maritimes](shot:xc-rates)

| Marque | Ce que cela signifie |
|---|---|
| **Own Rates** (« Tarifs propres »), en vert | Les tarifs ont été lus sur la liste de prix du port ou de la compagnie |
| **Estimate** (« Estimation »), en rouge | Les tarifs sont empruntés à un autre port ou à une autre compagnie, ou personne ne les a confirmés |

**Where They Come From** (« D'où ils viennent ») dit de qui sont les tarifs, et **Since** (« Depuis ») le jour où ils ont
commencé. Appuyez sur une ligne pour voir les tarifs eux-mêmes, et la page où ils ont été lus quand il y en a une.

### Tenir les tarifs à jour {#xc-rates-edit needs="MOD-28 approve"}

Saisissez les nouveaux tarifs dès qu'un port ou une compagnie maritime les publie. Un dossier déjà déchargé garde les
tarifs qu'il avait.

1. Dans l'onglet **Rates** (« Tarifs »), appuyez sur le port ou la compagnie maritime. ![Les tarifs d'une compagnie maritime](shot:xc-rates-line)
2. Changez ce qui diffère. Pour une compagnie maritime :

   | Partie | Que saisir |
   |---|---|
   | **Free Days** (« Jours de franchise ») | Pour chaque destination, les jours de franchise **In the Port** (« Au port ») et **To Return the Empty** (« Pour rendre le vide ») |
   | **Days at the First Price** (« Jours au premier prix ») | Combien de jours après la franchise sont facturés au premier prix |
   | **Demurrage, First Price** (« Surestaries, premier prix ») et **Demurrage, Second Price** (« Surestaries, second prix ») | Le prix par jour, pour chaque taille et chaque genre de conteneur |
   | **Detention** (« Détention ») | Le prix par jour d'un vide rendu en retard |

   Pour un port :

   | Partie | Que saisir |
   |---|---|
   | **Storage per Day** (« Magasinage par jour ») | Les jours de franchise, puis le prix jusqu'à chaque jour. **Transit Price** (« Prix de transit ») vaut pour les destinations cochées sous **Destinations at the Transit Price** (« Destinations au prix de transit ») |
   | **Count working days only** (« Compter les jours ouvrables seulement ») | À cocher quand les dimanches et les jours fériés ne sont pas facturés |
   | **Who Gets the Storage** (« Qui perçoit le magasinage ») | Comment le montant est partagé. Les parts font 100 % ensemble |
   | **Yard Occupancy, Once per Container** (« Encombrement, une fois par conteneur ») | Après combien de jours, et le montant pour chaque taille |
   | **Reefer Plugging per Day** (« Branchement frigo par jour ») | Le prix pour chaque taille |

3. Indiquez dans **Applies From** (« Applicable à partir du ») le premier jour des nouveaux prix.
4. Remplissez **Where You Read Them** (« Où vous les avez lus ») et **Web Address** (« Adresse web »), pour que chacun
   puisse vérifier.
5. Cochez **Still an estimate** (« Encore une estimation ») seulement si vous n'êtes pas sûr des montants.
6. Appuyez sur **Save Rates** (« Enregistrer les tarifs »). Sans cette case cochée, la marque passe au vert, et tout le monde utilise les nouveaux
   tarifs à partir de ce jour.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Nobody has confirmed these rates yet. Check them against the official list, then save. « Personne n'a encore confirmé ces tarifs. Comparez-les à la liste officielle, puis enregistrez. » | Les tarifs sont là, mais encore à l'état d'estimation | Comparez-les, puis appuyez sur **Save Rates** (« Enregistrer les tarifs ») sans cocher **Still an estimate** (« Encore une estimation ») |
| The parts must come to 100 % together. « Les parts doivent faire 100 % ensemble. » | Les parts du magasinage ne font pas le total | Corrigez les pourcentages |
| This day must come after the one before it. « Ce jour doit venir après le précédent. » | Deux étapes du magasinage sont dans le désordre | Corrigez les jours |
| Enter a price, 0 or more. « Saisissez un prix, 0 ou plus. » | Un prix est vide ou n'est pas un nombre | Saisissez-le, ou `0` quand rien n'est facturé |
| No rates exist for this country yet, so there is nothing to start from. Ask Praxis support to add the first card. « Aucun tarif n'existe encore pour ce pays, il n'y a donc rien à modifier. Demandez au support Praxis d'ajouter les premiers tarifs. » | Le pays n'a aucune liste de prix | Écrivez à Praxis depuis [Support](/support) |

#### Voir aussi

- [Choisir qui est prévenu d'un retard](#mds-st-late)
- [Devis](#sales-quotations)

```legend xc-simulation
1: Le jour où les conteneurs descendent du navire
2: Ajoute une ligne par type de conteneur
3: Le dernier jour de franchise au port
4: Ce qu'un jour de plus ajoute
5: Garde la simulation dans la liste
```

```legend xc-simulation-phone
1: Le dernier jour de franchise au port
2: Ce qu'un jour de plus ajoute
```

```legend xc-rates
1: Une liste de prix par port et, plus bas, une par compagnie maritime
```

```legend xc-rates-line
1: Par destination et par genre de conteneur
```
