---
title: Ventes et CRM · Prospects
summary: Suivre chaque société de sa première demande jusqu'à l'affaire gagnée : le pipeline ouvert, la fiche de la société, sa prochaine étape, l'écrire, lui demander ses documents et faire chiffrer une demande par les opérations.
---

**Leads** (« Prospects ») est l'endroit où une vente commence et se termine. Une société arrive, vous ouvrez sa
fiche, et tout ce que vous faites pour elle se fait depuis là : lui écrire, lui demander ses documents,
enregistrer la demande, la faire chiffrer par les opérations, envoyer le devis, puis en faire un client quand
l'affaire est gagnée. Les commerciaux y travaillent chaque jour ; les opérations ne voient que les prix qu'on
leur demande, dans **Costing Requests** (« Demandes de chiffrage »).

## Prospects {#sales-leads screen=/sales/leads}

Le pipeline ouvert : chaque prospect, et chaque client avec une affaire en cours. Un client sans rien en
cours quitte la liste mais reste dans Master Data ; une nouvelle demande le fait revenir.

![La liste Leads](shot:sales-leads)

| Élément | Ce qu'il signifie |
|---|---|
| **All** (« Tous ») | Toutes les sociétés du pipeline. La liste s'ouvre toujours ici. |
| **Mine** (« Les miens ») | Seulement les sociétés dont vous êtes responsable. |
| **Prospects** | Les sociétés qui ne sont pas encore clientes. |
| **Clients** | Les clients avec une demande ou une prochaine étape en cours. |
| **More Views** (« Autres vues ») | **Archived** (« Archivé »), les sociétés que vous avez clôturées, et **All Clients** (« Tous les clients »), qui ouvre la liste de tous les clients dans Master Data. |
| **Due Today** (« Pour aujourd'hui ») et **Overdue** (« En retard ») | Les sociétés dont la prochaine étape est due aujourd'hui, ou en retard. |
| **Open Value** (« Valeur en cours ») | Ce que valent les demandes en cours, si votre rôle peut voir les montants. |
| **List** (« Liste ») et **Board** (« Tableau ») | Les mêmes sociétés en lignes, ou en colonnes selon leur avancement. |

Chaque ligne montre le nom de la société, s'il s'agit d'un **Prospect** ou d'un **Client**, et sa prochaine
étape avec sa date. Une société marquée **No next step** (« Pas de prochaine étape ») en a besoin : ouvrez-la
et fixez-en une.

### Trouver une société {#sales-leads-find}

1. Ouvrez [Sales & CRM · Leads](/sales/leads).
2. Tapez dans **Search companies** (« Rechercher une société ») : une société, un contact, un numéro de
   téléphone ou la référence d'une demande.
3. Appuyez sur une ligne. La fiche de la société s'ouvre à côté de la liste.

### Saisir un prospect {#sales-leads-capture needs="MOD-20 create"}

1. Ouvrez [Sales & CRM · Leads](/sales/leads).
2. Appuyez sur **Capture Lead** (« Saisir un prospect »).
3. Saisissez la société, la personne à qui vous avez parlé et comment la joindre, puis enregistrez. La fiche
   de la société s'ouvre, prête pour sa première demande.

#### Messages You May See

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| The pipeline is empty | Aucune société n'est ouverte dans cette vue. | Appuyez sur **Show All** (« Tout afficher »), ou sur **Capture Lead** pour en ajouter une. |
| No companies match | Rien ne correspond à ce que vous avez tapé. | Vérifiez l'orthographe, ou cherchez le contact ou le numéro de téléphone. |

## La fiche d'une société {#sales-lead-record screen=/sales/leads}

La fiche raconte toute l'histoire d'une société. Son nom et son statut sont en haut, avec deux boutons :
l'enveloppe, qui écrit un e-mail, et le bouton principal, la prochaine étape. Tout le reste de ce que vous
pouvez faire se trouve sous **Company Actions** (« Actions sur la société »), le bouton ⋯.

![La fiche d'une société](shot:sales-lead-record)

Le bouton principal propose toujours l'étape qui fait avancer la société :

| Où en est la société | Le bouton principal |
|---|---|
| Archivée | **Reopen** (« Rouvrir ») |
| Un prospect dont la demande est gagnée | **Make Client** (« Passer en client ») |
| Rien en cours | **New Request** (« Nouvelle demande ») |
| Une demande sans chiffrage demandé et sans devis | **Request Costing** (« Demander un chiffrage ») |
| Les opérations la chiffrent | **Log Activity** (« Noter une activité »), pour relancer la société pendant que vous attendez |
| Les opérations l'ont chiffrée | **Create Quotation** (« Créer le devis ») |
| Devis envoyé | **Log Activity**, pour relancer le devis |

Une étape que votre rôle ne peut pas faire est sautée : le bouton ne propose jamais ce qui vous est interdit.

Les quatre onglets :

| Onglet | Ce qu'il contient |
|---|---|
| **Activity** (« Activité ») | Chaque appel, note, réunion, e-mail, chiffrage et devis, du plus récent au plus ancien. |
| **Requests** (« Demandes ») | Chaque demande, son étape, sa valeur et, une fois demandé, son **Costing** (« Coûts »). |
| **Quotations** (« Devis ») | Les devis envoyés à la société, si votre rôle peut les voir. |
| **Details** (« Détails ») | Le contact, l'adresse et le responsable de la société. |

### Écrire à la société {#sales-lead-email needs="MOD-72 create"}

1. Ouvrez la fiche de la société.
2. Appuyez sur l'enveloppe à côté du bouton principal, ou sur l'adresse e-mail de la société.
3. Rédigez et envoyez. L'e-mail et la réponse sont gardés dans l'**Activity** (« Activité ») de la société.

### Demander des documents {#sales-lead-documents needs="MOD-72 create"}

Demandez à la société, en un seul e-mail, les documents dont sa fiche client aura besoin.

1. Ouvrez la fiche de la société et appuyez sur **Company Actions** (« Actions sur la société »).
2. Appuyez sur **Request Documents** (« Demander les documents »). ![La liste de Request Documents](shot:sales-lead-documents)
3. Cochez ce qu'il faut demander. Un document déjà **On File** (« Enregistré ») n'est pas coché.
4. Choisissez la **Language** (« Langue ») de l'e-mail : celle de la société est choisie pour vous.
5. Appuyez sur **Write Email** (« Rédiger un e-mail »). L'e-mail s'ouvre avec la liste. Relisez-le et
   envoyez-le.

Quand la société répond, ses pièces jointes attendent sur la demande : voir
[Classer la pièce jointe d'une réponse](#sales-lead-file-mail).

#### Messages You May See

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| No document is set as required for clients yet. Set them in Master Data under Document Types. | Votre entreprise n'a pas indiqué quels documents un client doit fournir. | Demandez à la personne qui tient Master Data de les définir. |
| This company has no email yet: add the address in the email. | La fiche de la société n'a pas d'adresse e-mail. | Saisissez l'adresse dans l'e-mail avant de l'envoyer. |

### Classer la pièce jointe d'une réponse {#sales-lead-file-mail needs="MOD-20 edit"}

1. Ouvrez la fiche de la société, puis la demande dans son onglet **Requests** (« Demandes »).
2. Sous **From the Company's Mail** (« Depuis les e-mails de la société »), trouvez le fichier envoyé par la
   société.
3. Appuyez sur **File on Request** (« Classer sur la demande »). Le fichier rejoint les documents de la
   demande et reste dans la bibliothèque.

### Enregistrer une demande {#sales-lead-request needs="MOD-20 create"}

1. Ouvrez la fiche de la société.
2. Appuyez sur **New Request** (« Nouvelle demande »), le bouton principal quand rien n'est en cours, ou dans
   **Company Actions** (« Actions sur la société »).
3. Indiquez ce que la société veut faire transporter, le service et l'itinéraire, puis enregistrez.

### Demander un chiffrage {#sales-lead-costing needs="MOD-20 edit"}

Les opérations chiffrent la demande dans l'éditeur de chiffrage et vous la renvoient. Aucun dossier
d'opérations n'est ouvert pour la chiffrer.

1. Ouvrez la fiche de la société.
2. Appuyez sur **Request Costing** (« Demander un chiffrage »). ![Le formulaire Request Costing](shot:sales-lead-costing)
3. Choisissez la **Request** (« Demande ») si la société en a plusieurs en cours.
4. Vérifiez **Needed By** (« Pour le ») : deux jours ouvrés à partir d'aujourd'hui sont choisis pour vous.
5. Laissez **Send To** (« Envoyer à ») sur **Operations** (« Opérations ») pour que toute personne qui chiffre
   puisse la prendre, ou choisissez une personne.
6. Ajoutez des collègues dans **Also Tell** (« Informer aussi ») : ils sont avertis quand le chiffrage est
   prêt.
7. Remplissez les **File Details** (« Détails du dossier ») dont le service a besoin. Les champs obligatoires
   sont marqués.
8. Appuyez sur **Send to Operations** (« Envoyer aux opérations »). La demande affiche **Costing** (« Coûts »)
   avec sa date limite, et l'**Activity** (« Activité ») de la société affiche **Costing requested**
   (« Chiffrage demandé »).

Quand les opérations la renvoient, l'**Activity** affiche **Costing ready** (« Chiffrage prêt ») et le bouton
principal devient **Create Quotation** (« Créer le devis »).

#### Messages You May See

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Fill in the required file fields | Un champ dont les opérations ont besoin est vide. | Remplissez les champs marqués sous **File Details**. |
| Choose the service on the request first: Operations price a service. | La demande n'a pas de service. | Ouvrez la demande, choisissez le service, puis redemandez. |
| A costing is already asked for on this request. | Les opérations ont déjà cette demande. | Attendez-la, ou ouvrez-la depuis le **Costing** de la demande. |
| This person cannot price costings. Pick someone who can, or send it to Operations as a team. | La personne choisie ne peut pas chiffrer. | Choisissez quelqu'un d'autre, ou laissez-la aux **Operations**. |

### Créer le devis {#sales-lead-quote needs="MOD-27 create"}

1. Ouvrez la fiche de la société. Le bouton principal indique **Create Quotation** (« Créer le devis ») dès que
   le chiffrage est prêt.
2. Appuyez dessus. Le devis est créé à partir du chiffrage et s'ouvre dans l'éditeur.
3. Vérifiez les prix et le texte, puis envoyez-le.

Sans chiffrage, **New Quotation** (« Nouveau devis ») dans **Company Actions** (« Actions sur la société »)
commence un devis vide.

### Noter une activité {#sales-lead-log needs="MOD-20 edit"}

1. Ouvrez la fiche de la société.
2. Appuyez sur **Log Activity** (« Noter une activité ») : ce qui s'est passé (un appel, une visite, une note)
   et la prochaine étape avec sa date.
3. Enregistrez. La prochaine étape arrive dans votre **Today** (« Aujourd'hui ») de My Workspace.

### Passer en client {#sales-lead-client needs="MOD-20 edit, MOD-03 create"}

Quand la demande d'un prospect est gagnée, le bouton principal indique **Make Client** (« Passer en client »).

1. Appuyez sur **Make Client**.
2. Remplissez les champs client dont Master Data a besoin, puis enregistrez. La société devient un
   **Client**.

Quand une demande est gagnée, le chiffrage fait par les opérations passe sur le nouveau dossier
d'opérations : personne ne la chiffre deux fois.

Quand un client accepte un devis en ligne, la société devient client et son dossier d'opérations s'ouvre
aussitôt, même si sa fiche n'a pas encore les champs exigés par votre société, comme le NIU, le RCCM ou le
téléphone. Le client est alors enregistré en **Draft** (« Brouillon »), et la Finance reçoit une
notification qui nomme ce qui reste à compléter avant la première facture. Ce que le client a indiqué en
acceptant (la date où la marchandise est prête, qui appeler à l'enlèvement et à la livraison) figure déjà
sur le dossier d'opérations.

### Archiver ou rouvrir {#sales-lead-archive needs="MOD-20 approve"}

1. Appuyez sur **Company Actions** (« Actions sur la société »), puis sur **Archive** (« Archiver »), et dites
   pourquoi. La société quitte le pipeline ; vous la retrouvez sous **More Views** (« Autres vues »),
   **Archived** (« Archivé »).
2. {needs="MOD-20 edit"} Pour la faire revenir, ouvrez-la et appuyez sur **Reopen** (« Rouvrir »).

#### Related

- [Demandes de chiffrage](#sales-costing-requests)

## Demandes de chiffrage {#sales-costing-requests screen=/costing/requests}

Le côté des opérations : les demandes que les ventes ont confiées pour chiffrage, avant tout dossier
d'opérations. L'écran se trouve sous **Costing** (« Coûts »).

| Élément | Ce qu'il signifie |
|---|---|
| **New** (« Nouveau ») | Demandée et pas encore commencée. |
| **Due Today** (« Pour aujourd'hui ») et **Overdue** (« En retard ») | Attendue pour aujourd'hui, ou en retard. |
| **Priced This Week** (« Chiffrées cette semaine ») | Renvoyées aux ventes cette semaine. |
| **To Price** (« À chiffrer »), **Mine** (« Les miens »), **Priced** (« Chiffrée »), **All** (« Tous ») | Les vues : ce qui attend, les vôtres, celles qui sont faites, ou tout. |
| **Requested** (« Demandé »), **Being Priced** (« En chiffrage »), **Priced**, **Withdrawn** (« Retirée ») | Où en est chacune. **Withdrawn** signifie que les ventes l'ont retirée, ou que la demande a été gagnée ou perdue avant. |

### Chiffrer une demande {#sales-costing-price needs="MOD-46 create"}

1. Ouvrez [Costing · Costing Requests](/costing/requests).
2. Appuyez sur **Start Pricing** (« Commencer le chiffrage ») sur une ligne. Un chiffrage s'ouvre dans
   l'éditeur, avec la demande de la société au-dessus. Si personne ne l'avait prise, elle est maintenant à
   vous, et sa date limite est dans votre **Today** (« Aujourd'hui »).
3. Ajoutez les lignes, ou appuyez sur **Suggest charges** pour charger les frais habituels du service.
4. Soumettez-le pour approbation comme tout chiffrage.

### L'envoyer aux ventes {#sales-costing-send needs="MOD-46 edit"}

1. Ouvrez le chiffrage, ou trouvez sa ligne dans **Costing Requests** (« Demandes de chiffrage »).
2. Appuyez sur **Send to Sales** (« Envoyer aux ventes »). Le commercial, le responsable de la demande et les
   personnes qu'ils ont ajoutées sont avertis. La ligne indique **Priced** (« Chiffrée »).

#### Messages You May See

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Price at least one line on the costing before sending it to Sales. | Le chiffrage est vide. | Ajoutez d'abord les lignes. |
| Submit the costing for approval before sending it to Sales. Sales quote only from a checked costing. | Le chiffrage est encore un brouillon. | Soumettez-le pour approbation, puis envoyez-le. |
| This costing request is already settled. | Elle a été chiffrée ou retirée. | Rien : elle est terminée. |
| Nothing to price | Aucune demande n'attend. | Rien à faire. |

```legend sales-leads
1: Les sociétés archivées, et tous les clients dans Master Data
2: Ajoute une société
```

```legend sales-lead-record
1: Écrit à la société
2: La prochaine étape : ce qui fait avancer la société
3: Tout le reste de ce que vous pouvez faire
```

```legend sales-lead-documents
1: Ouvre l'e-mail avec la liste
```

```legend sales-lead-costing
1: Avertis quand le chiffrage est prêt
2: Ce dont les opérations ont besoin pour ce service
3: Envoie la demande dans la file
```
