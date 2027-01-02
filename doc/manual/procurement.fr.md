---
title: Achats
summary: Transformer la demande d'un collègue en bon de commande, le faire approuver, le remettre au fournisseur et enregistrer ce qui arrive jusqu'au paiement.
---

Les Achats sont la façon dont votre entreprise achète. Ils utilisent trois papiers, l'un après l'autre :

1. Une demande d'achat : quelqu'un dans votre entreprise dit ce qu'il lui faut, et pourquoi.
2. Un bon de commande : le papier qui dit au fournisseur ce que vous achetez, et à quel prix.
3. Un bon de réception : ce qui est arrivé, et quand.

Ensuite, le fournisseur envoie une facture, et les Finances la paient dans
[Payments · Payables](/payments/payables).

Pour les trouver, appuyez sur **Engage** (« Commercial ») dans la barre du haut. Si la ligne en dessous commence par
**Sales & CRM** (« Ventes & CRM »), appuyez sur ce nom et choisissez **Procurement** (« Achats »). Si la ligne montre
**Requests** (« Demandes d'achat »), **Purchase Orders** (« Bons de commande ») et **Goods Received** (« Réceptions »), vous y
êtes déjà.

Si vous voulez seulement demander quelque chose, vous n'avez pas besoin de ce chapitre : lisez
[Demander un achat](#ws-my-requests-purchase-new).

## Par où commencer pour un acheteur {#pr-begin}

Un acheteur transforme les demandes approuvées en commandes, remet chaque commande à son fournisseur et enregistre ce
qui arrive.

### Vérifier d'abord votre accès {#pr-begin-access}

À faire une seule fois. Dans une nouvelle entreprise, le rôle **Procurement** (« Achats ») ne voit pas les fournisseurs, et
une commande en a besoin.

1. Ouvrez [Procurement · Purchase Orders](/procurement/purchase-orders) et appuyez sur **New Order** (« Nouvel
   ordre »).
2. Appuyez sur **Supplier** (« Fournisseur ») et tapez quelques lettres du nom d'un fournisseur.
3. Si des noms s'affichent, vous êtes prêt. Appuyez sur **Cancel** (« Annuler »).
4. Si **Couldn't load the choices** (« Impossible de charger les choix ») s'affiche, appuyez sur **Cancel** et demandez à votre administrateur de donner au
   rôle **Procurement** le droit **View** (« Voir ») sur **Suppliers** (« Fournisseurs »), dans les données de base.
   Demandez aussi **View** sur **Files** (« Dossiers »), dans les opérations, si vous achetez pour des dossiers
   d'opérations. Cela se fait dans [Control · Roles](/control/roles) : voir
   [Modifier ce que peut faire un rôle](#ctl-role-access).

### Ce que vous faites chaque jour {#pr-begin-day}

1. Ouvrez [Procurement · Requests](/procurement/purchase-requests) et appuyez sur **Approved** (« Approuvées »).
   Chacune attend une commande : voir [Faire une commande à partir d'une demande](#pr-order-new). Personne ne vous
   prévient quand la demande d'un collègue est approuvée : regardez donc ici chaque jour.
2. Ouvrez [Procurement · Purchase Orders](/procurement/purchase-orders) et appuyez sur **Drafts** (« Brouillons »).
   Terminez et émettez les vôtres. Une commande refusée y est aussi : voir
   [Quand votre commande est refusée](#pr-order-refused).
3. Appuyez sur **Approved** (« Approuvés »). Remettez chaque nouvelle commande à son fournisseur : voir
   [Remettre la commande au fournisseur](#pr-order-supplier). Si des marchandises tardent, appelez le fournisseur.
4. Quand des marchandises arrivent, enregistrez-les le jour même : voir
   [Enregistrer ce qui est arrivé](#pr-receipt-new).

Appuyez sur la cloche en haut de l'écran pour lire vos alertes. Vous en recevez une quand votre propre demande ou
commande est approuvée ou refusée.

### Qui fait quoi {#pr-begin-who}

Voici les droits d'une nouvelle entreprise. Votre administrateur peut les modifier.

| Étape | Qui la fait |
|---|---|
| Demander un achat | Tout le monde, dans **My Requests** (« Mes demandes ») |
| Approuver la demande | Le DG, sauf si votre entreprise a choisi quelqu'un d'autre dans [Circuits d'approbation](#ctl-chains) |
| Faire la commande et la remettre au fournisseur | Les Achats, ou le DG |
| Approuver la commande | Le DG, sauf si votre entreprise a choisi quelqu'un d'autre |
| Enregistrer ce qui arrive, demander un paiement | Les Achats, ou le DG |
| Recevoir les marchandises à l'entrepôt | L'entrepôt |
| Payer | Les Finances |

La direction, les Finances, l'exploitation et l'entrepôt peuvent lire les trois écrans. Ils voient les prix que vous
payez.

## Demandes d'achat {#pr-requests screen=/procurement/purchase-requests}

Cette liste montre tous les achats demandés par vos collègues. Une personne qui demande seulement suit les siens dans
[Mes demandes](#ws-my-requests-purchase).

| Ce que vous voyez | Ce que cela signifie |
|---|---|
| **Drafts** (« Brouillons ») | En cours de rédaction, ou renvoyées pour être corrigées. Personne n'a encore à répondre |
| **To Approve** (« À approuver ») | Attend son approbateur |
| **Approved** (« Approuvées ») | Vous pouvez la commander. Une demande commandée en partie reste ici jusqu'à ce que le reste le soit |
| **Ordered** (« Commandées ») | Une commande a été faite pour tout ce qu'elle contient |
| **No number yet** (« Pas encore de numéro ») | Une demande reçoit son numéro quand elle est approuvée |
| **Purchase Orders** (« Bons de commande ») | Les commandes faites à partir d'elle. Appuyez sur l'une d'elles pour l'ouvrir |

Appuyez sur une ligne pour ouvrir la demande. La phrase sous les quatre étapes, **Ask** (« Demander »), **Approve**
(« Approuver »), **Order** (« Commande ») et **Ordered**, dit ce qui vient ensuite.

### Écrire une demande ici {#pr-request-new needs="MOD-62 create"}

Les Achats peuvent écrire une demande ici, par exemple pour un collègue qui a téléphoné.

1. Ouvrez [Procurement · Requests](/procurement/purchase-requests) et appuyez sur **New Request** (« Nouvelle
   demande »).
2. Choisissez le **Department** (« Département ») pour lequel on achète.
3. Dans **Justification**, écrivez pourquoi c'est nécessaire. L'approbateur décide d'après ces mots.
4. Sous **Items** (« Articles »), tapez au moins deux lettres et choisissez dans la liste. La liste contient des types de
   dépense, et non chaque produit : pour une agrafeuse, choisissez la ligne des fournitures de bureau, et écrivez *agrafeuse*
   dans **Justification**.
5. Saisissez la quantité, et le prix d'un seul en francs. Si vous ne connaissez pas le prix, saisissez le plus probable : un
   prix vide compte pour 0.
6. Appuyez sur **Add item** (« Ajouter un article ») pour une autre ligne.
7. Appuyez sur **Create request** (« Créer la demande »). Sa page s'ouvre. C'est un brouillon, et personne n'a encore
   été sollicité.
8. Appuyez sur **Submit for Approval** (« Soumettre pour approbation »), puis confirmez. Vous ne pouvez plus la
   modifier.

L'approbateur reçoit une alerte. Quand il répond, la personne qui a écrit la demande en reçoit une aussi. Si la demande est
refusée, elle redevient un brouillon : ouvrez-la, lisez le motif, appuyez sur le crayon pour la corriger, et soumettez-la de
nouveau.

### Approuver ou refuser une demande {#pr-request-approve needs="MOD-62 approve"}

Cette partie est pour la personne qui approuve : le DG dans une nouvelle entreprise.

1. Appuyez sur l'alerte **Approval needed** (« Approbation requise »), ou ouvrez
   [Control · Approvals](/control/approvals) et appuyez sur **Review** (« Examiner ») sur la ligne.
2. Lisez pourquoi c'est demandé, les articles et le total.
3. Appuyez sur **Approve** (« Approuver »). Pour refuser, appuyez sur **Reject** (« Rejeter »), écrivez le motif, et appuyez sur
   **Reject Request** (« Rejeter la demande »). La personne qui a demandé lit votre motif.
4. Praxis peut vous demander qui vous êtes, car votre signature va sur le papier. Avec votre téléphone, utilisez votre
   empreinte ou votre visage. Sans lui, appuyez sur **Use My Password** (« Utiliser mon mot de passe »), tapez votre mot de
   passe et appuyez sur **Confirm** (« Confirmer »). On ne vous le redemande pas pendant cinq minutes.

Si vous l'avez ouverte depuis **Approvals** (« Approbations »), la demande suivante qui vous attend s'ouvre toute seule. Fermez
la fenêtre quand vous avez terminé.

Une demande approuvée n'achète rien toute seule : un acheteur en fait une commande, et cette commande est approuvée à son
tour.

### Terminer une demande sans commander le reste {#pr-request-finish needs="MOD-62 edit"}

Faites-le quand une partie a été commandée et que personne n'a besoin du reste.

1. Sur la demande, appuyez sur les trois points, **Purchase request actions** (« Actions sur la demande d'achat »).
2. Appuyez sur **Nothing More to Order** (« Plus rien à commander »), puis confirmez.

La demande est terminée. On ne peut plus en faire de commande, et cela ne s'annule pas.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Say why this is needed. (« Dites pourquoi c'est nécessaire. ») | **Justification** est vide. | Écrivez le motif en une phrase. |
| Choose at least one item to buy. (« Choisissez au moins un article à acheter. ») | Il n'y a aucun article sur la demande. | Choisissez un article sous **Items**. |
| Choose the item on every line, or remove the line. (« Choisissez l'article sur chaque ligne, ou retirez la ligne. ») | Vous avez tapé des mots sans choisir dans la liste. | Appuyez sur l'article dans la liste, ou retirez la ligne. |
| Enter a quantity above zero on every line. (« Saisissez une quantité supérieure à zéro sur chaque ligne. ») | Une ligne n'a pas de quantité. | Saisissez la quantité. |
| It came back. Correct it, then send it for approval again. (« Elle a été renvoyée. Corrigez-la, puis renvoyez-la pour approbation. ») | L'approbateur l'a refusée. | Lisez son motif, appuyez sur le crayon, corrigez-la et soumettez-la de nouveau. |
| Part of it is ordered. Make another order for the rest, or say that nothing more will be ordered. (« Une partie est commandée. Faites une autre commande pour le reste, ou indiquez que rien de plus ne sera commandé. ») | Une commande existe pour une partie. | Appuyez sur **Make Order** (« Commander ») pour le reste, ou terminez la demande. |

#### Voir aussi

- [Demander un achat](#ws-my-requests-purchase-new)
- [Examiner une demande](#ctl-approval-review)

## Bons de commande {#pr-orders screen=/procurement/purchase-orders}

Un bon de commande dit à un fournisseur ce que vous achetez et à quel prix. Une fois que le fournisseur l'a reçu, il
s'attend à être payé par votre entreprise. C'est pourquoi il est approuvé d'abord.

| Où il en est | Ce que cela signifie |
|---|---|
| **Draft** (« Brouillon ») | En cours de rédaction, refusé, ou déverrouillé pour être corrigé |
| **Issued** (« Émis ») | Verrouillé, il attend son approbateur. Le fournisseur n'a rien reçu |
| **Approved** (« Approuvé ») | Il a son numéro. Remettez-le au fournisseur et attendez les marchandises |
| **Partly Received** (« Reçu en partie ») | Une partie est arrivée |
| **Received** (« Reçu ») | Tout est arrivé. Il se clôture quand il est payé |
| **Closed** (« Clôturé ») | Il n'y a plus rien à faire |
| **Cancelled** (« Annulé ») | Il ne sert plus |

La liste montre aussi ce que coûte chaque commande, dans quatre colonnes : **Net Payable** (« Net à payer ») est ce que
recevra le fournisseur, **Requested** (« Demandé ») ce qu'on a demandé aux Finances de payer, **Paid** (« Payé ») ce qui est
parti, et **Left to Pay** (« Reste à payer ») le reste.

### Faire une commande à partir d'une demande {#pr-order-new needs="MOD-60 create"}

Assurez-vous d'abord que le fournisseur est dans Praxis. Seul un fournisseur actif, vérifié et approuvé peut être choisi :
voir [Fournisseurs](#mdp-suppliers).

1. Ouvrez [Procurement · Requests](/procurement/purchase-requests), appuyez sur **Approved** (« Approuvées »), et ouvrez
   la demande.
2. Appuyez sur **Make Order** (« Commander »). Le formulaire de commande s'ouvre avec les articles qui restent à acheter.
3. Dans **Supplier** (« Fournisseur »), tapez quelques lettres et choisissez le fournisseur.
4. Dans **Category** (« Catégorie »), choisissez **Operations** (« Opérations ») si vous achetez pour le dossier d'un
   client, puis choisissez le dossier. Choisissez **Overhead** (« Frais généraux ») pour votre propre entreprise, par exemple
   du papier de bureau.
5. Saisissez **Delivery Date** (« Date de livraison ») et **Delivery Location** (« Lieu de livraison ») : quand et où le
   fournisseur doit apporter les marchandises. Si le lieu n'est pas trouvé, choisissez la ligne qui garde le texte tapé.
6. Sous **Items** (« Articles »), vérifiez chaque quantité, et tapez le prix que le fournisseur vous a donné, hors taxe.
   Pour n'acheter qu'une partie maintenant, baissez la quantité : le reste demeure sur la demande.
7. Appuyez sur **Create Order** (« Créer le bon de commande »). Sa page s'ouvre, marquée **Draft**. Personne n'a encore
   été sollicité.
8. Regardez **Total Before Tax** (« Total HT »), **VAT** (« TVA ») et **Total With Tax** (« Total TTC »). Praxis calcule la TVA
   d'après chaque article.

Les champs que vous pouvez laisser tels quels :

| Champ | À quoi il sert |
|---|---|
| **Currency** (« Devise ») | La monnaie des prix. C'est le franc, sauf si vous la changez |
| **Payment Means** (« Moyen de paiement ») | Comment le fournisseur veut être payé |
| **Payment Days** (« Délai de paiement (jours) ») | Combien de jours vous avez pour payer après la facture |
| **WHT % (Air)** (« Retenue AIR (%) ») | L'impôt que votre entreprise retient sur le fournisseur et verse à l'État. Le 5 en gris n'est qu'un exemple : tant que le champ est vide, rien n'est retenu. Demandez aux Finances ce qu'il faut saisir |
| **Bank** (« Banque »), **Account Number** (« Numéro de compte »), **Account Name** (« Nom du compte ») | Le compte du fournisseur |
| **Advance Paid** (« Avance versée ») | Ce que le fournisseur a déjà reçu |
| **Terms** (« Conditions »), **Remarks** (« Remarques ») | Des mots imprimés sur la commande, que le fournisseur lit |

### Faire une commande sans demande {#pr-order-alone needs="MOD-60 create"}

À utiliser seulement quand l'achat ne pouvait pas attendre, par exemple un camion en panne.

1. Ouvrez [Procurement · Purchase Orders](/procurement/purchase-orders) et appuyez sur **New Order** (« Nouvel
   ordre »).
2. Appuyez sur **This order has no purchase request** (« Ce bon de commande n'a pas de demande d'achat »).
3. Sous **Why There Is No Request** (« Pourquoi il n'y a pas de demande »), choisissez le motif. Avec **Another reason**
   (« Autre motif »), écrivez-le. L'approbateur le lit.
4. Sur la première ligne, choisissez ce que vous achetez, et saisissez la quantité et le prix. Appuyez sur **Add Item**
   (« Ajouter un article ») pour une autre ligne.
5. Remplissez le reste, comme pour toute commande
   ([Faire une commande à partir d'une demande](#pr-order-new)), et appuyez sur **Create Order**.

### Émettre la commande {#pr-order-issue needs="MOD-60 edit"}

Émettre veut dire : vous avez fini d'écrire, et vous demandez l'approbation. Rien n'est envoyé au fournisseur.

1. Sur la commande, vérifiez le fournisseur, les quantités et le total. Appuyez sur le crayon pour corriger une erreur.
2. Appuyez sur **Issue the Order** (« Émettre le bon de commande »). Quand la commande n'a pas de fournisseur, le bouton est
   **Choose the Supplier** (« Choisir le fournisseur ») : faites-le d'abord.
3. Si **Company** (« Société ») s'affiche, vérifiez l'entreprise qui achète, ou choisissez-la quand le champ est vide : le
   bouton reste gris tant que ce n'est pas fait. Si vous ne savez pas laquelle paie, demandez aux Finances.
4. Appuyez de nouveau sur **Issue the Order**.

La commande est verrouillée et devient **Issued**. La ligne sous son titre dit de qui elle attend l'approbation. Cette
personne reçoit une alerte, et vous en recevez une quand elle répond.

### Quand votre commande est refusée {#pr-order-refused needs="MOD-60 edit"}

Vous recevez une alerte, et la commande redevient **Draft** (« Brouillon »).

1. Appuyez sur l'alerte, ou ouvrez [Procurement · Purchase Orders](/procurement/purchase-orders), appuyez sur **Drafts**
   (« Brouillons ») et ouvrez la commande. Le motif est en haut de sa page.
2. Appuyez sur le crayon, corrigez la commande, et appuyez sur **Save Changes** (« Enregistrer les modifications »).
3. Appuyez de nouveau sur **Issue the Order** (« Émettre le bon de commande »). Elle retourne chez l'approbateur.

### Approuver ou refuser une commande {#pr-order-approve needs="MOD-60 approve"}

Cette partie est pour la personne qui approuve : le DG dans une nouvelle entreprise. C'est votre approbation qui permet à la
commande d'aller chez le fournisseur.

1. Appuyez sur l'alerte **Approval needed** (« Approbation requise »), ou ouvrez
   [Control · Approvals](/control/approvals) et appuyez sur **Review** (« Examiner ») sur la ligne.
2. Vérifiez le fournisseur, les prix, le total et qui a demandé. Une commande sans demande dit pourquoi.
3. Appuyez sur **Approve** (« Approuver »). Votre signature va sur la commande : Praxis vous demande donc qui vous êtes.
   Avec votre téléphone, utilisez votre empreinte ou votre visage. Sans lui, appuyez sur **Use My Password** (« Utiliser
   mon mot de passe »), tapez votre mot de passe et appuyez sur **Confirm** (« Confirmer »).

La commande devient **Approved** et a son numéro. Pour refuser, appuyez sur **Reject** (« Rejeter ») et écrivez le motif : la
commande redevient **Draft**, et l'acheteur la corrige puis l'émet de nouveau.

### Remettre la commande au fournisseur {#pr-order-supplier needs="MOD-60 view"}

Praxis n'envoie rien tout seul au fournisseur. C'est à vous de le faire, une fois la commande **Approved**
(« Approuvé »).

> **Important:** Une commande que le fournisseur a reçue ne peut pas être reprise. Vérifiez-la avant qu'elle parte : le nom du
> fournisseur, chaque quantité, chaque prix, le total, la date de livraison et le lieu.

1. Sur la commande, appuyez sur **View** (« Voir »). Le papier s'ouvre, tel que le fournisseur le lira.
2. Juste au-dessus du papier, à droite, choisissez **FR** ou **EN**, selon la langue du fournisseur. Les mêmes deux lettres
   dans la barre du haut changent tout Praxis.
3. Lisez-le en entier. Il doit porter un numéro et une signature. Il ne montre que vos prix pour ce fournisseur.
4. Appuyez sur **Download** (« Télécharger »). La commande est enregistrée sur votre ordinateur en PDF.
5. Envoyez ce fichier au fournisseur depuis votre propre boîte e-mail, ou imprimez-le et remettez-le-lui.

Quand votre rôle permet aussi d'envoyer des e-mails depuis Praxis, **Send** (« Envoyer ») est en haut du papier. Il ouvre un
e-mail au fournisseur avec la commande jointe. Vérifiez l'adresse, puis envoyez-le. Dans une nouvelle entreprise, seul le DG a
ce bouton, et il lui faut une [boîte connectée](#sc-setup-mine).

Praxis n'écrit pas sur la commande que vous l'avez remise au fournisseur. Demandez au fournisseur de confirmer qu'il l'a
reçue.

### Corriger une commande approuvée {#pr-order-unlock needs="MOD-60 edit"}

Une commande approuvée est verrouillée. Tant que rien n'est arrivé, vous pouvez demander à la rouvrir.

1. Sur la commande, appuyez sur le cadenas ouvert, **Request Unlock** (« Demander le déverrouillage »).
2. Écrivez ce qui ne va pas, par exemple *La quantité est fausse*, et appuyez sur **Request Unlock**.
3. Attendez la réponse. La personne qui approuve les commandes trouve la demande dans
   [Procurement · Purchase Orders](/procurement/purchase-orders), sous **Unlock Requests** (« Demandes de
   déverrouillage »).
4. Vous recevez une alerte une fois qu'elle est d'accord, et la commande redevient **Draft** (« Brouillon »). Appuyez sur le crayon, corrigez-la et
   enregistrez.
5. Appuyez de nouveau sur **Issue the Order** (« Émettre le bon de commande »). Elle est approuvée de nouveau et garde son
   numéro.
6. Si le fournisseur a déjà la première, donnez-lui la nouvelle, et dites-lui qu'elle remplace l'ancienne.

Pour répondre à une telle demande, ouvrez la commande et appuyez sur **Approve** (« Approuver »), puis sur **Unlock the
Order** (« Déverrouiller »). Pour refuser, appuyez sur **Reject** (« Rejeter »), puis sur **Keep It Locked** (« Laisser
verrouillé ») : la commande reste telle quelle.

### Annuler une commande {#pr-order-cancel needs="MOD-60 edit"}

Une commande peut être annulée tant que rien n'est arrivé. Cela ne se défait pas.

1. Sur la commande, appuyez sur les trois points, **Purchase order actions** (« Actions sur le bon de commande »), puis sur
   **Cancel the Order** (« Annuler le bon de commande »).
2. Lisez la question, et appuyez de nouveau sur **Cancel the Order**. **Keep It** (« Conserver ») la laisse telle
   quelle.
3. Si le fournisseur a la commande, prévenez-le vous-même. Praxis ne le fait pas.

Un paiement demandé et pas encore payé est retiré aussi. Si une avance a déjà été payée, dites-le aux Finances : le
fournisseur doit la rendre.

### Demander aux Finances de payer {#pr-order-pay needs="MOD-60 edit"}

Le plus souvent, vous ne demandez rien : quand la facture du fournisseur arrive, donnez-la aux Finances, en main propre ou par
e-mail. Elles l'enregistrent dans [Payments · Payables](/payments/payables) et l'y paient. Dans une nouvelle entreprise, un
acheteur peut aussi l'y enregistrer : convenez avec les Finances de qui le fait, pour qu'elle ne soit pas enregistrée deux fois.

Une fois que tout est arrivé, **Request Payment** (« Demander le paiement ») devient le grand bouton de la commande. N'appuyez
pas dessus si la facture du fournisseur est là ou en chemin.

Demandez un paiement vous-même seulement quand le fournisseur veut de l'argent avant la facture. C'est une avance.

1. Sur la commande, appuyez sur les trois points, **Purchase order actions** (« Actions sur le bon de commande »), puis sur
   **Request Payment**.
2. Regardez **Left to Pay** (« Reste à payer »). **Amount** (« Montant ») est rempli avec tout ce reste : tapez moins pour n'en
   demander qu'une partie.
3. Appuyez sur **Request Payment**. **The payment request is sent for approval.** (« La demande de décaissement est
   envoyée pour approbation. ») s'affiche.

La demande est approuvée, puis les Finances la paient. La commande la montre sous **Requested** (« Demandé »), puis sous
**Paid** (« Payé »). Quand la facture arrive, l'avance en est déduite : rien n'est payé deux fois.

### Clôturer une commande qui ne sera pas complète {#pr-order-close needs="MOD-60 edit"}

Faites-le quand le fournisseur n'apportera jamais le reste.

1. Sur la commande, appuyez sur les trois points, **Purchase order actions** (« Actions sur le bon de commande »), puis sur
   **Close Order** (« Clôturer »).
2. Écrivez le motif, et appuyez sur **Close Order**.

On ne peut plus rien y réceptionner. Vous payez seulement ce qui est arrivé. Une commande entièrement arrivée et payée se
clôture toute seule.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Say why there is no request. (« Dites pourquoi il n'y a pas de demande. ») | **Why There Is No Request** est vide. | Choisissez le motif, ou écrivez-le. |
| Couldn't load the choices (« Impossible de charger les choix ») | Votre rôle ne voit pas les fournisseurs, ou les dossiers d'opérations. | Demandez à votre administrateur : voir [Vérifier d'abord votre accès](#pr-begin-access). |
| No approved purchase request with something left to order. (« Aucune demande d'achat approuvée avec quelque chose à commander. ») | Aucune demande n'est prête, ou vous avez tapé un mauvais mot. | Regardez la demande : elle attend peut-être encore son approbation. |
| Le fournisseur n'est pas dans la liste | Il n'est pas encore dans Praxis, ou il n'est pas actif, vérifié et approuvé. | Demandez aux Finances d'ajouter ou de terminer le fournisseur : voir [Fournisseurs](#mdp-suppliers). |
| Waiting for approval (« En attente d'approbation ») | L'approbateur n'a pas répondu. | Attendez, ou appelez la personne nommée sur la commande. |
| Somebody asks to change it. The answer is awaited. (« Une modification est demandée. La réponse est attendue. ») | Un déverrouillage a été demandé. | Attendez l'approbateur. |
| No mailbox connected. Connect your mailbox in the Email Setup tab, then send from here. | Vous avez appuyé sur **Send** et Praxis ne connaît pas votre boîte. | [Connectez votre boîte](#sc-setup-mine), ou appuyez sur **Download** et envoyez le fichier vous-même. |
| It gets its number, and can be sent, as soon as it is approved. (« Il reçoit son numéro, et peut être envoyé, dès qu'il est approuvé. ») | Le papier que vous regardez est un brouillon. | Ne le donnez pas au fournisseur. Émettez-le d'abord. |

#### Voir aussi

- [Fournisseurs](#mdp-suppliers)
- [Examiner une demande](#ctl-approval-review)
- [Circuits d'approbation](#ctl-chains)

## Réceptions {#pr-receipts screen=/procurement/goods-received}

Un bon de réception dit ce qui est arrivé sur une commande. Les Finances le regardent avant de payer le fournisseur :
n'enregistrez donc que ce que vous avez vraiment vu et compté.

Une commande peut arriver en plusieurs livraisons. Enregistrez chacune à part : la commande fait le compte, et reste ouverte
jusqu'à la dernière.

| Où sont allées les marchandises | Ce que cela signifie |
|---|---|
| **Not Sent to the Warehouse** (« Pas envoyées à l'entrepôt ») | Vous les avez, et rien d'autre n'a été dit |
| **Sent to the Warehouse** (« Envoyées à l'entrepôt ») | On a demandé à l'entrepôt de les vérifier et de les ranger |
| **Delivered to the Client** (« Livré au client ») | Le fournisseur les a portées directement chez le client |

### Enregistrer ce qui est arrivé {#pr-receipt-new needs="MOD-61 create"}

Comptez d'abord les marchandises, le papier de livraison du fournisseur à la main.

1. Ouvrez la commande dans [Procurement · Purchase Orders](/procurement/purchase-orders) et appuyez sur **Receive
   Goods** (« Réceptionner »). Vous pouvez aussi appuyer sur **Record Goods Received** (« Enregistrer une réception »)
   dans [Procurement · Goods Received](/procurement/goods-received) et choisir la commande.
2. Vérifiez la **Date** : le jour où les marchandises sont arrivées.
3. Sous **What Arrived** (« Ce qui est arrivé »), regardez **Received Now** (« Reçu cette fois »). Il montre tout ce qui
   reste à venir. Si moins est arrivé, tapez ce que vous avez compté. Saisissez 0 pour un article qui n'est pas venu.
4. Dans **Condition**, écrivez *Bon*, ou ce qui est abîmé.
5. Dans **Note**, écrivez ce qui manque ou ne va pas.
6. Vérifiez encore une fois les nombres, puis appuyez sur **Record Receipt** (« Enregistrer la réception »). Un bon
   enregistré ne se modifie plus.

Si vous êtes parti de la commande, vous y restez : elle devient **Partly Received** (« Reçu en partie ») ou **Received**
(« Reçu »). Le bon, avec son propre numéro, est parmi les cartes de la commande, sous **Goods Received** (« Réceptions ») :
appuyez dessus pour l'ouvrir. Si vous êtes parti de la liste des réceptions, le bon s'ouvre tout seul. L'exploitation, la
direction, les Finances et le DG reçoivent une alerte.

S'il reste quelque chose à venir, la commande devient **Partly Received**. Quand la livraison
suivante arrive, recommencez : **Received Now** ne montre alors que le reste.

Les marchandises comptent tout de suite. Le papier du bon va aussi à son approbateur, le DG dans une nouvelle entreprise. Vous
n'avez pas à l'attendre.

### Dire où sont allées les marchandises {#pr-receipt-where needs="MOD-61 edit"}

Si les marchandises restent dans votre bureau, ne faites rien. Sinon :

1. Ouvrez le bon de réception, depuis la commande ou depuis [Procurement · Goods Received](/procurement/goods-received), et
   regardez le bouton à côté du titre.
2. Appuyez sur **Send to the Warehouse** (« Envoyer à l'entrepôt ») quand votre entrepôt les garde. Appuyez de nouveau pour
   confirmer. Cela se fait une seule fois. L'entrepôt les trouve dans [Warehouse · Inbound / GRN](/wms/inbound), à vérifier
   et à ranger.
3. Appuyez plutôt sur **Add Delivery Note** (« Ajouter le bon de livraison ») quand le fournisseur les a portées directement
   chez votre client. Choisissez le bon de livraison que le client a signé, et appuyez sur **Save** (« Enregistrer »). Il peut
   être derrière les trois points, **Goods receipt actions** (« Actions sur le bon de réception »).

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| At most 15 (« Au plus 15 ») | Vous avez tapé plus que ce qui reste à venir, 15 ici. Le bouton reste gris. | Tapez le nombre de la commande. Écrivez le surplus dans **Note**, et appelez le fournisseur. |
| These goods are received. Send them to the warehouse, or add the delivery note if they went straight to the client. (« Ces marchandises sont reçues. Envoyez-les à l'entrepôt, ou ajoutez le bon de livraison si elles sont allées directement chez le client. ») | Le bon est enregistré. | Dites où sont allées les marchandises, ou ne faites rien si elles restent dans votre bureau. |
| Its paper waits for approval (« Son document attend l'approbation ») | Le bon compte déjà. Seule sa signature est attendue. | Rien. |
| No delivery note yet (« Pas encore de bon de livraison ») | Le dossier d'opérations de la commande n'a pas de bon de livraison. | Demandez d'abord à l'exploitation de le préparer. |

#### Voir aussi

- [Circuits d'approbation](#ctl-chains)
- [Operations · Files](/operations/files)
