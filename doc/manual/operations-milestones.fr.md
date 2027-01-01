---
title: Opérations · Jalons
summary: Les étapes d'un dossier : ce qui est fait, ce qui suit, la date promise au client, le conteneur vide, et qui a fait perdre du temps.
---

Un dossier va de son ouverture à sa livraison par une courte liste d'étapes : documents vérifiés, navire
arrivé, droits payés, livré. **Milestones** (« Jalons ») est l'endroit où vous dites ce qui est fait, promettez une
date au client et voyez ce qui est en retard. La personne responsable d'un dossier s'en sert chaque jour.

Chaque dossier reçoit ses étapes de son service, et elles sont ensuite à lui : vous pouvez les déplacer, les
modifier, en ajouter une ou en retirer une sans toucher à aucun autre dossier.

## Les étapes d'un dossier {#ms-file screen=/operations/milestones}

Ouvrez [Operations · Milestones](/operations/milestones) et choisissez le dossier dans **Operations File**
(« Dossier d'opérations »). La même liste est sur le dossier lui-même, dans son onglet **Milestones** (« Jalons »).

![Les étapes d'un dossier](shot:ms-file)

En haut se trouvent la date de livraison, avec **Promised** (« Promis ») ou **Estimated** (« Estimé ») à côté, et
le nombre d'étapes terminées. Dessous, chaque étape a une ligne :

| Élément | Ce qu'il montre |
|---|---|
| Le cercle | Coché quand l'étape est terminée, plein quand elle est en cours, rouge quand elle est bloquée, vide quand elle reste à faire |
| Le nom | Comment l'étape s'appelle. **Internal** (« Interne ») à côté veut dire que le client ne la voit pas |
| Le pourcentage | Sa part du temps. Toutes les parts ensemble font 100 % |
| La date | Une date et un mot : terminée, estimée, promise, ou en retard avec le nombre de jours |
| **Start** (« Démarrer ») ou **Complete** (« Terminer ») | Le prochain pas de l'étape |
| **Note** | Ce que vous voulez en dire |
| Les trois points | Tout le reste : la déplacer, la modifier, la retirer |
| Les lignes en dessous | La note, le document avec lequel elle a été terminée, et ce que le client a demandé à son sujet |

Appuyez sur le document pour le lire. Cochez **Show to the client** (« Montrer au client ») à côté, et le client le trouve sur son portail.

Une date **Estimated** est calculée par l'application d'après la durée habituelle du service. Elle vous aide à
prévoir, et personne ne l'a promise. Elle devient **Promised** dès que vous saisissez la date de livraison.

Seule une étape qui a dépassé son propre jour est rouge. Celles qui attendent derrière restent discrètes, et une
ligne en haut dit quelle étape est en retard et de combien.

### Démarrer et terminer une étape {#ms-complete needs="MOD-31 edit"}

1. Appuyez sur **Complete** (« Terminer ») sur l'étape qui est finie.
2. Quand l'étape demande un document qui n'est pas encore au dossier, la fenêtre le demande. Choisissez **Add
   It** (« L'ajouter ») pour l'envoyer maintenant, **Already on the File** (« Déjà au dossier ») pour en choisir un, ou **It Is Missing** (« Il manque ») et dites pourquoi. ![Terminer une étape](shot:ms-complete)
3. **Show to the client** (« Montrer au client ») est coché au départ : le client lit alors le document sur son portail. Décochez-le
   pour garder le document dans votre équipe.
4. Laissez l'étape suivante cochée pour la démarrer en même temps, ou décochez-la.
5. Appuyez sur **Complete**, ou sur **Complete Without It** (« Terminer sans lui ») quand le document manque. Les dates des étapes qui
   suivent sont recalculées aussitôt.

Un document est enregistré au dossier dès que vous le choisissez. Une étape qui n'a rien à demander est terminée au premier
appui, sans fenêtre.

Terminez une étape le jour où elle a lieu. Une étape terminée en retard est comptée en retard, et son temps est
imputé à celui qui en a la charge.

> **Tip:** Un document qui arrive après la fin de l'étape n'est pas perdu : appuyez sur **Add the Document**
> (« Ajouter le document ») sur l'étape et choisissez-le. Cela marche aussi sur un dossier clos.

### Promettre ou changer la date de livraison {#ms-date needs="MOD-31 edit"}

1. Appuyez sur **Change Date** (« Changer la date »), à côté de la date de livraison.
2. Choisissez la date dans **New Delivery Date** (« Nouvelle date de livraison »), ou **Delivery Date** (« Date de livraison ») la première fois.
3. Quand une date était déjà promise, dites pourquoi elle change. Seule votre équipe lit la raison.
4. Pour écrire au client en même temps, cochez **Tell the client** (« Prévenir le client »), vérifiez le message, puis appuyez sur **Save and
   Send** (« Enregistrer et envoyer ») ou **Change Date And Send** (« Changer la date et envoyer »). Sinon, appuyez sur **Save Date** (« Enregistrer la date ») ou **Change Date**. Vous ne voyez cette case que si vous pouvez écrire des e-mails ici. ![Changer la date de livraison](shot:ms-date)

Toutes les dates encore à venir suivent la nouvelle, avant et après la livraison. Quand le temps est court,
chaque étape en reçoit moins, en proportion de sa part : une livraison promise en 48 heures a donc un plan qui
tient en 48 heures. Rien n'est en retard tant qu'une étape n'a pas vraiment dépassé son jour.

**History** (« Historique ») garde chaque date donnée au client, et **First promised** (« Promise d'abord ») la toute première.

Pour planifier les étapes de nouveau sans changer la promesse, appuyez sur les trois points en haut de la liste, **All the
Stages** (« Toutes les étapes »), puis sur **Work Out the Dates Again** (« Recalculer les dates »).

> **Note:** Tant que vous n'avez pas saisi la date de livraison, le client lit « Date à confirmer » sur son portail et
> sur la page de suivi. Les dates que l'application calcule pour les autres étapes restent dans votre équipe, sauf si votre
> administrateur a coché **Show the client our estimated dates too** (« Montrer aussi au client nos dates estimées ») dans **Scheduling Policy** (« Politique de planification »).

### Écrire une note sur une étape {#ms-note needs="MOD-31 edit"}

1. Appuyez sur **Note** sur l'étape.
2. Écrivez ce que la personne suivante doit savoir.
3. Pour que le client puisse la lire sur son portail, cochez **Show to the client** (« Montrer au client »). Laissez décoché
   pour une note qui reste dans votre équipe.
4. Appuyez sur **Save Note** (« Enregistrer la note »). Une note que le client peut lire porte la mention **The client sees this** (« Le client voit ceci »).

Une étape a une seule note. Écrire de nouveau la remplace, et une note vide l'enlève. Une étape marquée
**Internal** (« Interne ») ne propose pas la case, puisque le client ne voit pas l'étape.

### Déplacer, modifier ou ajouter une étape {#ms-stages needs="MOD-31 edit"}

1. Appuyez sur les trois points d'une étape.
2. Choisissez ce qu'il vous faut :

   | Choix | Ce qu'il fait |
   |---|---|
   | **Move Up** (« Monter ») et **Move Down** (« Descendre ») | Change sa place dans la liste |
   | **Edit Name and Share** (« Modifier le nom et la part ») | Change ses noms, qui en a la charge, sa part du temps, et si le client la voit |
   | **Add a Stage Before** (« Ajouter une étape avant ») et **Add a Stage After** (« Ajouter une étape après ») | Ajoute une étape que le service n'avait pas prévue |
   | **Public Details** (« Informations publiques ») | Ce que la page de suivi publique dit de l'étape : une **Location** (« Localisation ») et une **Stage Reference** (« Référence de l'étape ») |

3. Dans la fenêtre, saisissez les noms et la **Share of the Time (%)** (« Part du temps (%) »), puis appuyez sur **Save Changes** (« Enregistrer les modifications ») ou **Add
   Stage** (« Ajouter une étape »). ![Ajouter une étape](shot:ms-add)

Seul ce dossier change. Les autres étapes cèdent la part en proportion : le total reste à 100 %, et les dates
sont recalculées. Une étape terminée ne change plus.

### Retirer une étape d'un dossier {#ms-take-off needs="MOD-31 edit"}

1. Appuyez sur les trois points de l'étape, puis sur **Take Off This File** (« Retirer de ce dossier »).
2. Dites pourquoi le dossier n'en a pas besoin, puis appuyez sur **Take It Off** (« Retirer »).

L'étape quitte la liste pour votre équipe et pour le client, et les autres se partagent son temps. Sous la
liste, une ligne dit ce qui a été retiré, par qui et pourquoi. **Put Back** (« Remettre ») la remet à sa place, avec la part qu'elle avait.

L'étape qui porte la date promise au client reste sur le dossier, tout comme une étape terminée.

### Rouvrir une étape terminée par erreur {#ms-reopen needs="MOD-31 edit"}

1. Appuyez sur les trois points de l'étape, puis sur **Reopen** (« Rouvrir »).
2. Dites pourquoi, puis appuyez sur **Reopen**.

Sa date de fin est enlevée et les étapes suivantes sont planifiées à nouveau. La raison reste sur le dossier.

### Suivre un conteneur vide {#ms-empty needs="MOD-31 edit"}

Une compagnie maritime prête son conteneur pour un nombre de jours, et facture chaque jour de plus. Ce nombre
se négocie dossier par dossier : vous le saisissez donc sur le dossier.

1. Sur l'étape où le conteneur vide revient, appuyez sur **Add the Days** (« Ajouter les jours »). Plus tard, appuyez sur les trois points et
   **Days of the Shipping Line** (« Jours de la compagnie maritime ») pour les modifier.
2. Saisissez les **Days Agreed with the Shipping Line** (« Jours accordés par la compagnie maritime »).
3. Vérifiez le **Day It Left the Port** (« Jour de sortie du port »). Il vient des conteneurs du dossier, ou du jour où l'étape de la
   sortie du terminal a été terminée. Saisissez-le quand le dossier ne le dit pas.
4. Appuyez sur **Save Days** (« Enregistrer les jours »). L'étape montre maintenant le dernier jour gratuit. ![Les jours accordés par la compagnie maritime](shot:ms-empty)

La personne responsable du dossier est prévenue 2 jours avant le dernier jour gratuit, la veille, et le jour
même, par la cloche et par e-mail. Votre administrateur peut choisir d'autres jours dans **Scheduling Policy** (« Politique de planification »). L'étape ne devient rouge que lorsque ce jour est passé et que le conteneur
n'est pas revenu.

Si aucun jour n'est saisi, le conteneur est attendu le lendemain d'une livraison dans le pays. Après une
livraison à l'étranger, l'étape affiche **No date yet** (« Pas encore de date ») et n'est jamais en retard.

### Répondre à la question d'un client {#ms-questions needs="MOD-31 edit"}

**Client Queries** (« Demandes du client »), à côté des étapes, contient ce qu'un client a demandé sur ce dossier. **Waiting on Us** (« En attente de notre part ») signale une question
à laquelle personne n'a répondu.

1. Appuyez sur la question. La fenêtre montre tout ce qui a été dit.
2. Écrivez votre réponse, puis appuyez sur **Send Reply** (« Envoyer la réponse »).

La suite dépend de la question :

- Sur une étape, posée depuis le portail. La fenêtre porte le nom de l'étape, et votre réponse retourne sur le
  portail du client. L'étape elle-même montre aussi combien de questions elle a : appuyez sur ce nombre pour les lire et
  y répondre au même endroit, avec **Send** (« Envoyer »).
- Sur le dossier : cochez **Internal note, not shown to the client** (« Note interne, invisible pour le client ») et appuyez sur **Add Note** (« Ajouter une note ») pour écrire à votre équipe
  seulement. Appuyez sur **Mark Resolved** (« Marquer comme résolue ») quand c'est réglé.

Pour une question venue par téléphone ou par e-mail, appuyez sur **Log a Query** (« Enregistrer une demande »), remplissez **Subject** (« Objet »), qui l'a posée et les
détails, puis appuyez sur **Log Query** (« Enregistrer la demande »). La prochaine personne qui ouvre le dossier voit la question et sa réponse.

#### Messages que vous pouvez voir

| Message | Ce qu'il veut dire | Que faire |
|---|---|---|
| No milestone chain yet (« Pas encore de chaîne de jalons ») | Le dossier n'a pas de service, ou son service n'a pas d'étapes | Donnez ses étapes au service ([Les étapes d'un service](#ms-services)), puis appuyez sur **Give the Milestones** (« Donner les jalons ») sur sa page dans [Types de service](#mds-st-chain) |
| The promised date has passed (« La date promise est dépassée ») | La livraison n'est pas faite et son jour est passé | Finissez le travail, ou donnez une nouvelle date au client avec **Change Date** |
| Say why, in at least 10 characters. (« Dites pourquoi, en 10 caractères au moins. ») | Une étape a été terminée sans son document, et la raison est trop courte | Écrivez une raison complète |
| This milestone completes itself when the file is completed. (« Ce jalon se termine de lui-même quand le dossier est terminé. ») | Personne ne termine cette étape à la main | Terminez le dossier |
| At most 97 %. (« 97 % au maximum. ») | La part est trop grande : chaque autre étape garde au moins 1 %. Le nombre dépend du dossier | Saisissez-en une plus petite |
| This stage carries the date promised to the client, so it stays on the file. (« Cette étape porte la date promise au client, elle reste donc sur le dossier. ») | L'étape de livraison ne peut pas être retirée | Retirez-en une autre |
| This stage is done, so it no longer changes. Reopen it first if it was completed by mistake. (« Cette étape est terminée, elle ne change donc plus. Rouvrez-la d'abord si elle a été terminée par erreur. ») | Vous avez voulu modifier une étape finie | Rouvrez-la si c'était une erreur |
| That is already the promised delivery date. (« C'est déjà la date de livraison promise. ») | La nouvelle date est la même que celle promise | Choisissez une autre date |
| The delivery date cannot be before the file was opened. (« La date de livraison ne peut pas précéder l'ouverture du dossier. ») | La date est trop tôt | Choisissez-en une plus tard |
| This file is closed, so its delivery date can no longer be changed. (« Ce dossier est clos : sa date de livraison ne peut plus être modifiée. ») | Le dossier est terminé ou annulé | Rien : un dossier clos garde ses dates |

#### Voir aussi

- [À l'heure ou en retard](#ms-results)
- [Les étapes d'un service](#ms-services)
- [Types de service](#mds-service-types)

## À l'heure ou en retard {#ms-results screen=/operations/milestones}

L'onglet **Every File** (« Tous les dossiers ») répond à trois questions sur tous vos dossiers : avons-nous tenu nos promesses, combien de temps
chaque étape prend-elle vraiment, et qui nous a fait perdre du temps. Il n'y a rien à saisir. Il se remplit quand les étapes sont terminées
et les dossiers livrés, et affiche **Nothing to compare yet** (« Rien à comparer pour l'instant ») jusque-là.

![Promis et livré, sur tous les dossiers](shot:ms-results)

Choisissez jusqu'où regarder en arrière dans **Period** (« Période »).

| Élément | Ce qu'il montre |
|---|---|
| **On Time** (« À l'heure ») | La part des promesses qui ont été tenues |
| **Average Delay** (« Retard moyen ») | De combien de jours les dossiers en retard l'ont été |
| **Promises Moved** (« Promesses déplacées ») | Combien de dossiers ont vu leur date changer après avoir été donnée |
| **Promised and Delivered** (« Promis et livré ») | Une ligne par dossier : la date promise, le jour de la livraison et le résultat. Quand la date a changé, la première est dessous |
| **Time Each Stage Takes** (« Temps pris par chaque étape ») | Pour un service, le temps de travail que chaque étape prend en moyenne, à côté du temps que sa part lui donne |
| **Delay Attribution** (« Imputation des retards ») | Les étapes terminées en retard, additionnées par responsable. **Ours** (« Interne ») est votre propre équipe, **Third Party** (« Tiers ») tous les autres |

Un dossier dont la date est passée est en retard même avant d'être livré, et vient en premier dans la liste. **No Date Promised** (« Aucune date promise »)
veut dire que personne n'a donné de date au client : le dossier n'est ni à l'heure ni en retard.

> **Tip:** Quand une étape prend souvent plus de temps que prévu, donnez-lui une part plus grande dans le service
> ([Les étapes d'un service](#ms-services)). Les prochains dossiers sont planifiés avec elle.

#### Voir aussi

- [Les étapes d'un dossier](#ms-file)
- [Les étapes d'un service](#ms-services)

## Les étapes d'un service {#ms-services screen=/operations/milestones}

L'onglet **Every Service** (« Chaque service ») contient la liste avec laquelle un nouveau dossier commence, service par service. Votre espace est arrivé avec une
liste pour chaque service, et elle est à vous.

![Les étapes d'un service](shot:ms-services)

Choisissez le service dans **Service Type** (« Type de service »). Chaque étape montre sa part du temps, à peu près combien de jours cela fait,
et qui en a la charge. La ligne en dessous dit ce qu'elle a de particulier : la date promise au client, le document
attendu, ce qui la termine d'elle-même.

Une modification est enregistrée aussitôt et le prochain dossier commence avec. Les dossiers déjà ouverts gardent leurs propres étapes : vous
les modifiez sur le dossier. Deux corrections arrivent aussi sur les dossiers ouverts : un nom, et **Must be done before the goods
leave** (« À faire avant le départ des marchandises »).

> **Important:** Les services se modifient en LIVE seulement. TEST montre la même liste et ne peut pas la modifier.

### Modifier les étapes d'un service {#ms-services-change needs="MOD-31 create"}

1. Appuyez sur **Edit** (« Modifier ») sur une étape pour changer ses noms, son responsable ou sa part. Appuyez sur les trois points pour **Move Up** (« Monter »),
   **Move Down** (« Descendre »), **Add a Stage Before** (« Ajouter une étape avant »), **Add a Stage After** (« Ajouter une étape après ») et **Take Off This Service** (« Retirer de ce service »).
2. Saisissez la **Share of the Time (%)** (« Part du temps (%) »). Les autres étapes s'adaptent : le total reste à 100 %.
3. Ouvrez **More Rules** (« Autres règles ») seulement quand vous en avez besoin :

   | Règle | Ce qu'elle fait |
   |---|---|
   | **Required Document** (« Document exigé ») | L'étape est terminée avec ce document, ou avec la raison de son absence |
   | **Completed Automatically When** (« Terminée automatiquement quand ») | Ce qui termine l'étape d'elle-même |
   | **Carries the date promised to the client** (« Porte la date promise au client ») | En général la livraison. Cochez-la sur une autre étape pour l'y déplacer |
   | **Count the days to the delivery from this stage** (« Compter les jours jusqu'à la livraison à partir de cette étape ») | Le temps moyen entre l'arrivée et la livraison, sur le tableau de bord, commence le jour où cette étape est terminée. Aucune date d'un dossier ne change |
   | **Must be done before the goods leave** (« À faire avant le départ des marchandises ») | Un bon de livraison est refusé tant que cette étape n'est pas terminée. Seul le CEO peut en laisser passer un, en disant pourquoi |
   | **Optional: a file can be completed without it** (« Facultative : un dossier peut être terminé sans elle ») | Le dossier peut être clos alors que cette étape est encore ouverte |

4. Appuyez sur **Save Changes** (« Enregistrer les modifications ») ou **Add Stage** (« Ajouter une étape »). ![Modifier une étape d'un service](shot:ms-services-edit)

Un service sans étapes propose **Add a Stage** (« Ajouter une étape ») et **Copy another service…** (« Copier un autre service… »). Pour tout annuler, appuyez sur les
trois points en haut, puis sur **Go Back to the Original Stages** (« Revenir aux étapes d'origine »).

Certains services se font en plusieurs parties, comme recevoir des marchandises et les expédier. Leurs étapes sont listées
partie par partie, et **More Rules** demande alors aussi la **Part of the Work** (« Partie du travail »).

### Nommer qui une étape attend {#ms-owners needs="MOD-31 create"}

Chaque étape dit qui en a la charge : votre équipe, la compagnie maritime, la douane, le client. C'est à lui qu'un retard est
imputé dans **Delay Attribution** (« Imputation des retards »).

1. Appuyez sur **Milestone Owners** (« Responsables des jalons »), en haut de la page.
2. Sous **Add an Owner** (« Ajouter un responsable »), saisissez le **Name (English)** (« Nom (anglais) »), le **Name (French)** (« Nom (français) ») et le **Code**. Le code ne peut plus
   être modifié ensuite.
3. Cochez **This is one of our own desks** (« C'est l'un de nos propres services ») seulement pour vos propres équipes.
4. Appuyez sur **Add Owner** (« Ajouter le responsable »). Il est dans la liste la prochaine fois que vous modifiez une étape.

Pour ne plus utiliser un responsable, appuyez sur **Turn Off** (« Désactiver »). Les étapes qui l'ont déjà le gardent.

#### Messages que vous pouvez voir

| Message | Ce qu'il veut dire | Que faire |
|---|---|---|
| Saved. New files start with it. (« Enregistré. Les nouveaux dossiers commencent avec. ») | La modification est en place | Rien |
| Saved, and the name is corrected on 4 open files. (« Enregistré, et le nom est corrigé sur 4 dossiers ouverts. ») | Le nom corrigé est aussi sur les dossiers déjà ouverts | Rien |
| Somebody else changed these stages a moment ago. Look at them again, then make your change. (« Quelqu'un d'autre vient de modifier ces étapes. Regardez-les à nouveau, puis faites votre modification. ») | Un collègue a enregistré pendant que votre liste était ouverte | La liste est maintenant à jour : refaites votre modification |
| A service keeps at least one stage. (« Un service garde au moins une étape. ») | Vous avez voulu retirer la dernière | Ajoutez d'abord une autre étape |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. (« Les types de service sont les mêmes en Live et en Test, et se modifient en Live. Passez en Live pour faire des modifications. ») | Vous êtes en TEST | Passez en LIVE ([LIVE et TEST](#gs-live-test)) |

#### Voir aussi

- [Types de service](#mds-service-types)
- [Les étapes d'un dossier](#ms-file)

```legend ms-file
1: La date promise au client
2: Termine l'étape et démarre la suivante
3: Pour votre équipe, ou pour le client quand vous le cochez
```

```legend ms-complete
1: Termine l'étape
```

```legend ms-date
1: Écrit l'e-mail au client pour vous
```

```legend ms-add
1: Le nom de l'étape
2: Les autres étapes la cèdent, le total reste à 100 %
3: À décocher pour une étape qui n'est qu'à vous
```

```legend ms-empty
1: Le nombre convenu pour ce dossier
2: Le compte commence ce jour-là
```

```legend ms-results
1: Jusqu'où regarder en arrière
```

```legend ms-services
1: Le service dont vous voyez les étapes
```

```legend ms-services-edit
1: Les autres étapes s'adaptent
2: Ce dont peu d'étapes ont besoin
```
