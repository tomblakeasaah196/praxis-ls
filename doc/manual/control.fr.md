---
title: Contrôle interne
summary: Qui travaille dans Praxis et ce que chacun peut faire, qui approuve quoi et dans quel ordre, les alertes de conformité, les personnes extérieures à votre entreprise qui se connectent, la trace de tout ce qui a été fait et ce que coûte l'IA Praxis.
---

Control (« Contrôle interne ») est l'endroit où votre entreprise décide qui fait quoi dans Praxis. Neuf onglets, du quotidien à l'occasionnel : ce qui attend une décision (**Approvals**, « Approbations »), qui la prend et dans quel ordre (**Approval Chains**), ce que les contrôles de conformité ont trouvé (**Compliance Flags**, « Alertes de conformité »), les personnes qui se connectent (**Users**, « Utilisateurs ») et ce que chaque métier peut faire (**Roles**, « Rôles »), les personnes extérieures à votre entreprise qui se connectent (**Portal Access**), la trace de tout ce qui a été fait (**Audit Log**) et ce que coûte l'IA Praxis (**AI Control**, « Budget IA »).

La plupart des gens ne voient ici que **Overview** (« Vue d'ensemble ») et **Compliance Flags**. Le reste est pour votre administrateur, votre direction et le CEO.

## Qui peut faire quoi {#ctl-access}

Voici les rôles avec lesquels démarre une nouvelle entreprise. Votre entreprise peut les modifier dans
[Control · Roles](/control/roles).

| Rôle | Ouvre | Peut modifier |
|---|---|---|
| CEO | Tous les onglets | Tout. Le CEO a d'office tous les accès : son accès ne peut pas être limité |
| Super Admin | Tous les onglets | Les circuits d'approbation ; les utilisateurs, leurs rôles (tous sauf CEO) et leur accès aux agences ; le nom des rôles ; l'accès au portail ; les alertes de conformité. Consulte l'Audit Log et AI Control |
| Management (« Comité de direction ») | Tous les onglets sauf l'Audit Log | Rien ici : il consulte |
| Operations, Sales, Human Resources, Fleet, Procurement, Warehouse | **Overview** et **Compliance Flags** | Les alertes de conformité : importer, demander, dispenser |
| Finance, Accountant | **Overview** et **Compliance Flags** | Rien ici : il consulte |

Deux choses restent au CEO sur une nouvelle entreprise, parce qu'elles décident de ce que tous les autres
peuvent faire : ce qu'un rôle peut faire ([Modifier ce qu'un rôle peut faire](#ctl-role-access)), et les accès
supplémentaires et les habilitations d'une personne ([Donner un accès à quelqu'un](#ctl-user-access)). Le CEO peut le
confier à un autre rôle, dans Roles, sur la ligne *Control: Users & Roles*, au niveau **Approve**
(« Approbation »).

**Approvals** s'ouvre aussi pour toute personne qui a quelque chose à décider, quel que soit son rôle : celle
qui peut approuver un type de fiche, qui a un rôle nommé dans le circuit d'approbation des clients, des
fournisseurs, de vos propres sociétés ou des comptes de trésorerie, ou qui est le responsable hiérarchique de
quelqu'un. Elle ne lit que les demandes auxquelles elle peut répondre.

Un onglet que vous ne pouvez pas ouvrir n'est pas dans votre barre d'onglets, et un bouton que vous ne pouvez
pas utiliser n'est pas affiché.

## Vue d'ensemble {#ctl-overview screen=/control/overview}

Overview compte ce qui demande votre attention, et chaque chiffre ouvre l'onglet qu'il compte.

![La vue d'ensemble de Control](shot:ctl-overview)

| Élément | Ce qu'il montre |
|---|---|
| **Approvals Waiting** (« Approbations en attente ») | Les demandes qui attendent une décision que vous pouvez prendre ([Approbations](#ctl-approvals)) |
| **Open Compliance Flags** (« Alertes de conformité ouvertes ») | Les problèmes trouvés par les contrôles de conformité et que personne n'a traités ([Alertes de conformité](#ctl-flags)) |
| **Documents** | Les documents de votre Library, et combien sont arrivés ce mois-ci |
| **AI Spend This Month** (« Dépense IA ce mois-ci ») | Ce que l'IA Praxis a coûté ce mois-ci, et le budget auquel elle s'arrête ([AI Control](#ctl-ai)) |
| **Recent Documents** (« Documents récents ») | Les derniers documents que vous avez ouverts dans la bibliothèque. Appuyez sur l'un d'eux pour le lire. Le message **Nothing uploaded yet.** (« Rien n'a encore été importé. ») veut dire que vous n'en avez ouvert aucun |

Vous voyez les chiffres de ce que vous pouvez ouvrir : une personne qui ne peut pas ouvrir Approvals n'a pas
**Approvals Waiting**.

[Vidéo : ce que compte la vue d'ensemble](video:ctl2-decisions-and-the-record@00:28)

## Approbations {#ctl-approvals screen=/control/approvals}

Approvals liste les demandes qui attendent une décision que vous pouvez prendre : celles dont vous pouvez
décider l'étape, et toutes pour le CEO. LIVE et TEST ont chacun leur liste. Dans TEST, une modification d'un
client, d'un fournisseur, d'une de vos propres sociétés ou d'un compte de trésorerie s'applique aussitôt et
n'attend jamais.

La décision est expliquée là où vous la rencontrez : depuis **Awaiting Me** sur votre journée
([Lire une alerte ou une approbation](#ws-today-alerts)), sur un client ou un fournisseur
([Les modifications soumises à approbation](#mdp-approvals)), et quand l'IA Praxis vous demande de confirmer une
modification ([Confirmer une modification](#ai-confirm)). Cette section décrit la liste elle-même.

![La liste Approvals](shot:ctl-approvals)

| Colonne | Ce qu'elle montre |
|---|---|
| **Pending** (« En attente »), **To Validate** (« À valider »), **To Approve** (« À approuver ») | Combien attendent, et combien à chaque type d'étape. Appuyez sur l'un d'eux pour ne voir que celles-là |
| Le champ de recherche | Trouve une demande par son numéro, son client ou la personne qui l'a faite |
| **Item** (« Élément ») | Ce qui attend : la fiche et la modification, par exemple une demande de congé avec ses dates. Une facture, une facture fournisseur ou une autre pièce d'argent dit à qui elle se rapporte, son numéro et sa date ; une facture, de client ou de fournisseur, dit aussi son dossier. Une facture qui diffère de son devis dit pourquoi en dessous : *Differs from the quotation: …* (« Diffère du devis : … »). Un document qui reçoit son numéro à l'approbation n'en a pas encore : il est désigné par son client, son fournisseur ou son dossier, par exemple *Payment request for SLS-OPS-2026-0012* |
| **Approval Chain** (« Circuit d'approbation ») | Le circuit sur lequel elle se trouve ([Circuits d'approbation](#ctl-chains)), et en dessous l'étape atteinte : **Validate** (« Valider ») ou **Approve** (« Approuver »), et son numéro. **Line Manager** (« Responsable hiérarchique ») quand elle attend le responsable du demandeur, **You, as Line Manager** (« Vous, comme responsable hiérarchique ») quand c'est vous. **On Its Screen** (« À décider sur la fiche ») quand elle se décide sur son propre écran |
| **Raised By** (« Demandé par ») | Qui a demandé. **You** (« Vous ») quand c'est vous |
| **Amount · XAF** (« Montant · XAF ») | Son montant, quand elle en a un |
| **Waiting Since** (« En attente depuis ») | Quand elle est arrivée |

Chaque ligne a un seul bouton, **Review** (« Examiner »), et appuyer n'importe où sur la ligne fait la même
chose : la demande s'ouvre pour être décidée ([Examiner une demande](#ctl-approval-review)).

Qui peut décider une demande :

- la personne que l'étape désigne : le responsable hiérarchique du demandeur, pour une étape **Line Manager** ;
- pour une étape qui désigne un rôle, une personne qui a ce rôle et qui peut approuver ce type de fiche. Sur
  les clients, les fournisseurs, vos propres sociétés et les comptes de trésorerie, avoir le rôle suffit ;
- le CEO, toujours.

Personne ne décide sa propre demande. Le CEO le peut, et Praxis l'enregistre comme une décision du CEO sur sa
propre demande.

### Examiner une demande {#ctl-approval-review}

1. Ouvrez [Control · Approvals](/control/approvals) et appuyez sur **Review** (« Examiner ») sur la ligne. La
   fenêtre montre le document tel qu'il s'imprime, ses informations à côté, et la décision en bas.
   Une demande sans document, par exemple une demande de congé, montre seulement ses informations.
   ![Une demande ouverte pour être décidée](shot:ctl-approval-review)
2. Lisez le document, puis ce qui se trouve à côté :

   | Élément | Ce qu'il montre |
   |---|---|
   | **Details** (« Détails ») | Les informations de la fiche : son client ou son fournisseur, son dossier, son montant, ses dates. Pour une facture qui diffère de son devis, la raison, sous **Difference from the Quotation** (« Écart avec le devis »). Pour une demande de congé, les jours demandés et le solde |
   | **This Request** (« Cette demande ») | Qui a demandé, depuis quand, le circuit d'approbation et l'étape |
   | **Refused Before** (« Déjà refusé ») | La demande a été refusée puis renvoyée : qui l'a refusée, quand et pourquoi |
   | **Changed Since It Was Refused** (« Modifié depuis le refus ») | Ce que son auteur a corrigé dans un chiffrage depuis ce refus |
   | **What Changed** (« Ce qui a changé ») | Ce qui est nouveau depuis la version approuvée avant : le total d'avant et celui de maintenant, et les lignes ajoutées, modifiées ou retirées. Avec un numéro de version, le titre devient par exemple Changed in Version 2 |
   | **Open Record** (« Ouvrir la fiche ») | Ouvre la page de la fiche |

3. Appuyez sur **Approve** (« Approuver »), ou sur **Validate** (« Valider ») à une étape de vérification.
   Pour refuser, appuyez sur **Reject** (« Rejeter »), écrivez le **Reason for Rejection** (« Motif du
   rejet »), et appuyez sur **Reject Request** (« Rejeter la demande ») : le demandeur lit votre motif.
4. La demande suivante s'ouvre toute seule. En bas, *2 of 5* dit où vous en êtes, et **Previous Approval**
   (« Approbation précédente ») et **Next Approval** (« Approbation suivante »), les deux flèches, passent de
   l'une à l'autre sans décider.

Quand une autre étape suit votre réponse, un message dit quelle étape est faite et qui décide la suivante.

Une demande qui se décide sur son propre écran, par exemple une avance sur salaire, a **Open to Answer**
(« Ouvrir pour répondre ») à la place de la décision : ce bouton ouvre cet écran.

Approuver la plupart des documents, c'est les signer. Quand votre entreprise signe ses documents dans Praxis,
la dernière personne à approuver un devis, un ordre de transit, un bon de livraison, une facture, un bon de
commande ou un autre document que nous signons confirme avec son mot de passe ou son empreinte. Son nom et sa
fonction y sont imprimés, avec sa signature. **You Have No Signature Image** (« Vous n'avez pas d'image de
signature ») vous prévient, avant votre réponse, que seul votre nom sera imprimé : **Add My Signature**
(« Ajouter ma signature ») ouvre [My Signature](/workspace/my-signature).

Chaque décision figure dans l'[Audit Log](#ctl-audit) : qui a décidé, à quelle étape, et le motif d'un rejet.

[Vidéo : décider d'une demande](video:ctl2-decisions-and-the-record@00:39)

[Vidéo : approuver sur un téléphone](video:ctl2-decisions-and-the-record@01:22)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nothing awaiting you | Aucune demande ne vous attend | Rien |
| No Matching Approvals | Rien ne correspond à votre recherche ou au total choisi | Appuyez sur **Clear Filters** (« Effacer les filtres ») |
| Step 1 of 2 approved. It now waits for: CEO. | Votre réponse est enregistrée, et une autre personne décide l'étape suivante | Rien |
| Step 1 of 2 approved. Step 2 is yours too. | Vous décidez aussi l'étape suivante | Examinez la demande à nouveau et répondez |
| Nothing else is waiting for you. (« Plus rien ne vous attend. ») | Vous avez répondu à la dernière | Rien |
| You asked for this, so somebody else answers it. (« Cette demande vient de vous : c'est quelqu'un d'autre qui y répond. ») | C'est votre propre demande : elle n'a pas de boutons de décision | Laissez-la à votre approbateur |
| Your role may read this request. Another role answers it. | L'étape revient à un autre rôle | Laissez-la à ce rôle |
| The Paper Is Not Shown (« Le document n'est pas affiché ») | Vous pouvez décider, mais votre accès n'inclut pas le document | Demandez l'accès à ce document, ou décidez d'après les informations |
| You raised this. Approve it as CEO? | Vous êtes le CEO et la demande vient de vous | **Approve as CEO** (« Approuver en tant que DG »), ou **Leave It** (« Laisser tel quel ») |
| Say why this is rejected. | **Reason for Rejection** (« Motif du rejet ») est vide | Écrivez le motif : le demandeur le lira |
| Approved and signed. (« Approuvé et signé. ») | Le document est approuvé et porte votre signature | Rien |
| Approved, but your signature could not be put on it. Open it to sign it. | Le document est approuvé, sans votre signature | Ouvrez sa fiche et signez-le là |

#### Related

- [Circuits d'approbation](#ctl-chains)
- [Lire une alerte ou une approbation](#ws-today-alerts)

## Circuits d'approbation {#ctl-chains screen=/control/approval-chains}

Un circuit d'approbation dit qui décide un type de demande, étape par étape. Chaque ligne est un événement
qui peut attendre une décision, par exemple une demande de congé, une paie ou un bon de commande.

![La liste Approval Chains](shot:ctl-chains)

| Élément | Ce qu'il montre |
|---|---|
| **All Events** (« Tous les événements ») | Tous les événements qui peuvent attendre une décision. Appuyez sur un total pour ne voir que ceux-là |
| **Chains On** (« Circuits activés ») | Les événements qui attendent une décision, avec un circuit activé |
| **Chains Off** (« Circuits désactivés ») | Les événements dont le circuit est désactivé. Affiché seulement quand il y en a un |
| **No Chain Yet** (« Pas encore de circuit ») | Les événements qui devraient attendre, sans circuit configuré pour l'instant |
| **Need No Approval** (« Sans approbation ») | Les événements pour lesquels votre entreprise ne veut pas de circuit |
| Le champ de recherche | Trouve un circuit par son nom, son événement ou la personne qui décide une de ses étapes |
| **Approval Chain** (« Circuit d'approbation ») | Le nom du circuit, et en dessous **Starts when:** l'événement |
| **Steps** (« Étapes ») | Qui décide, dans l'ordre |
| **Status** (« Statut ») | **On** (« Activé »), **Off** (« Désactivé ») ou **No Chain Yet** |
| **Waiting** (« En attente ») | Combien de demandes s'y trouvent en ce moment |
| **Needs No Approval** (« Ne plus exiger d'approbation ») | Désactive l'événement ([Désactiver ou réactiver l'approbation](#ctl-chain-none)) |
| **Set Up Chain** (« Configurer le circuit ») | Sur un événement sans circuit : en crée un sans étape, et l'ouvre |
| **No Approval Needed** (« Aucune approbation requise ») | Sous la liste : les événements laissés sans circuit, chacun avec **Needs Approval** (« Exiger une approbation »). Quand quelqu'un répond quand même, la ligne dit qui |

Un circuit s'applique dans LIVE comme dans TEST. Une modification enregistrée dans LIVE est copiée dans TEST.

Une nouvelle entreprise démarre avec ces circuits :

| Circuit | Étapes |
|---|---|
| *Leave request*, *Payment request, step 1: check* | Le responsable hiérarchique du demandeur, puis le CEO. Sans responsable enregistré, le CEO seul |
| *Client change approval*, *Supplier change approval*, *Corporate entity change approval*, *Treasury account change approval*, *Account opening approval*, *Payroll run*, *Costing*, *Quotation*, *Transit Order*, *Delivery Note*, *Payment request, step 2: approval*, *Final invoice*, *Supporting Bills*, *Credit Notes*, *Purchase order*, *Supplier invoice*, *Purchase request*, *Loan*, *Payment Receipts*, *Advance Receipts*, *Goods Received Notes*, *Warehouse Receipts*, *Stock Counts*, *Trip Sheets*, *Work Orders*, *Bank Letters*, *Payment Reminders* | Le CEO |

Un responsable hiérarchique qui a aussi le rôle de l'étape suivante répond une seule fois, et sa réponse
compte pour les deux étapes. Une personne qui dépend du CEO n'a donc besoin que d'une réponse du CEO, pas de
deux.

Les autres événements n'ont pas de circuit tant que votre entreprise n'en configure pas. Un type de demande de
décaissement sans circuit à lui suit les deux circuits des demandes de décaissement.

Un reçu, un bon de réception, un comptage, un trajet ou une réparation constate une chose déjà faite : elle
compte aussitôt, et seul son document attend l'approbation.

La dernière approbation d'une facture client, d'un avoir ou d'une facture fournisseur comptabilise aussi la
pièce, à la date choisie lors de l'envoi. Une facture fournisseur rejetée revient dans [Payables](/payments/payables)
(« Dettes fournisseurs ») avec le motif : corrigez-la, puis soumettez-la de nouveau. Un chiffrage rejeté
revient de la même façon dans [Costing](/costing/costing) (« Chiffrages »).

[Vidéo : lire un circuit](video:ctl2-decisions-and-the-record@01:39)

### Modifier un circuit {#ctl-chain-edit needs="MOD-67 edit"}

1. Ouvrez [Control · Approval Chains](/control/approval-chains) et appuyez sur le circuit. Sa fenêtre s'ouvre
   sur **Steps** (« Étapes »). ![La fenêtre d'un circuit](shot:ctl-chain-window)
2. Modifiez les étapes. Chaque étape indique :

   | Champ | Ce qu'il indique | Obligatoire |
   |---|---|---|
   | **Who Decides** (« Qui décide ») | **The requester's line manager** (« Responsable du demandeur »), d'après **Reports To** sur sa fiche d'employé, ou un rôle | Oui |
   | **Decision** (« Décision ») | **Approve**, ou **Validate** pour une étape de vérification avant l'approbation | Oui |
   | **More Conditions** (« Autres conditions ») | En ouvre quatre de plus | Non |
   | **Part of the Company** (« Partie de l'entreprise ») | Seules les personnes de cette agence ou de ce département, ou au-dessus, décident. **Company-wide** (« Toute l'entreprise ») quand il est vide | Non |
   | **Authority Required** (« Habilitation requise ») | Seules les personnes qui ont reçu cette habilitation dans Users décident : **Validating Authority** (« Habilitation de validation ») ou **Signing Authority** (« Habilitation de signature ») | Non |
   | **From Amount (XAF)** et **Up to Amount (XAF)** | L'étape ne s'applique qu'aux demandes dans cette fourchette, par exemple `5 000 000` et plus | Non |

3. Appuyez sur **Add Step** (« Ajouter une étape ») pour en ajouter une à la fin. Utilisez les flèches pour
   déplacer une étape, et la corbeille pour la supprimer.
4. Sous **What Changed** (« Ce qui a changé »), dites en quelques mots pourquoi, par exemple
   `Finance checks before the CEO`. Cela apparaît dans l'historique du circuit.
5. Appuyez sur **Save Changes** (« Enregistrer les modifications »).

Les demandes qui attendent déjà terminent avec les étapes de leur départ. La modification s'applique à la
suivante.

Une étape que personne d'autre que le CEO ne pourrait décider le dit dans un encadré en dessous, par exemple
*Finance / Treasury cannot decide this step: the role has no Approve on this register. Only the CEO could.*
![Une étape que seul le CEO pourrait décider](shot:ctl-chain-warning)

Vous pouvez quand même l'enregistrer : **Save a chain only the CEO can finish?** liste les étapes, et
**Save Anyway** (« Enregistrer quand même ») enregistre. L'Audit Log enregistre l'avertissement avec la
modification. Pour que l'étape fonctionne, donnez au rôle **Approve** sur ce type de fiche
([Modifier ce qu'un rôle peut faire](#ctl-role-access)), ou donnez à une personne l'habilitation que l'étape
demande ([Donner un accès à quelqu'un](#ctl-user-access)).

**Chain On** (« Circuit activé »), à côté du nom, met un circuit en pause : rien de nouveau n'y attend tant
qu'il n'est pas réactivé. Quand vous enregistrez avec ce réglage désactivé, Praxis dit d'abord qui décide à la
place, ou que personne ne décide, et vous demande de confirmer.

[Vidéo : ajouter une étape à un circuit](video:ctl2-decisions-and-the-record@02:23)

### Désactiver ou réactiver l'approbation {#ctl-chain-none needs="MOD-67 edit"}

1. Sur la ligne de l'événement, appuyez sur **Needs No Approval** (« Ne plus exiger d'approbation »).
2. Lisez ce que cela signifie. Appuyez sur **Needs No Approval**, ou sur **Use No Chain** (« Ne pas utiliser de
   circuit ») quand quelqu'un est quand même consulté. **Keep Approval** (« Garder l'approbation ») ou
   **Keep It** (« Conserver ») ne change rien.

> **Important:** Quand la fenêtre le dit, cet événement passe à partir de là sans que personne ne le
> contrôle. Les demandes qui attendent déjà gardent leurs approbations. L'Audit Log enregistre qui l'a
> désactivé.

Certaines demandes sont toujours soumises à quelqu'un. Sans circuit, une demande de décaissement, un chiffrage,
un bon de commande, une demande d'achat, une facture fournisseur, un emprunt, une paie, une demande de congé ou
un virement interne va à toute personne qui peut approuver ce type de fiche, et toute personne qui peut
approuver un avoir le comptabilise.

Pour le contrôler à nouveau, appuyez sur **Needs Approval** (« Exiger une approbation ») sur sa ligne sous
**No Approval Needed** (« Aucune approbation requise »). Son circuit s'ouvre, désactivé, pour que vous le
relisiez avant de l'activer. Un événement sans circuit a **Set Up Chain** (« Configurer le circuit »), qui en
crée un sans étape.

[Vidéo : désactiver l'approbation, ou la garder](video:ctl2-decisions-and-the-record@03:33)

### Lire l'historique d'un circuit {#ctl-chain-history}

1. Ouvrez le circuit.
2. Appuyez sur **History** (« Historique »). Chaque version indique qui l'a enregistrée, quand, ce qui a
   changé et les étapes qu'elle avait. **Current** (« Actuelle ») est celle qui s'applique.

[Vidéo : l'historique d'un circuit](video:ctl2-decisions-and-the-record@03:23)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Approval chain saved. | La modification s'applique à la prochaine demande | Rien |
| <chain> now needs no approval. | L'événement passe sans contrôle | Rien, ou **Needs Approval** pour revenir en arrière |
| <chain> now uses no chain. | La demande va à toute personne qui peut approuver ce type de fiche | Rien, ou **Needs Approval** pour revenir en arrière |
| No Matching Approval Chains | Rien ne correspond à votre recherche ou au total choisi | Appuyez sur **Clear Filters** (« Effacer les filtres ») |
| It needs approval again. Set up its chain. | L'événement n'avait pas de circuit | Appuyez sur **Set Up Chain** |
| Close without saving? | Vous fermez un circuit que vous avez modifié | **Keep Editing** (« Continuer à modifier »), ou **Close Without Saving** (« Fermer sans enregistrer ») |

#### Related

- [Approbations](#ctl-approvals)
- [Rôles](#ctl-roles)

## Alertes de conformité {#ctl-flags screen=/control/compliance-flags}

Compliance Flags montre ce que les contrôles de conformité ont trouvé : un client sans attestation fiscale,
un fournisseur dont la licence a expiré, un employé sans permis de travail enregistré. Une carte par client,
fournisseur ou personne, la plus grave en premier.

![Compliance Flags](shot:ctl-flags)

| Élément | Ce qu'il montre |
|---|---|
| **Flags**, **Waived** (« Dispenses »), **Rules** (« Règles ») | Ce qui est ouvert maintenant ; ce que votre entreprise a jugé sans objet, avec le motif ; et chaque règle que les contrôles appliquent, avec sa gravité |
| **Run Checks** (« Lancer les contrôles ») | Relance tous les contrôles maintenant. Ils tournent aussi tout seuls chaque nuit |
| Les filtres | **All** (« Tous »), **Documents**, **Parties** (« Tiers »), **Staff** (« Personnel »), **Finance**, **Signatures**, une recherche par nom, et la gravité |
| Une carte | La fiche, ses problèmes en toutes lettres, et une action pour chacun |

Les gravités, de la pire à la plus légère : **Hard Block** (« Bloqué »), **Escalated** (« Urgent »),
**Red** (« Critique »), **Soft Block** (« Blocage conseillé »), **Warning** (« Avertissement »), **Info**.

[Vidéo : ce que les contrôles ont trouvé](video:ctl2-decisions-and-the-record@03:58)

### Traiter une alerte {#ctl-flag-act needs="MOD-65 edit"}

1. Ouvrez [Control · Compliance Flags](/control/compliance-flags).
2. Sur la carte, appuyez sur ce qui convient :
   - **Upload** (« Importer »), quand vous avez le document manquant : choisissez-le, dites de quel document il
     s'agit, et il est classé sur la fiche ;
   - **Request Documents** (« Demander les documents »), en haut de la carte, pour demander à un client ou à un
     fournisseur tout ce qui manque. **Request by Email** (« Demander par e-mail »), dans le menu d'un
     problème, ne demande que ce document ;
   - **Open** (« Ouvrir »), pour tout le reste, par exemple une date à corriger.
3. Pour demander par e-mail, vérifiez à qui il part, cochez les **Documents** dont vous avez besoin, remplissez
   **Due by (Optional)** (« À fournir avant le (facultatif) ») s'il y a une date, lisez le message, et appuyez sur **Send Request**
   (« Envoyer la demande »). Avec plusieurs documents, le bouton dit combien, par exemple *Request 3 Documents*
   (« Demander 3 documents »). Le contact répond à l'e-mail, et ce qu'il envoie revient sur la carte, avec
   **Approve** (« Approuver ») ou **Send Back** (« Renvoyer ») pour chaque fichier. Sans réponse, **Chase
   Again** (« Relancer ») prépare un rappel à relire avant l'envoi, une fois par jour au plus.
4. L'alerte se ferme au contrôle suivant une fois le problème réglé. Appuyez sur **Run Checks** pour contrôler
   maintenant.

[Vidéo : l'action de chaque problème](video:ctl2-decisions-and-the-record@04:18)

### Dispenser une alerte {#ctl-flag-waive needs="MOD-65 edit"}

Quand une règle ne s'applique pas, par exemple une attestation fiscale dont un client est exempté :

1. Sur la carte, ouvrez le menu du problème et appuyez sur **Waive** (« Accorder une dispense »).
2. Dites pourquoi, en quelques mots, et appuyez sur **Waive Flag**.

L'alerte passe dans **Waived**, avec votre motif et votre nom, et l'Audit Log l'enregistre. Dans **Waived**,
**Revoke** (« Révoquer »), puis **Revoke Waiver** (« Révoquer la dispense »), la fait revenir au contrôle
suivant si le problème est toujours là.

[Vidéo : dispenser une alerte](video:ctl2-decisions-and-the-record@04:27)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nothing open | Tous les contrôles exécutés sont revenus sans problème | Rien |
| Nothing matches these filters (« Rien ne correspond à ces filtres ») | Il y a des alertes, mais aucune ne correspond à vos filtres | Appuyez sur **All** (« Tous »), ou effacez la recherche |
| Checks finished: 42 clients and suppliers, 18 employees. | Les contrôles ont été relancés, sur ce nombre de fiches | Lisez les cartes |
| Checks finished, but 2 clients or suppliers could not be checked. Try again, or report it. | Certaines fiches n'ont pas été contrôlées | Appuyez de nouveau sur **Run Checks**, puis signalez-le |
| Request recorded. TEST mode holds the email: nothing is delivered. | Vous êtes dans TEST | Passez dans LIVE pour l'envoyer |
| No mailbox to send from. (« Aucune boîte aux lettres pour l'envoi. ») | Votre entreprise n'a pas de boîte aux lettres connectée | Appuyez sur **Connect a Mailbox** (« Connecter une boîte aux lettres »). Un client dont des personnes ont accès au portail client peut y être sollicité à la place |

## Utilisateurs {#ctl-users screen=/control/users}

Users liste toutes les personnes qui se connectent à Praxis dans votre entreprise.

![La liste Users](shot:ctl-users)

| Élément | Ce qu'il montre |
|---|---|
| **Users** (« Utilisateurs »), **Active** (« Actifs »), **Suspended** (« Suspendus »), **Locked** (« Verrouillés »), **2FA Enrolled** (« Avec double authentification »), **Archived** (« Archivés ») | Combien de personnes de chaque sorte. Appuyez sur l'un d'eux pour ne voir que celles-là. **Archived** montre les personnes retirées après avoir travaillé ici |
| Le champ de recherche | Trouve une personne par son nom ou son e-mail |
| **Work Email Changed** (« E-mail professionnel modifié ») | Sa fiche d'employé a un nouvel e-mail professionnel, et la connexion se fait encore avec l'ancien ([Confirmer un nouvel e-mail](#ctl-user-email)). C'est aussi un total, quand quelqu'un attend |
| **Status** (« Statut ») | **Active** se connecte. **Suspended** et **Locked** ne le peuvent pas |
| **2FA** | **On** quand la personne utilise une application d'authentification |
| **Last Sign-in** | Sa dernière connexion |

Appuyez sur une personne pour ouvrir sa page : rôles, accès supplémentaires, habilitations, agences et sessions
([Donner un accès à quelqu'un](#ctl-user-access)). En haut de sa page :

| Bouton | Ce qu'il fait |
|---|---|
| Le crayon | **Edit User** (« Modifier l'utilisateur ») : son nom, son e-mail, son nom d'utilisateur, son statut et sa fiche d'employé |
| Le ⋮ | **Send Invitation** (« Envoyer l'invitation »), **Set Password** (« Définir le mot de passe »), **Reset Authenticator** (« Réinitialiser l'application d'authentification ») quand la personne en utilise une, et **Remove User** (« Retirer l'utilisateur ») |

Les connexions sont toujours dans LIVE. TEST et LIVE partagent les mêmes personnes.

[Vidéo : la liste des utilisateurs](video:ctl1-people-and-access@00:29)

### Ajouter un utilisateur {#ctl-user-new needs="MOD-67 create"}

1. Ouvrez [Control · Users](/control/users) et appuyez sur **New User** (« Nouvel utilisateur »).
   ![La fenêtre New User](shot:ctl-user-new)
2. Remplissez la fenêtre :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Employee** (« Employé ») | Sa fiche du personnel, s'il en a une. Elle donne son nom, et remplit son e-mail professionnel | Non |
   | **Full Name** (« Nom complet ») | Tel que ses collègues le connaissent, par exemple *Amina Ndoumbe*. Avec une fiche d'employé, il vient de là | Oui |
   | **Email** (« E-mail ») | Son adresse e-mail professionnelle. Il se connecte avec | Oui |
   | **Username** (« Nom d'utilisateur ») | Un nom court qu'il peut utiliser à la place pour se connecter | Non |
   | **Status** | **Active** | Oui |
   | **Roles** (« Rôles ») | Ce qu'il fait ici ([Rôles](#ctl-roles)). Vous pouvez donner tous les rôles sauf CEO | Non |

3. Laissez **Email them an invitation to set their own password** coché. La personne reçoit un lien, valable
   72 heures, et choisit elle-même son mot de passe : personne d'autre ne le connaît jamais.
4. Appuyez sur **Create User** (« Créer l'utilisateur »). Sa page s'ouvre, pour lui donner plus d'accès si
   besoin.

Un rôle ajoute un accès. Une personne sans rôle se connecte à My Workspace et à rien d'autre.

[Vidéo : ajouter une collègue](video:ctl1-people-and-access@01:27)

### Changer le nom ou l'e-mail d'une personne {#ctl-user-email needs="MOD-67 edit"}

Pour quelqu'un qui a une fiche d'employé, les deux partent de là : changez-les dans
[People & HR](#people-edit) (« Personnel & RH »). Pour un compte sans fiche d'employé, ouvrez la
personne, appuyez sur le crayon et saisissez-les ici.

- Son nom change dans Users et dans la messagerie dès que la fiche d'employé est enregistrée.
- Son e-mail ne change pas tout seul. C'est l'adresse de connexion, un administrateur la confirme donc :

1. Ouvrez [Control · Users](/control/users). Sa ligne indique **Work Email Changed** (« E-mail
   professionnel modifié »). Appuyez dessus : sa page s'ouvre.
2. Appuyez sur **Confirm New Email** (« Confirmer le nouvel e-mail ») et lisez les deux adresses.
3. Appuyez sur **Use the New Email** (« Utiliser le nouvel e-mail ») : la connexion se fait désormais avec
   lui. Le mot de passe ne change pas, et Praxis écrit aux deux adresses. Ou appuyez sur **Keep the Current
   Email** (« Garder l'e-mail actuel »), et rien ne change pour la personne.

### Donner un accès à quelqu'un {#ctl-user-access}

1. Ouvrez [Control · Users](/control/users) et appuyez sur la personne. Sa page s'ouvre. ![L'accès d'une personne](shot:ctl-user-access)
2. {needs="MOD-67 edit"} Sous **Roles** (« Rôles »), appuyez sur un rôle pour le donner ou le retirer, puis
   appuyez sur **Save Roles**. Vous pouvez donner tous les rôles sauf CEO.
3. {needs="MOD-67 approve"} Sous **Extra Access** (« Accès supplémentaires »), donnez à cette personne seule plus que
   ce que donnent ses rôles : une famille ou un module au niveau **View** (« Consultation »), **Work** (« Saisie »),
   **Approve** ou **Full** (« Accès complet »). **Copy access from…** (« Copier l'accès de… »), puis **Copy**
   (« Copier »), lui donne exactement les rôles et les accès supplémentaires d'une autre personne.
4. {needs="MOD-67 approve"} Sous **Signing Authorities** (« Habilitations de signature »), appuyez sur une
   habilitation pour la donner : **Validating Authority** et **Signing Authority** sont celles que l'étape d'un
   circuit d'approbation peut demander.
5. {needs="MOD-67 edit"} Sous **Branch Access** (« Agences et départements »), appuyez sur les agences et les
   départements dont la personne peut voir les fiches. Si aucun n'est sélectionné, elle voit toutes les fiches.
6. Sous **Sessions**, voyez où la personne est connectée, et appuyez sur **Sign Out** (« Déconnecter ») pour
   mettre fin à une session.

Trois choses ne sont jamais permises, qui que vous soyez : modifier votre propre accès (la page indique
**This Is You**), donner plus que ce que vous avez vous-même sur un module, et modifier l'accès d'un rôle que
vous avez. Demandez à un autre administrateur.

La page du CEO indique **Always Full Access** (« Accès complet permanent ») : le CEO a d'office tous les accès.

[Vidéo : donner des accès à une personne](video:ctl1-people-and-access@03:19)

[Vidéo : les accès sur un téléphone](video:ctl1-people-and-access@04:45)

### Suspendre ou verrouiller une personne {#ctl-user-suspend needs="MOD-67 edit"}

1. Ouvrez la personne et appuyez sur le crayon.
2. Mettez **Status** (« Statut ») sur **Suspended** (« Suspendu »), ou **Locked** (« Verrouillé »), et
   appuyez sur **Save Changes** (« Enregistrer les modifications »).

La personne est déconnectée partout à la fois, et ne peut plus se connecter tant que son statut n'est pas de
nouveau **Active** (« Actif »). Tout ce qu'elle a fait garde son nom. Locked est ce que Praxis fait tout seul
après trop de mots de passe incorrects ; vous pouvez aussi le choisir vous-même.

[Vidéo : suspendre une personne](video:ctl1-people-and-access@02:19)

### Envoyer une invitation ou définir un mot de passe {#ctl-user-invite needs="MOD-67 edit"}

Ouvrez la personne, et appuyez sur le ⋮ en haut de sa page.

- **Send Invitation** (« Envoyer l'invitation ») envoie un nouveau lien par e-mail. Tout lien envoyé avant cesse de fonctionner dès que le nouveau est parti. Utilisez-le pour une
  nouvelle personne dont le lien a expiré, ou pour quelqu'un qui a oublié son mot de passe.
- **Set Password** (« Définir le mot de passe ») en fixe un pour la personne. Elle doit le changer.
  Cela ne déconnecte personne : pour le faire, mettez fin à ses **Sessions**. Préférez l'invitation : ainsi personne d'autre qu'elle ne le connaît.
- **Reset Authenticator** (« Réinitialiser l'application d'authentification »), quand elle a perdu le téléphone qui
  porte son application d'authentification : elle se connecte avec son seul mot de passe jusqu'à ce qu'elle
  en configure une nouvelle.

[Vidéo : renvoyer l'invitation](video:ctl1-people-and-access@02:12)

### Retirer un utilisateur {#ctl-user-remove needs="MOD-67 delete"}

1. Ouvrez la personne, et appuyez sur le ⋮ en haut de sa page, puis sur **Remove User** (« Retirer l'utilisateur »).
2. Lisez ce qui va se passer et appuyez sur **Remove User**.

> **Important:** Une personne qui ne s'est jamais connectée est supprimée. Toute personne qui s'est connectée
> est déconnectée et archivée : elle disparaît des listes et des sélecteurs, et son nom reste sur tout ce
> qu'elle a fait.

Pour faire revenir une personne archivée, appuyez sur **Archived** (« Archivés »), ouvrez la personne et
appuyez sur **Restore** (« Restaurer »). Elle revient avec les rôles qu'elle avait.

Vous ne pouvez pas vous retirer vous-même, ni retirer le dernier CEO.

[Vidéo : retirer un utilisateur](video:ctl1-people-and-access@02:45)

### Le compte d'un CEO {#ctl-user-ceo}

Seul un CEO modifie l'e-mail, le nom d'utilisateur, la fiche d'employé, le statut, les rôles ou le mot de
passe d'un CEO, réinitialise son authentificateur ou lui envoie une invitation. Les autres peuvent ouvrir
la page du CEO, qui n'a pour eux ni crayon ni ⋮.

Quand l'e-mail de connexion d'une personne change, Praxis écrit à l'ancienne adresse et à la nouvelle, pour
qu'elle le sache.

[Vidéo : le compte du directeur général](video:ctl1-people-and-access@07:19)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Only a CEO changes a CEO's email, username, employee link, status or roles. | Vous n'êtes pas CEO | Demandez au CEO |
| This person's name comes from their employee record. Change it there, in People & HR, and it changes here. | Son nom se change aux RH | Changez-le sur sa fiche d'employé |
| The work email was changed again, to <email>. Check it and confirm it again. | Les RH l'ont changé pendant votre lecture | Lisez le nouveau, puis confirmez-le |
| Another login already uses <email>. Change that one first. | Deux personnes ne se connectent pas avec la même adresse | Changez ou retirez l'autre compte |
| Only a CEO can give the CEO role. | Vous avez donné le rôle CEO | Laissez-le au CEO |
| You cannot give more than you hold yourself on <module>. | Le rôle ou l'accès donne plus que ce que vous avez | Demandez au CEO |
| You cannot change your own access. Ask another administrator. | C'est votre propre ligne | Demandez à un autre administrateur |
| Nobody can change their own roles. Ask another administrator. | C'est votre propre ligne | Demandez à un autre administrateur |
| You cannot remove yourself. Ask another administrator. | C'est votre propre ligne | Demandez à un autre administrateur |
| Cannot remove the last active CEO | Votre entreprise n'aurait plus de CEO | Faites d'abord de quelqu'un d'autre un CEO |
| The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their page. | La personne est ajoutée, sans son e-mail | Appuyez sur le ⋮ de sa page, puis sur **Send Invitation** |
| The invitation email could not be sent. Any link sent before still works. Check the company's email settings and try again. | L'e-mail n'est pas parti | Vérifiez Settings & Admin, puis renvoyez |
| This account is suspended or locked. Make it Active before sending an invitation. | La personne ne peut pas se connecter | Mettez d'abord **Status** sur **Active** |
| You cannot give yourself a signing authority. Another administrator must. | C'est votre propre page | Demandez à un autre administrateur |

## Rôles {#ctl-roles screen=/control/roles}

Un rôle est un métier, et ce qu'il peut faire dans Praxis. Une personne reçoit ce que ses rôles donnent, plus
tout accès supplémentaire donné à elle seule.

![La liste Roles](shot:ctl-roles)

| Élément | Ce qu'il montre |
|---|---|
| **Roles** (« Rôles »), **Starter** (« Fournis par défaut »), **Yours** (« Les vôtres ») | Combien de chaque sorte. Appuyez sur l'un d'eux pour ne voir que ceux-là |
| **Role** (« Rôle ») | Son nom |
| **Description** | À quoi il sert |
| **Origin** (« Origine ») | **Starter** (« Fourni par défaut »), un rôle avec lequel démarre une nouvelle entreprise, ou **Yours** (« Le vôtre »), un rôle créé par votre entreprise |

Appuyez sur un rôle pour ouvrir sa page : ce qu'il peut faire, les champs qu'il ne voit pas et son bandeau de la
Control Tower. En haut de sa page, le crayon change son nom et sa description. Un rôle créé par votre
entreprise a aussi **Delete** (« Supprimer »), dans le ⋮.

[Vidéo : la liste des rôles](video:ctl1-people-and-access@04:59)

### Créer un rôle {#ctl-role-new needs="MOD-67 create"}

1. Ouvrez [Control · Roles](/control/roles) et appuyez sur **New Role** (« Nouveau rôle »).
2. Donnez-lui un **Name** (« Nom ») et une **Description**.
3. {needs="MOD-67 approve"} Sous **Start From** (« Partir de »), choisissez un rôle dont il copie ce qu'il peut faire, ou
   **An empty role** (« Un rôle vide »).
4. Cochez **Line Manager** si les personnes qui ont ce rôle sont proposées comme valideurs d'un coût de
   revient. L'étape responsable hiérarchique d'un circuit d'approbation ne l'utilise pas : elle demande le
   propre responsable du demandeur.
5. Appuyez sur **Create Role** (« Créer le rôle »). Sa page s'ouvre, pour régler ce qu'il peut faire.

[Vidéo : créer un rôle](video:ctl1-people-and-access@05:11)

### Modifier ce qu'un rôle peut faire {#ctl-role-access needs="MOD-67 approve"}

1. Appuyez sur le rôle. ![La page d'un rôle](shot:ctl-role-page)
2. Sous **Access** (« Accès »), réglez chaque famille d'écrans, ou avec **Modules** chaque écran, sur un
   niveau :

   | Niveau | Ce qu'il permet |
   |---|---|
   | **No Access** (« Aucun accès ») | Ne peut pas l'ouvrir |
   | **View** (« Consultation ») | Ouvrir, lire et exporter |
   | **Work** (« Saisie ») | Consultation, plus l'ajout et la modification |
   | **Pay** (« Décaissement ») | Saisie, plus le décaissement. N'approuve pas. Seulement avec **Modules**, sur les demandes de décaissement et les virements internes |
   | **Approve** (« Approbation ») | Saisie, plus l'approbation et le visa financier |
   | **Full** (« Accès complet ») | Tout, y compris supprimer, décaisser et les tests réels |

   **Custom** (« Personnalisé ») signifie que les actions ont été réglées une par une.
3. Cela s'applique aussitôt à toutes les personnes qui ont le rôle.

**Copy access from…** (« Copier l'accès de… »), puis **Copy** (« Copier »), rend l'accès du rôle identique à
celui d'un autre.
**Control Tower Band** (« Bandeau de la tour de contrôle ») choisit les chiffres que voient en haut de leur
Control Tower les personnes qui ont ce rôle.

**Hidden Fields** (« Champs masqués ») cache un champ au rôle. Un nouveau rôle commence avec **Salary**
(« Salaire ») masqué : les personnes qui l'ont ne lisent aucun salaire, et aucun bulletin de paie sauf le
leur. Pour un rôle qui travaille sur la paie, appuyez sur **Show Again** (« Ne plus masquer ») sur cette
ligne et confirmez : elles voient aussitôt les salaires. **Hide a Field** (« Masquer un champ ») cache un autre champ. Quand une
personne a plusieurs rôles, le plus strict s'applique.

Une personne qui ne peut pas modifier ce que font les rôles voit **Read Only** (« Lecture seule ») au-dessus
des niveaux : elle peut toujours donner le rôle à des personnes dans Users. Le rôle CEO indique
**Always Full Access** (« Accès complet permanent ») et ne peut pas être limité.

[Vidéo : copier les accès d'un rôle](video:ctl1-people-and-access@05:45)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Access copied. | Le rôle a maintenant l'accès de l'autre | Rien |
| You cannot change your own access. Ask another administrator. | Vous avez ce rôle | Demandez à un autre administrateur |
| The CEO role always has full access and cannot be changed. | C'est le rôle CEO | Rien |

## Accès au portail {#ctl-portal screen=/control/portal-access}

Portal Access liste les personnes extérieures à votre entreprise qui peuvent se connecter : les contacts de
vos clients, à leur portail client, et les auditeurs, à votre Audit Log.

![Portal Access](shot:ctl-portal)

| Élément | Ce qu'il montre |
|---|---|
| **All Logins** (« Tous les accès »), **Clients**, **Auditors** (« Auditeurs ») | Combien de chaque sorte. Appuyez sur l'un d'eux pour ne voir que ceux-là |
| Le champ de recherche | Trouve une personne par son nom, son e-mail ou son client |
| **Person** (« Personne ») | Son nom et son e-mail |
| **Portal** (« Portail ») | Le client dont la personne ouvre le portail, ou **Auditor** (« Auditeur ») |
| **Sign-In** (« Connexion ») | Sa dernière connexion, **Invitation Sent** (« Invitation envoyée »), **No Sign-In Yet** (« Pas encore d'accès »), ou **Access Ended** (« Accès terminé ») une fois son dernier jour passé |
| **Access Ends** (« Fin de l'accès ») | Le dernier jour où la personne peut se connecter |
| Le ⋮ | **Resend Invitation** (« Renvoyer l'invitation »), qui demande d'abord son nom s'il manque, **Remove Access** (« Retirer l'accès »), et pour un auditeur **Read Conversations** (« Lire les conversations ») |

Appuyez sur une personne pour changer son nom, son e-mail et son dernier jour d'accès ; pour un accès client,
aussi ce qu'elle voit.

Quand le portail client de votre entreprise n'est pas activé, l'écran indique **The client portal is off.**
(« Le portail client est désactivé. ») : personne ne peut ajouter un accès client tant que Praxis ne l'a pas
activé. Les auditeurs ne sont pas concernés.

[Vidéo : les personnes extérieures](video:ctl1-people-and-access@06:29)

### Ajouter un auditeur {#ctl-portal-auditor needs="MOD-67 edit"}

1. Ouvrez [Control · Portal Access](/control/portal-access) et appuyez sur **Add Auditor** (« Ajouter un
   auditeur »).
2. Saisissez son **Name** (« Nom ») et son **Email** (« E-mail »), et le **Last Day of Access** (« Dernier jour
   d'accès »), par exemple `31/03/2027`. L'accès d'un auditeur prend toujours fin : 90 jours à partir
   d'aujourd'hui sont proposés.
3. Relisez l'e-mail qui partira, et appuyez sur **Send Invitation** (« Envoyer l'invitation »).

Jusqu'à ce jour, il lit tout votre Audit Log et peut poser une question à n'importe quel membre du personnel
dans Smart Comms (« Communications »). **Read Conversations** (« Lire les conversations ») montre ce qu'il a demandé.

[Vidéo : ajouter un auditeur](video:ctl1-people-and-access@06:44)

### Ajouter un accès client {#ctl-portal-client needs="MOD-67 edit or MOD-29 create"}

1. Appuyez sur **Add Client Login** (« Ajouter un accès client »).
2. Choisissez le client. Saisissez ensuite l'**Email** (« E-mail ») et le **Name** (« Nom ») du contact.
3. Sous **What They See** (« Ce que voit la personne »), choisissez **Everything** (« Tout »), **Shipments &
   documents** (« Expéditions et documents ») ou **Billing** (« Facturation »). Fixez un **Last Day of Access**
   (« Dernier jour d'accès ») si son accès doit prendre fin.
4. Cochez **Portal admin** (« Administrateur du portail ») si la personne peut gérer l'accès de ses propres
   collègues.
5. Laissez **Email them the invitation now** (« Leur envoyer l'invitation maintenant ») coché et appuyez sur
   **Send invitation** (« Envoyer l'invitation »). Décoché, le bouton devient **Give access** (« Donner
   l'accès »), et vous envoyez l'invitation plus tard.

Le contact voit ce client seul, et rien d'aucun autre client. Le
responsable du compte peut aussi le faire depuis la page du client.

### Corriger un nom ou un e-mail {#ctl-portal-edit needs="MOD-67 edit"}

1. Appuyez sur la personne.
2. Corrigez le **Name** (« Nom ») ou l'**Email** (« E-mail »).
3. Appuyez sur **Save** (« Enregistrer »). Avec un nouvel e-mail, le bouton devient **Save and Send
   Invitation** (« Enregistrer et envoyer l'invitation ») : l'invitation part à la nouvelle adresse, et
   l'ancienne ne peut plus ouvrir le portail.

Pour arrêter l'accès d'une personne, appuyez sur le ⋮ de sa ligne, puis sur **Remove Access** (« Retirer
l'accès »). Elle peut être invitée à nouveau plus tard.

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| An auditor's access needs an end date. | **Last Day of Access** est vide | Choisissez un jour |
| The end date has already passed. Choose a later one. | Le jour est passé | Choisissez un jour plus tard |
| This person already has access to this client's portal | La personne a déjà un accès à ce portail | Appuyez sur le ⋮ de sa ligne, puis sur **Resend Invitation** |
| This person is already an auditor. Edit their own row. | Le nouvel e-mail est celui d'un autre auditeur | Trouvez cette personne dans la liste et appuyez dessus |
| Access is given, but the invitation email could not be sent. Use Resend Invitation in the menu of their row. | L'e-mail n'est pas parti | Appuyez sur le ⋮ de sa ligne, puis sur **Resend Invitation** |

## Journal d'audit {#ctl-audit screen=/control/audit}

L'Audit Log est la trace de ce qui a été fait dans Praxis, par qui et quand : un document verrouillé,
comptabilisé ou contrepassé, un rôle ou l'accès d'une personne modifié, une approbation décidée, un circuit
modifié, une alerte dispensée, une action de l'IA Praxis. Personne ne peut le modifier ni en supprimer quoi que ce
soit, pas même le CEO.

![L'Audit Log](shot:ctl-audit)

| Élément | Ce qu'il montre |
|---|---|
| **Log** (« Journal ») | Tout ce qui a été fait, le plus récent en premier. Appuyez sur une ligne pour voir ce qu'elle a changé, avant et après |
| **Security Events** | Les connexions, les refus et les modifications d'accès, avec **High Priority** pour ce qui mérite un coup d'œil |
| **Access Reviews** | Les revues de qui a quels rôles ([Mener une revue des accès](#ctl-audit-review)) |
| **Restore Queue** | Les fiches supprimées dans votre entreprise, conservées au cas où il faudrait les récupérer |

Dans TEST, **Log** montre ce qui a été fait dans TEST. Les personnes, les rôles et les accès se modifient
toujours dans LIVE, ils sont donc dans le journal de LIVE ; l'écran indique **This is the TEST log.**
(« Ceci est le journal de TEST. »).

[Vidéo : ce que garde le journal d'audit](video:ctl2-decisions-and-the-record@04:57)

### Retrouver ce qui s'est passé {#ctl-audit-find}

1. Ouvrez [Control · Audit Log](/control/audit).
2. Choisissez une période : **Today** (« Aujourd'hui »), **Last 7 Days** (« 7 derniers jours »),
   **Last 30 Days** (« 30 derniers jours »), **Last 90 Days** (« 90 derniers jours ») ou **Everything**
   (« Tout »).
3. Tapez dans la recherche une personne, une action, une fiche ou un module, par exemple `Brice`.
4. Appuyez sur une ligne pour voir qui l'a fait, quand, et ce que cela a changé.

[Vidéo : retrouver ce qui s'est passé](video:ctl2-decisions-and-the-record@05:12)

### Mener une revue des accès {#ctl-audit-review needs="MOD-69 create"}

Une ou deux fois par an, regardez qui a quels rôles, et gardez la trace de cette vérification.

1. Dans **Access Reviews**, appuyez sur **New Review** (« Nouvelle revue »), donnez-lui un **Name** (« Nom »),
   par exemple `Year-End Access Review 2026`, et appuyez sur **Start Review** (« Lancer la revue »). Elle
   relève chaque personne active et ses rôles tels qu'ils sont maintenant.
2. Appuyez sur la revue. ![Une revue des accès](shot:ctl-audit-review)
3. Pour chaque personne, appuyez sur **Keep** (« Garder »), **Mark to Remove** (« À retirer ») ou
   **Flag**. Une **Note** accompagne la décision suivante.
4. Quand tout le monde est décidé, appuyez sur **Complete Review** (« Terminer la revue »).

> **Important:** Une revue est une trace. Marquer une personne à retirer ne change pas son accès : retirez le
> rôle dans [Users](#ctl-user-access).

[Vidéo : une revue des accès](video:ctl2-decisions-and-the-record@05:40)

### Restaurer une fiche supprimée {#ctl-audit-restore needs="MOD-69 edit"}

1. Dans **Restore Queue**, trouvez la fiche et appuyez sur **Request Restore** (« Demander la
   restauration »).
2. Une autre personne l'approuve : la personne qui a supprimé une fiche ne peut pas être celle qui la
   restaure.

[Vidéo : les éléments supprimés](video:ctl2-decisions-and-the-record@06:24)

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nothing in this period matches | Rien de ce qui a été fait sur cette période ne correspond à la recherche | Élargissez la période ou effacez la recherche |
| This is the TEST log. | Vous êtes dans TEST | Passez dans LIVE pour les personnes, les rôles et les accès |

## Budget IA {#ctl-ai screen=/control/ai}

AI Control montre ce que l'IA Praxis a coûté à votre entreprise ce mois-ci, face au budget auquel elle s'arrête.

![AI Control](shot:ctl-ai)

| Élément | Ce qu'il montre |
|---|---|
| **Spent This Month** | Ce que l'IA Praxis a coûté jusqu'ici ce mois-ci, TEST et LIVE ensemble |
| **Monthly Budget** | Où il s'arrête, avec **Warning at 80%**. **No limit** (« Sans limite ») quand aucun budget n'est fixé |
| **Questions**, **Average per Question** | Combien il a servi, et ce que coûte une question |
| **Spend per Person** | Qui l'a utilisé, et ce qu'ont coûté ses questions |
| **Latest Questions** | Les dernières questions, qui les a posées, et ce que chacune a coûté |

À 80 % du budget, l'écran et vos administrateurs sont prévenus. À 100 %, l'IA Praxis s'arrête pour tout le
monde jusqu'au 1er du mois suivant ou jusqu'à ce que le budget soit relevé.

Qui peut utiliser l'IA Praxis est une ligne de chaque rôle ([Modifier ce qu'un rôle peut faire](#ctl-role-access)),
pas un réglage d'ici.

[Vidéo : ce qu'a coûté l'IA Praxis](video:ctl2-decisions-and-the-record@06:32)

### Fixer le budget mensuel {#ctl-ai-budget needs="MOD-70 approve"}

1. Ouvrez [Control · AI Control](/control/ai) et appuyez sur **Settings** (« Paramètres »).
2. Sous **Monthly AI Budget**, saisissez le montant dans **Monthly Budget (CFA)**, par exemple `250 000`, ou
   laissez-le vide pour ne fixer aucune limite.
3. Appuyez sur **Save Budget**.

Un budget inférieur à ce qui est déjà dépensé arrête l'IA Praxis aussitôt : **Stop Praxis AI for this month?**
le demande d'abord, et **Set Budget and Stop** (« Fixer le budget et arrêter ») confirme.

[Vidéo : fixer le budget mensuel](video:ctl2-decisions-and-the-record@06:48)

### Choisir ce que l'IA Praxis fait d'elle-même {#ctl-ai-features needs="MOD-70 approve"}

1. Ouvrez [Control · AI Control](/control/ai) et appuyez sur **Settings** (« Paramètres »).
2. Sous **AI Features** (« Fonctions IA »), activez ou désactivez chaque ligne. Le choix vaut aussitôt pour toute
   l'entreprise.

| Ligne | Activée | Désactivée |
|---|---|---|
| **Suggest the accounts for a new Financial Dictionary entry** (« Suggérer les comptes d'une nouvelle entrée du catalogue des frais ») | Une nouvelle entrée arrive avec ses comptes proposés | Les comptes sont choisis à la main |
| **Open a long email with its summary, without pressing Summarise** (« Afficher le résumé d'un long e-mail à l'ouverture, sans appuyer sur Résumer ») | Un long e-mail, ou une conversation d'au moins 5 e-mails, s'ouvre sur son résumé | Un résumé n'est écrit que si quelqu'un appuie sur **Summarise** (« Résumer »), et ne coûte rien avant |

#### Messages You May See

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Monthly AI budget saved | Le nouveau budget s'applique maintenant | Rien |
| Over 80% of this month's AI budget | L'essentiel du budget est dépensé | Relevez-le, ou laissez-le s'arrêter |
| Praxis AI has stopped for everyone | Le budget est dépensé | Relevez-le, ou attendez le 1er |
| Enter an amount of zero or more, or leave it empty for no limit. | Le montant n'est pas un nombre | Tapez un nombre, par exemple `250000` |

```legend ctl-overview
1: Les demandes qui attendent une décision
2: Les problèmes trouvés par les contrôles
3: Ce que l'IA Praxis a coûté
4: Les derniers documents que vous avez ouverts
```

```legend ctl-approvals
1: Appuyez sur un total pour ne voir que celles-là
2: Ce qui attend
3: Qui a demandé
4: L'ouvre pour être décidée
```

```legend ctl-approval-review
1: Qui a demandé, et l'étape
2: La page de la fiche
3: Vous demande pourquoi
4: Votre réponse
```

```legend ctl-chains
1: Les événements qui attendent une décision
2: Qui décide, dans l'ordre
3: Laisse passer l'événement sans contrôle
```

```legend ctl-chain-window
1: Le nom du circuit
2: Met en pause ou active le circuit
3: Qui décide à chaque étape
4: Ajoute une étape à la fin
```

```legend ctl-chain-warning
1: Un rôle qui ne peut pas décider ici
2: Demande avant d'enregistrer
```

```legend ctl-flags
1: Les alertes ouvertes, dispensées et les règles
2: Relance les contrôles maintenant
3: Filtre par catégorie
```

```legend ctl-users
1: Ajoute une personne
2: Les personnes retirées
3: Trouve une personne
4: Appuyez sur une personne pour ouvrir sa page
```

```legend ctl-user-new
1: Son nom
2: L'adresse avec laquelle la personne se connecte
3: La personne choisit son mot de passe
4: Ajoute la personne
```

```legend ctl-user-access
1: Nom, e-mail et statut
2: Invitation, mot de passe, retrait
3: Enregistre les rôles sélectionnés
4: Plus d'accès pour cette personne seule
```

```legend ctl-roles
1: Crée un rôle
2: Fourni par défaut ou le vôtre
3: Appuyez sur un rôle pour ouvrir sa page
```

```legend ctl-role-page
1: Son nom et sa description
2: Ce que le rôle peut faire
3: Le même accès qu'un autre rôle
```

```legend ctl-portal
1: Un auditeur, jusqu'à un jour fixé
2: Les accès clients attendent son activation
3: Si la personne s'est connectée
4: Renvoie l'invitation, retire l'accès
```

```legend ctl-audit
1: Tout ce qui a été fait
2: Qui a quels rôles
3: Une personne, une action ou une fiche
```

```legend ctl-audit-review
1: Son accès est correct
2: À retirer dans Users
3: Une fois tout le monde décidé
```

```legend ctl-ai
1: Ce que l'IA Praxis a coûté
2: Le budget
3: Qui l'a utilisé
```
