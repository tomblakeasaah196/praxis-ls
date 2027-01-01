---
title: Opérations · Ordres de transit
summary: L'autorisation écrite du client de déclarer sa marchandise, du brouillon aux deux signatures : le rédiger, le faire approuver et signer pour votre entreprise, l'envoyer, la signature du client en ligne ou sur papier, le corriger, et enregistrer la déclaration en douane.
---

Un ordre de transit est le document par lequel un client autorise votre entreprise à déclarer sa marchandise en douane.
Rien n'est déclaré sans lui. Il passe par quatre étapes, et sa page montre toujours où il en est :
**Prepare** (« Préparer »), **Approve** (« Approuver »), **Send and Sign** (« Envoyer et signer »), **Signed** (« Signé »).

Les opérations rédigent l'ordre et l'envoient. L'approbateur, souvent la personne qui dirige l'entreprise, l'approuve et
le signe dans le même geste. Le client signe en dernier, en ligne ou sur papier.

## Qui peut faire quoi {#ops-transit-access}

Voici les rôles avec lesquels une nouvelle entreprise commence. Votre entreprise peut les modifier dans
[Control · Roles](/control/roles).

| Rôle | Ce qu'il peut faire d'un ordre de transit |
|---|---|
| Operations | Le rédiger, le modifier, l'envoyer pour approbation, l'envoyer au client, enregistrer la copie signée et la déclaration |
| CEO | Tout. L'approuve et le signe, l'annule, et rouvre un ordre signé pour le corriger |
| Management, Finance, Fleet, Warehouse | Le lire |

La personne qui approuve se choisit dans [Control · Approval Chains](/control/approval-chains). Un bouton que vous ne pouvez pas utiliser n'est pas
affiché.

## Ordres de transit {#ops-transit screen=/operations/transit-orders}

La liste de tous les ordres de transit, du plus récent au plus ancien.

![La liste Transit Orders](shot:ops-transit-list)

Les chiffres du haut comptent les ordres à chaque étape. Appuyez sur un chiffre pour ne voir que ces ordres, et appuyez de nouveau pour
les revoir tous.

| Chiffre | Ce qu'il compte |
|---|---|
| **All Orders** (« Tous les ordres ») | Tous les ordres de transit |
| **Drafts** (« Brouillons ») | En cours de rédaction, ou en attente d'approbation |
| **Awaiting Signature** (« En attente de signature ») | Approuvés, et pas encore signés par le client |
| **Ready to Lodge** (« Prêt à déposer ») | Signés par le client : la déclaration peut être faite |
| **Lodged** (« Déposé ») | La déclaration est enregistrée |

| Colonne | Ce qu'elle montre |
|---|---|
| **Number** (« Numéro ») | Le numéro de l'ordre. Un brouillon n'en a pas, il affiche donc « Ordre de transit pour » son dossier : c'est l'approbation qui donne le numéro. La ligne grise en dessous dit quand l'ordre a changé pour la dernière fois |
| **File** (« Dossier ») | Le dossier d'opérations concerné |
| **Client** | Le propriétaire de la marchandise |
| **Customs Regime** (« Régime douanier ») | Le régime sous lequel la marchandise est déclarée |
| **Direction** (« Sens ») | **Import** (« Importation ») ou **Export** (« Exportation ») |
| **Declared Value** (« Valeur déclarée ») | La valeur en douane de la marchandise, dans sa devise |
| **Status** (« Statut ») | Où en est l'ordre |

**Sort by** (« Trier par ») met la liste dans un autre ordre.

Ce que signifie chaque statut :

| Statut | Ce qu'il signifie |
|---|---|
| **Draft** (« Brouillon ») | Il peut encore être modifié |
| **Awaiting Approval** (« En attente d'approbation ») | L'approbateur l'a reçu, et l'ordre est verrouillé jusqu'à sa décision |
| **Not Approved** (« Non approuvé ») | L'approbateur l'a renvoyé avec un motif |
| **Issued** (« Émis ») | Approuvé et numéroté. Il attend la signature du client |
| **Refused by the Client** (« Refusé par le client ») | Le client a refusé de le signer en ligne |
| **Signed** (« Signé ») | Le client l'a signé |
| **Lodged** (« Déposé ») | La déclaration en douane est enregistrée, et l'ordre est définitif |
| **Cancelled** (« Annulé ») | Retiré. Son numéro n'est jamais réutilisé |

### Trouver un ordre de transit {#ops-transit-find}

1. Ouvrez [Operations · Transit Orders](/operations/transit-orders).
2. Saisissez dans **Search transit orders** (« Rechercher des ordres de transit ») un numéro, un dossier, un client ou une déclaration.
3. Appuyez sur sa ligne. La page de l'ordre s'ouvre.

### Rédiger un ordre de transit {#ops-transit-write needs="MOD-30 create"}

1. Ouvrez [Operations · Transit Orders](/operations/transit-orders).
2. Appuyez sur **New Order** (« Nouvel ordre »). ![Le formulaire New Transit Order](shot:ops-transit-new)
3. Choisissez l'**Operations File** (« Dossier d'opérations »). L'expédition et la marchandise en sont reprises. Un
   dossier a un seul ordre de transit : s'il en a déjà un, appuyez sur **Open It** (« L'ouvrir ») pour y aller.
4. Vérifiez le formulaire, et complétez-le :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Issuing Entity** (« Entité émettrice ») | La société dont l'en-tête figure sur l'ordre. Sans choix, c'est celle du dossier | Non |
   | **Direction** (« Sens ») | **Import** (« Importation ») ou **Export** (« Exportation ») | Oui |
   | **Customs Regime** (« Régime douanier ») | Le régime de la déclaration. **Another regime** (« Un autre régime ») ouvre un champ où vous l'écrivez | Oui |
   | **Declared Value** (« Valeur déclarée ») | La valeur en douane de la marchandise, en général celle de la facture du fournisseur | Oui |
   | **Currency** (« Devise ») | La devise de cette valeur | Oui |
   | **Insurance Carried By** (« Assurance à la charge de ») | **The client** (« Le client ») ou **Us** (« Nous »). Elle s'imprime comme une clause que le client signe | Oui |
   | **Surveyor Called By** (« Expert désigné par ») | Qui appelle l'expert si la marchandise arrive endommagée | Oui |
   | **Cargo** (« Marchandise ») | Une ligne par type de marchandise, avec sa valeur. **Add Line** (« Ajouter une ligne ») en ajoute une. L'ordre ne peut pas partir en approbation sans une ligne | Non |
   | **Departure Date** (« Date de départ ») | Le jour où la marchandise part, `05/01/2027` | Non |
   | **Documents Attached** (« Documents joints ») | Cochez ce qui accompagne l'ordre. **Other** (« Autres ») ouvre **Name of the Other Document** (« Nom de l'autre document ») : écrivez lequel, et l'ordre imprime ce nom. **Add Another Document** (« Ajouter un autre document ») en ajoute un deuxième | Non |
   | **Special Instructions** (« Instructions particulières ») | Ce que le déclarant ou le chauffeur doit savoir | Non |

5. Appuyez sur **Save Draft** (« Enregistrer le brouillon »). La page de l'ordre s'ouvre. Il n'a pas encore de numéro.

L'étape suivante est de [l'envoyer pour approbation](#ops-transit-submit).

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| No transit orders yet « Pas encore d'ordres de transit » | Votre entreprise n'en a rédigé aucun | Appuyez sur **New Order** |
| No Matching Transit Orders « Aucun ordre de transit trouvé » | Rien ne correspond à votre recherche ou au chiffre choisi | Appuyez sur **Clear Filters** (« Effacer les filtres ») |
| This file already has its transit order. « Ce dossier a déjà son ordre de transit. » | Un dossier a un seul ordre de transit, et le voici | Appuyez sur **Open It** (« L'ouvrir »). Pour le remplacer, [annulez-le](#ops-transit-cancel) d'abord |
| The cargo does not match the declared value. « La marchandise ne correspond pas à la valeur déclarée. » | Le total des lignes donne un autre montant | Corrigez une ligne ou la **Declared Value**. Vous pouvez quand même enregistrer |
| This currency has no exchange rate yet. Add it under Currencies. « Cette devise n'a pas encore de taux de change. Ajoutez-le dans Devises. » | La valeur ne peut pas être affichée en XAF | Ajoutez le taux dans [Currencies](/master/currencies), ou demandez à la finance |

## La page d'un ordre de transit {#ops-transit-order screen=/operations/transit-orders}

Tout ce qui concerne un ordre, avec un seul bouton principal : la prochaine chose que vous pouvez faire. Quand c'est
à quelqu'un d'autre d'agir, la page dit à qui.

![Un ordre de transit prêt à être envoyé](shot:ops-transit-ready)

| Partie | Ce qu'elle montre |
|---|---|
| Les quatre étapes | Où en est l'ordre : **Prepare** (« Préparer »), **Approve** (« Approuver »), **Send and Sign** (« Envoyer et signer »), **Signed** (« Signé »). La phrase en dessous dit ce qu'il attend |
| **Signatures** | **Company** (« Société ») : qui a signé pour vous, sa fonction et la date. **Client** : qui a signé pour lui, en ligne ou à la main |
| **Details** (« Détails ») | L'instruction, à qui l'ordre est parti, ses versions précédentes et l'expédition |
| **Cargo** (« Marchandise ») | Les lignes, avec leur total |
| **Documents** | Ce qui est déjà joint au dossier d'opérations. Les documents que vous ne pouvez pas ouvrir sont seulement comptés |
| **Related** (« Rattachements ») | Le dossier d'opérations, le client et la marchandise en bref |
| **Record Details** (« Détails de la fiche ») | Qui a rédigé l'ordre, qui l'a modifié en dernier et qui l'a approuvé. Seules les personnes qui approuvent les ordres le voient |

Les boutons à côté du bouton principal :

| Bouton | Ce qu'il fait |
|---|---|
| **View** (« Voir ») | Montre l'ordre tel qu'il s'imprime. Les mêmes boutons sont à côté du document |
| Le crayon, **Edit** (« Modifier ») | Ouvre le formulaire. Il est là jusqu'à l'envoi pour approbation |
| Le cadenas, **Request Unlock** (« Demander le déverrouillage ») | Rouvre un ordre approuvé, avec un motif ([Corriger un ordre approuvé](#ops-transit-correct)) |
| **Transit order actions** (« Actions de l'ordre de transit »), les trois points | Tout le reste : **Print** (« Imprimer »), **History** (« Historique »), et ce que l'ordre permet à ce moment |

### Lire son historique {#ops-transit-history}

1. Ouvrez l'ordre.
2. Appuyez sur **Transit order actions** (« Actions de l'ordre de transit »), puis sur **History** (« Historique »).

Chaque étape y est, la plus récente en premier : qui l'a faite, quand, et le motif s'il a été donné.

### Imprimer un ordre de transit {#ops-transit-print}

1. Ouvrez l'ordre.
2. Appuyez sur **Transit order actions** (« Actions de l'ordre de transit »), puis sur **Print** (« Imprimer »).

## L'approbation et la signature de votre entreprise {#ops-transit-approval screen=/operations/transit-orders}

Une seule approbation fait trois choses : elle accepte l'ordre, lui donne son numéro, et y appose la signature de
l'approbateur. Son nom et sa fonction sont imprimés. L'ordre revient prêt à être envoyé.

La fonction est celle de la fiche employé de l'approbateur, dans [People & HR · Employees](/hr/employees).
Si elle n'y est pas, seul son nom est imprimé.

### Envoyer un ordre pour approbation {#ops-transit-submit needs="MOD-30 create"}

1. Ouvrez l'ordre.
2. Appuyez sur **Send for Approval** (« Envoyer pour approbation »), et confirmez.

L'ordre est verrouillé jusqu'à la décision, et sa page nomme le rôle qu'il attend. Il manque
quelque chose quand le bouton est **Complete the Order** (« Compléter l'ordre ») : appuyez dessus, et remplissez ce que la page nomme.

Pour modifier l'ordre avant la réponse, appuyez sur **Withdraw** (« Retirer »). Il est de nouveau à vous.

### Approuver et signer un ordre {#ops-transit-approve}

1. Ouvrez l'ordre depuis la notification, ou appuyez sur **Review** (« Examiner ») sur sa ligne dans [Control · Approvals](/control/approvals).
   Cette fenêtre montre le document et a les deux mêmes boutons.
2. Lisez-le. Sur la page de l'ordre, **View** (« Voir ») le montre tel qu'il s'imprime.
3. Appuyez sur **Approve** (« Approuver »). ![Un ordre qui attend son approbateur](shot:ops-transit-approve)
4. Confirmez que c'est bien vous : votre empreinte, ou **Use My Password** (« Utiliser mon mot de passe »).

L'ordre a son numéro et votre signature, et la personne qui l'a rédigé est prévenue. Appuyez plutôt sur **Reject** (« Rejeter ») pour
le renvoyer : le motif que vous écrivez est affiché sur l'ordre.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Not approved. « Non approuvé. » | L'approbateur l'a renvoyé, avec son motif en dessous | Corrigez l'ordre, puis appuyez de nouveau sur **Send for Approval** |
| Approved. It waits for our signature before it can go to the client. « Approuvé. Il attend notre signature avant de partir chez le client. » | Aucune signature n'a été apposée avec l'approbation | Une personne qui peut signer pour votre entreprise l'ouvre et appuie sur **Sign** (« Signer ») |
| Approved, but your signature could not be put on it. Open it to sign it. « Approuvé, mais votre signature n'a pas pu y être apposée. Ouvrez-le pour le signer. » | L'approbation compte, pas la signature | Ouvrez l'ordre et appuyez sur **Sign** |
| Its file is closed, so this draft can no longer be changed or sent. « Son dossier est clos : ce brouillon ne peut plus être modifié ni envoyé. » | Le dossier d'opérations est terminé | Un dossier clos le reste. Rédigez l'ordre sur un dossier encore ouvert |

## La signature du client {#ops-transit-client screen=/operations/transit-orders}

Le client signe en ligne, depuis l'e-mail que vous envoyez, ou à la main sur l'ordre imprimé. Les deux ont la même valeur :
l'ordre devient **Signed** (« Signé ») et reste verrouillé. Il peut encore être corrigé, dans une [nouvelle version](#ops-transit-correct).

### Envoyer un ordre au client {#ops-transit-send needs="MOD-30 create"}

1. Ouvrez l'ordre approuvé.
2. Appuyez sur **Send to Client** (« Envoyer au client »). ![La fenêtre Send Transit Order](shot:ops-transit-send)
3. Vérifiez **From** (« De »), l'adresse d'où il part, et **To** (« À »), le contact du client enregistré. Seul un contact enregistré
   peut être invité à signer en ligne.
4. Vérifiez **Who May Sign** (« Qui peut signer ») : les personnes que le client a nommées. Elles seules peuvent signer. Quand personne n'y est encore,
   saisissez le **Full Name** (« Nom complet »), le **Role** (« Rôle ») et **Their Email** (« Son e-mail ») de la personne qui peut signer selon le client. **Add Someone** (« Ajouter une personne ») en
   ajoute une autre.
5. Pour répondre dans une conversation par e-mail que vous avez déjà avec ce client, cochez **Attach to an Existing
   Conversation** (« Rattacher à une conversation existante ») et choisissez-la dans **Conversation**. Quand la vôtre est déjà ouverte, elle est choisie pour vous. L'e-mail part
   alors comme une réponse, sous le même objet. Vous voyez cette case quand vous pouvez envoyer depuis une boîte dans Praxis.
6. Lisez le **Message**, et modifiez-le si vous voulez. Choisissez la **Language of the email and the PDF** (« Langue de l'e-mail et du PDF »).
7. Appuyez sur **Send to Client** dans la fenêtre.

L'e-mail porte l'ordre en PDF, et un bouton pour le lire et le signer. Le client confirme avec un code, qui part
à l'adresse e-mail de la personne qui peut signer, quel que soit le destinataire de l'e-mail. La page de l'ordre montre à qui il
est parti et quand. Vous êtes prévenu dès qu'il signe.

Dans TEST, aucun e-mail ne part et personne ne peut signer en ligne : la fenêtre le dit, et l'ordre avance comme s'il avait été
envoyé. Pour vous exercer aux étapes suivantes, enregistrez la signature comme si elle était donnée sur papier.

Pour l'envoyer encore une fois, appuyez sur **Transit order actions** (« Actions de l'ordre de transit »), puis sur **Send Again** (« Renvoyer »). Une fois que le client a signé, il
s'appelle **Send the Signed Copy** (« Envoyer la copie signée »).

### Confirmer une copie renvoyée par le client {#ops-transit-returned needs="MOD-64 create"}

Le client peut aussi imprimer l'ordre depuis le lien, le signer à la main et renvoyer un scan. Rien n'est signé tant que
l'un de vous ne l'a pas regardé : la page de l'ordre montre alors qui a renvoyé la copie signée.

1. Appuyez sur **View** (« Voir ») et vérifiez la signature et le tampon.
2. Appuyez sur **Confirm the Signed Copy** (« Confirmer la copie signée »), et une deuxième fois dans la fenêtre. L'ordre devient **Signed** (« Signé »).

Quand il manque quelque chose, appuyez sur **Refuse the Copy** (« Refuser la copie ») et écrivez **What Is Wrong With It** (« Ce qui ne va pas »). Le client reçoit un e-mail
avec votre motif et un nouveau lien pour envoyer une autre copie.

### Enregistrer une signature donnée sur papier {#ops-transit-paper needs="MOD-30 edit"}

1. Imprimez l'ordre et faites-le signer et tamponner par le client.
2. Numérisez-le, ou prenez-en une photo nette.
3. Ouvrez l'ordre et appuyez sur **Client Signed on Paper** (« Signé sur papier par le client »). Avant l'envoi de l'ordre, ce bouton est derrière
   **Transit order actions**. ![La fenêtre de la copie signée](shot:ops-transit-paper)
4. Ajoutez la **Signed Copy** (« Copie signée »).
5. Saisissez **Signed By** (« Signé par »), le nom qui figure sur le tampon du client.
6. Vérifiez **Signed On** (« Signé le »), le jour écrit à côté de sa signature. Il s'imprime sur l'ordre à côté de son nom.
7. Appuyez sur **Record Signature** (« Enregistrer la signature »).

L'ordre devient **Signed**. **View Signed Copy** (« Voir la copie signée ») ouvre la copie.

### Envoyer pour signature à plusieurs personnes {#ops-transit-several needs="MOD-30 create"}

**Send to Client** s'adresse à une seule personne. Quand le client doit donner deux signatures, ou qu'un collègue signe aussi :

1. Ouvrez l'ordre approuvé.
2. Appuyez sur **Transit order actions**, puis sur **Send for Signature** (« Envoyer pour signature »).
3. Choisissez les personnes, et mettez-les dans l'ordre sous **Signing Order** (« Ordre de signature »).
4. Appuyez sur **Send** (« Envoyer »).

Chaque personne reçoit son propre lien quand la précédente a signé. Utilisez ceci ou **Send to Client**, pas les deux :
une seule demande suffit. Quand c'est au tour d'un
collègue, l'ordre le lui dit et son bouton principal est **Sign** (« Signer »).

### Quand le client refuse {#ops-transit-refused needs="MOD-30 edit"}

Vous êtes prévenu aussitôt, avec son motif, et l'ordre affiche **Refused by the Client** (« Refusé par le client »).

![Un ordre que le client a refusé de signer](shot:ops-transit-refused)

1. Ouvrez l'ordre et lisez le motif.
2. Appuyez sur **Correct the Order** (« Corriger l'ordre »). Le formulaire s'ouvre.
3. Corrigez-le et enregistrez.
4. Appuyez sur **Send for Approval**, puis envoyez-le au client une fois approuvé.

Il garde son numéro. Les deux signatures sont données de nouveau, car le document a changé.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| This address cannot sign online. « Cette adresse ne peut pas signer en ligne. » | Ce n'est pas un contact du client. L'e-mail part avec le PDF seul | Choisissez un contact, ou ajoutez la personne à la fiche du client dans [Master Data · Clients](/master/clients) |
| This order is already out for signature with several people. Their links keep working. « Cet ordre est déjà en cours de signature auprès de plusieurs personnes. Leurs liens restent valables. » | **Send for Signature** a été utilisé | Attendez leurs signatures, ou envoyez le PDF seul |
| This conversation is no longer here. Choose another one, or send a new email. « Cette conversation n'est plus ici. Choisissez-en une autre, ou envoyez un nouvel e-mail. » | Elle a été déplacée, ou vous ne pouvez plus l'ouvrir | Choisissez-en une autre, ou décochez **Attach to an Existing Conversation** (« Rattacher à une conversation existante ») |
| The client cannot have signed on a day that is still to come. « Le client ne peut pas avoir signé un jour qui n'est pas encore arrivé. » | **Signed On** est après aujourd'hui | Saisissez le jour écrit à côté de la signature |
| The email was not delivered. « L'e-mail n'a pas été remis. » | Il n'est pas parti, et la raison est en dessous | Vérifiez l'adresse et renvoyez-le |
| TEST does not send emails or client links. « TEST n'envoie ni e-mails ni liens clients. » | Vous vous exercez dans TEST | Rien. Dans LIVE, l'e-mail part |

## Corriger un ordre approuvé {#ops-transit-correct screen=/operations/transit-orders needs="MOD-30 edit"}

Un ordre approuvé est verrouillé, pour que personne ne change ce qui a été signé. Pour le corriger, dites pourquoi :

1. Ouvrez l'ordre.
2. Appuyez sur le cadenas, **Request Unlock** (« Demander le déverrouillage »). ![La fenêtre qui déverrouille un ordre](shot:ops-transit-unlock)
3. Écrivez le **Reason** (« Motif »). Il reste dans l'**History** (« Historique ») de l'ordre.
4. Appuyez sur **Unlock and Edit** (« Déverrouiller et modifier »). Le formulaire s'ouvre.
5. Corrigez l'ordre et enregistrez-le.
6. Appuyez sur **Send for Approval** (« Envoyer pour approbation »).

L'ordre garde son numéro. La signature de votre entreprise est retirée, et tout lien reçu par le client cesse de fonctionner :
l'ordre corrigé est approuvé, signé et envoyé de nouveau.

Une fois que le client a signé, le même cadenas rouvre l'ordre dans une nouvelle version. Seul quelqu'un qui peut
approuver les ordres le voit. Les étapes sont les mêmes :

- Quand vous enregistrez votre correction, l'ordre redevient un brouillon, **Version 2**, avec le même numéro. Il est approuvé, envoyé et signé à nouveau par les deux parties.
- La version signée est conservée. **Details** (« Détails »), **Earlier Versions** (« Versions précédentes ») montre qui l'a remplacée, quand et pourquoi, et **View Signed File** (« Voir le fichier signé ») l'ouvre.

Une fois la déclaration enregistrée, l'ordre ne peut plus être corrigé.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| This transit order is approved, so it is locked. Unlock it first, and say why. « Cet ordre de transit est approuvé, donc verrouillé. Déverrouillez-le d'abord, en disant pourquoi. » | Quelqu'un l'a approuvé pendant que votre formulaire était ouvert | Appuyez sur **Request Unlock** |
| The client has signed this transit order, so it is locked. Unlock it to correct it as a new version. « Le client a signé cet ordre de transit : il est verrouillé. Déverrouillez-le pour le corriger dans une nouvelle version. » | Le client a signé pendant que votre formulaire était ouvert | Appuyez sur **Request Unlock**, ou demandez à quelqu'un qui approuve les ordres |
| Its declaration is lodged with customs, so this transit order can no longer be corrected. « Sa déclaration est déposée en douane : cet ordre de transit ne peut plus être corrigé. » | La douane l'a déjà | Gardez l'ordre tel qu'il est |

## La déclaration, et l'annulation {#ops-transit-end screen=/operations/transit-orders}

### Enregistrer la déclaration en douane {#ops-transit-lodge needs="MOD-30 edit"}

1. Ouvrez l'ordre signé.
2. Appuyez sur **Record Declaration** (« Enregistrer la déclaration »).
3. Saisissez la **Declaration Reference** (« Référence de la déclaration »), par exemple `D-4471/2026`.
4. Appuyez sur **Record Declaration** dans la fenêtre.

L'ordre devient **Lodged** (« Déposé ») et définitif. Son dossier d'opérations reprend le numéro, et son jalon de déclaration est
terminé.

### Annuler un ordre {#ops-transit-cancel needs="MOD-30 approve"}

1. Ouvrez l'ordre.
2. Appuyez sur **Transit order actions** (« Actions de l'ordre de transit »), puis sur **Cancel Order** (« Annuler l'ordre »).
3. Écrivez le **Reason** (« Motif »), puis appuyez sur **Cancel Order**.

> **Important:** Un ordre annulé ne peut pas être rouvert. Son numéro est conservé, avec votre motif, et n'est jamais donné
> à un autre ordre.

#### Voir aussi

- [Approbations](#ctl-approvals) : toutes les demandes qui attendent une décision.
- [Ma signature](#ws-my-signature) : la signature que portent vos approbations.
- [Messagerie](#sc-mail) : vos conversations avec le client.

```legend ops-transit-list
1: Rédiger un ordre de transit
2: Affiche seulement ces ordres
3: Un numéro, un dossier, un client ou une déclaration
```

```legend ops-transit-new
1: L'expédition et la marchandise en sont reprises
2: Le régime de la déclaration
3: La valeur en douane de la marchandise
```

```legend ops-transit-ready
1: La prochaine étape
2: L'ordre tel qu'il s'imprime
3: Rouvre l'ordre pour le corriger
4: Tout le reste
```

```legend ops-transit-approve
1: Accepte l'ordre, le numérote et le signe
2: Renvoie l'ordre avec votre motif
3: L'ordre tel qu'il s'imprime
```

```legend ops-transit-send
1: Le contact du client enregistré
2: Seules les personnes nommées ici peuvent signer
```

```legend ops-transit-paper
1: Le nom qui figure sur le tampon du client
2: L'ordre devient signé
```

```legend ops-transit-refused
1: Rouvre l'ordre avec le même numéro
```

```legend ops-transit-unlock
1: Pourquoi l'ordre doit être corrigé
2: Ouvre le formulaire
```
