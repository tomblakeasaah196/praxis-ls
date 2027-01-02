---
title: Trésorerie
summary: L'argent de votre entreprise. Voir ce que contient chaque compte de banque, de caisse et Mobile Money, déplacer l'argent de l'un à l'autre, les comparer au relevé bancaire ou à un comptage de caisse, et suivre chaque emprunt de son approbation à sa dernière échéance.
---

Treasury, c'est l'argent de votre entreprise : ce que contiennent aujourd'hui ses comptes bancaires, ses caisses et ses portefeuilles Mobile
Money, comment l'argent passe de l'un à l'autre, et ce que l'entreprise a emprunté ou prêté.

Elle a quatre écrans : **Accounts** (« Comptes »), **Transfers** (« Virements internes »), **Reconciliation** (« Rapprochement ») et
**Financing** (« Emprunts et prêts »). Ils sont dans le flux de travail **Transact** (« Finances »), sous **Treasury** (« Trésorerie »).

Un mot que vous ne connaissez pas, par exemple découvert ou argent en transit, est expliqué dans [Les mots de la trésorerie](#tre-words).

> **Important:** Treasury ne paie personne. L'argent qui quitte l'entreprise, pour un fournisseur, un salaire, un impôt ou un emprunt, sort
> toujours par une demande de décaissement, dans [Payments · Payment Requests](/payments/requests). Et Praxis ne donne pas d'ordre à votre
> banque : vous faites le paiement ou le virement avec la banque, puis vous l'enregistrez ici.

## Par où commencer {#tre-begin}

### Avant le premier mouvement {#tre-begin-setup}

1. Chaque compte bancaire, chaque caisse et chaque portefeuille Mobile Money existe dans
   [Master Data · Treasury](/master/treasury-accounts) et il est vérifié ([Ajouter un compte](#mdm-account-new)).
2. Chaque caisse a son dépositaire, la seule personne qui répond de l'argent qu'elle contient. Elle seule peut confirmer l'argent qui arrive
   dans la caisse, ou confirmer un comptage. Son rôle doit aussi avoir les droits pour le faire, comme ceux du comptable et de Finance
   ([Qui peut faire quoi](#tre-access)).
3. Chaque compte part du bon montant. Votre comptable choisit où ce montant d'ouverture est écrit
   ([Écrire les soldes d'ouverture](#acc-opening)). C'est important ici : une banque ne peut être rapprochée que si ce montant est dans la
   comptabilité, comme écriture.
4. Une autre personne que celle qui prépare peut approuver. Personne, pas même le CEO, n'approuve un virement qu'il a préparé
   lui-même. Pour un emprunt c'est pareil, sauf pour le CEO : Praxis lui demande de confirmer, et en garde la trace.

### Chaque jour, chaque semaine, chaque mois {#tre-begin-rhythm}

| Quand | Ce que fait le trésorier |
|---|---|
| Chaque matin | Ouvrir [Treasury · Accounts](/treasury/accounts) : y a-t-il assez d'argent pour les paiements du jour ? |
| Chaque jour | Regarder [Treasury · Transfers](/treasury/transfers), **In Transit** (« En transit ») : confirmer ce qui est arrivé. Compter les caisses en fin de journée, ou aussi souvent que votre entreprise le demande |
| Chaque semaine | Ouvrir [Treasury · Financing](/treasury/financing), **Due Soon** (« Échéance proche ») : quelles échéances arrivent, et l'argent est-il là ? Importer le relevé bancaire de la semaine si votre banque en donne un |
| Chaque mois | Importer le relevé de chaque compte de banque et Mobile Money, rapprocher ses lignes, et faire approuver le rapprochement. À faire avant que le comptable [clôture le mois](#acc-close) |
| Chaque année | Comparer ce qui reste dû sur chaque emprunt avec la lettre du prêteur |

## Qui peut faire quoi {#tre-access}

Voici les rôles avec lesquels démarre une nouvelle entreprise. La vôtre peut les modifier dans [Control · Roles](/control/roles). Un bouton que
vous ne pouvez pas utiliser n'est pas affiché.

| Rôle | Comptes | Virements internes | Rapprochement | Emprunts et prêts |
|---|---|---|---|---|
| Accountant (le comptable) | Voir | Voir, préparer, envoyer, confirmer la réception | Voir, importer, rapprocher, compter | Voir, enregistrer, demander un remboursement |
| Finance | Voir | Voir, préparer, envoyer, confirmer la réception | Voir, importer, rapprocher, compter | Voir, enregistrer, demander un remboursement |
| Super Admin | Voir | Voir, préparer, envoyer, confirmer la réception | Voir, importer, rapprocher, compter | Voir |
| Management (la direction) | Voir | Voir, approuver | Voir | Voir, approuver |
| CEO | Tout | Tout | Tout, et seul à approuver | Tout |
| Operations, Sales | Non | Non | Non | Non |

Dans une nouvelle entreprise, le CEO a seul trois droits dont Treasury a besoin :

- **Approve** (« Approuver ») dans Reconciliation, pour un rapprochement bancaire ou un comptage de caisse ;
- payer une demande de décaissement, et **The Bank Took It** (« La banque l'a prélevé ») sur une échéance d'emprunt ;
- approuver un emprunt, chaque fois qu'il est envoyé pour approbation.

Si une autre personne doit faire l'un des trois, le CEO donne le droit à son rôle
([Modifier ce qu'un rôle peut faire](#ctl-role-access)).

## Les mots de la trésorerie {#tre-words screen=/treasury/accounts}

| Mot | Ce que c'est |
|---|---|
| Trésorerie | Tout l'argent dont l'entreprise peut se servir : banque, caisse et Mobile Money |
| Grand livre, comptabilité | Ce que Praxis a enregistré. Le solde comptable d'un compte est ce qu'il devrait contenir |
| Relevé bancaire | La liste des mouvements que la banque ou l'opérateur Mobile Money vous envoie. C'est ce que le compte contient vraiment |
| Rapprocher un compte | Comparer la comptabilité et le relevé, ligne par ligne, jusqu'à ce que chaque écart ait une explication |
| Rapprocher une ligne | Dire qu'une ligne du relevé et une écriture sont le même argent |
| **Unexplained difference** (« Écart inexpliqué ») | Ce qui reste entre les deux quand tout ce qui est connu a été compté. Il doit être de zéro |
| **Deposits in transit** (« Remises non encore créditées ») | De l'argent dans votre comptabilité que la banque n'a pas encore montré, par exemple un chèque déposé hier |
| **Unpresented payments** (« Paiements non encore débités ») | De l'argent sorti dans votre comptabilité et que la banque n'a pas encore pris, par exemple un chèque que personne n'a encaissé |
| Argent en transit | De l'argent parti d'un de vos comptes et pas encore arrivé dans l'autre. En comptabilité, il attend sur le compte 585 |
| Dépositaire | La personne qui répond d'une caisse |
| Comptage de caisse | Compter les billets et les pièces d'une caisse, pour les comparer à la comptabilité |
| Attester | Pour le dépositaire, dire « oui, voilà ce qu'il y avait dans la caisse » |
| **Float Limit** (« Plafond d'encaisse ») | Le plus d'argent qu'une caisse devrait contenir |
| **Primary** (« Principal ») | Le compte que Praxis propose en premier |
| Bordereau | Le papier qui prouve un mouvement : l'avis de la banque, ou le reçu d'un versement |
| Découvert | La banque laisse le compte passer sous zéro, jusqu'à une limite, et prend des intérêts pour cela |
| Capital | L'argent emprunté, sans les intérêts |
| Intérêts | Le prix de l'argent emprunté |
| Échéance | Un des paiements d'un emprunt remboursé en plusieurs fois |
| Tableau de remboursement | La liste des échéances d'un emprunt : la date, le capital, les intérêts et les frais de chacune |
| Caution bancaire | La banque promet de payer une personne si votre entreprise ne le fait pas. L'argent ne bouge que si cela arrive |
| Ligne de crédit | Un montant que la banque tient prêt. Vous y prenez quand vous en avez besoin, et payez des intérêts sur ce que vous avez pris |
| Crédit-bailleur | La société qui vous loue une chose, par exemple un camion, et à qui elle appartient jusqu'à la fin |

## Comptes {#tre-accounts screen=/treasury/accounts needs="MOD-09 view"}

Accounts montre ce que chaque compte contient maintenant. Cet écran sert à regarder : vous n'y changez rien.

### Lire ce que l'entreprise a {#tre-accounts-read}

1. Ouvrez [Treasury · Accounts](/treasury/accounts).
2. Lisez les quatre chiffres du haut :

   | Chiffre | Ce qu'il dit |
   |---|---|
   | **Total Available** (« Total disponible ») | La somme des comptes tenus dans la devise de votre entreprise. Un compte dans une autre devise n'y est pas : lisez-le sur sa carte |
   | **In Transit** (« En transit ») | L'argent envoyé par un virement, pas encore confirmé à l'arrivée |
   | **Held in Cash Advances** (« Détenu en avances à justifier ») | L'argent remis au personnel, pas encore justifié. Il a quitté les comptes |
   | **Not Reconciled in 30 Days** (« Non rapprochés depuis 30 jours ») | Combien de comptes personne n'a contrôlés depuis un mois |

3. En dessous, les comptes sont par groupes : banques, caisses, Mobile Money. Chaque carte montre le solde, et les lignes qui concernent ce
   compte :

   | Ligne | Ce qu'elle dit |
   |---|---|
   | **Last Reconciled** (« Dernier rapprochement ») | Le jour du dernier contrôle approuvé. **Never** (« Jamais ») s'il n'y en a pas eu |
   | **Gap at That Date** (« Écart à cette date ») | L'écart trouvé ce jour-là |
   | **In Transit Out** (« En transit sortant »), **In Transit In** (« En transit entrant ») | Les virements en route depuis ou vers ce compte |
   | **Overdraft Agreed** (« Découvert accordé ») | Jusqu'où la banque le laisse passer sous zéro |
   | **Float Limit** (« Plafond d'encaisse ») | Le plus d'argent que cette caisse devrait contenir |

4. Pour voir les mouvements derrière un solde, appuyez sur **Open 360** (« Ouvrir la fiche 360 ») sur la carte. La page du compte s'ouvre dans
   Master Data ([La page d'un compte](#mdm-account-page)).

### D'où vient un solde {#tre-accounts-check}

Le solde est l'**Opening Balance** (« Solde d'ouverture ») saisi sur le compte, plus toutes les écritures passées dessus depuis. C'est ce que dit
votre comptabilité, pas ce que dit la banque : un paiement que personne n'a enregistré est encore compté comme de l'argent que vous avez.

Si un solde semble faux, vérifiez ceci, dans cet ordre :

1. Un virement est-il encore en route ? Regardez **In Transit Out** et **In Transit In**.
2. Le montant d'ouverture a-t-il été écrit deux fois, sur le compte et dans une écriture
   ([Écrire les soldes d'ouverture](#acc-opening)) ?
3. Un paiement ou un encaissement manque-t-il ? [Comparez le compte à son relevé](#tre-recon).

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| No treasury accounts yet « Aucun compte de trésorerie pour l'instant » | Aucun compte n'existe, ou aucun que vous puissiez voir | Demandez à la personne qui tient [Master Data · Treasury](/master/treasury-accounts) |

## Virements internes {#tre-transfers screen=/treasury/transfers needs="MOD-82 view"}

Un virement interne déplace l'argent de votre entreprise d'un de ses comptes vers un autre : de la banque à la caisse, ou d'une banque à une
autre. Rien n'est dépensé. Il suit toujours le même chemin :

| Étape | Qui la fait | Ce qu'elle change dans les comptes |
|---|---|---|
| Préparer | Le comptable, ou Finance | Rien |
| Approuver | Une autre personne : Management ou le CEO | Rien. Le virement reçoit son numéro, qui commence par *TRF* |
| Envoyer | Le comptable, ou Finance | L'argent quitte le premier compte et attend sur le compte 585, argent en transit |
| Recevoir | Pour une caisse, son dépositaire. Pour une banque, le comptable ou Finance | L'argent quitte 585 et entre dans le deuxième compte |

Les chiffres du haut comptent les virements à chaque point : **All Transfers** (« Tous les
virements »), **Drafts** (« Brouillons »), **To Approve** (« À approuver »), **To Send** (« À envoyer »), **In Transit** (« En transit »),
**Received This Month** (« Reçus ce mois »). Appuyez sur l'un des cinq premiers pour ne voir que ceux-là. Le champ au-dessus de la liste cherche
par numéro, objet ou compte. Appuyez sur une ligne pour ouvrir le virement. Sa page montre les étapes, qui a fait chacune, ses
bordereaux et ses écritures.

> **Important:** Pour payer un fournisseur, un employé ou une autre entreprise, n'utilisez pas un virement interne. Utilisez
> [Payments · Payment Requests](/payments/requests). Entre deux sociétés du même groupe, c'est un prêt ou un paiement : un virement interne reste
> dans une seule société.

### Préparer un virement {#tre-transfer-new}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien dans les comptes. C'est une demande.
- Peut-on revenir en arrière ? Oui : vous pouvez modifier un brouillon ou l'annuler.

1. Ouvrez [Treasury · Transfers](/treasury/transfers) et appuyez sur **New Transfer** (« Nouveau virement »).
2. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **From** (« De ») | Le compte que l'argent quitte. Son solde est affiché | Oui |
   | **To** (« À ») | Le compte où il arrive, de la même société | Oui |
   | **Amount** (« Montant ») | Le montant à déplacer | Oui |
   | **Bank Fee** (« Frais bancaires ») | Ce que la banque prend pour cela, s'il y a quelque chose | Non |
   | **Amount That Arrives** (« Montant reçu ») ou **Agreed Rate** (« Taux convenu ») | Seulement quand les deux comptes ont des devises différentes. Donnez l'un des deux | L'un des deux |
   | **Purpose** (« Objet ») | Pourquoi : *Caisse de la semaine, siège* | Non, mais dites-le toujours |
   | **Planned On** (« Prévu le ») | Le jour où vous voulez le faire | Non |

3. Appuyez sur **Save as Draft** (« Enregistrer en brouillon »). La page du virement s'ouvre. Il n'a pas encore de numéro : c'est normal.
4. Appuyez sur **Submit for Approval** (« Soumettre pour approbation »), puis encore sur **Submit for Approval**.

Votre part est terminée quand la page dit *Waiting Approval* (« En attente d'approbation »). Les personnes qui peuvent approuver les virements
sont prévenues par la cloche, et le trouvent dans [Control · Approvals](/control/approvals) et dans
[Treasury · Transfers](/treasury/transfers), sous **To Approve** (« À approuver »). Vous êtes prévenu quand elles décident.

Pour le corriger avant de le soumettre, appuyez sur **Edit Transfer** (« Modifier le virement »). Une fois soumis, vous ne pouvez plus le modifier.

### Approuver ou refuser un virement {#tre-transfer-approve}

- Qui le fait : une autre personne que celle qui l'a préparé : Management ou le CEO, dans une nouvelle
  entreprise.
- Ce que cela change : rien dans les comptes. Cela autorise l'argent à partir.
- Peut-on revenir en arrière ? Après une approbation, le virement peut encore être annulé tant qu'il n'est pas envoyé.

1. Ouvrez le virement depuis la cloche, ou depuis **To Approve** (« À approuver »).
2. Vérifiez les deux comptes, le montant et l'objet. Une note vous prévient si la caisse va contenir plus que sa limite.
3. Pour accepter, appuyez sur **Approve** (« Approuver »), puis encore sur **Approve**. Praxis vérifie à ce moment que le premier compte contient
   le montant et les frais.
4. Pour refuser, appuyez sur **Reject** (« Rejeter »), écrivez le **Reason for Rejection** (« Motif du rejet »), puis appuyez sur **Reject**.

Vous avez terminé quand la page dit *Approved* ou *Rejected*. La personne qui l'a préparé est prévenue. Après une approbation, il attend sous
**To Send** (« À envoyer ») le comptable ou Finance.

Si vous l'avez préparé vous-même, vous ne voyez pas de bouton **Approve**, quel que soit votre rôle. C'est une autre personne qui décide.

### Après un refus {#tre-transfer-rejected}

- Qui le fait : le comptable ou Finance.

1. Ouvrez le virement. Sa page montre la raison.
2. Pour le corriger, appuyez sur **Reopen as Draft** (« Rouvrir en brouillon »), et confirmez. Appuyez sur **Edit Transfer** (« Modifier le
   virement »), corrigez-le, puis de nouveau sur **Submit for Approval** (« Soumettre pour approbation »).
3. Pour l'abandonner, laissez-le comme il est : il ne déplace pas d'argent. Ou rouvrez-le, puis annulez-le.

### Envoyer l'argent {#tre-transfer-send}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : le montant quitte le premier compte dans la comptabilité, et attend sur 585.
- Peut-on revenir en arrière ? Aucun bouton ne le reprend. Ne le faites que quand l'argent est vraiment parti.

1. Faites d'abord la vraie opération : retirez l'argent à la banque, ou donnez-lui l'ordre.
2. Ouvrez le virement depuis **To Send** (« À envoyer ») et appuyez sur **Send the Money** (« Envoyer l'argent »).
3. Saisissez **Sent On** (« Envoyé le ») : le jour où l'argent est parti. Puis appuyez sur **Send the Money**.

Vous avez terminé quand la page dit *In Transit*. Si vous avez donné des **Bank Fee** (« Frais bancaires »), Praxis crée tout seul une demande de
décaissement pour eux : elle est sur la page du virement, **Fee Request** (« Demande pour les frais »), et elle attend son approbation dans
[Payments · Payment Requests](/payments/requests).

Entre deux banques qui montrent toutes deux l'argent le même jour, appuyez plutôt sur **Send and Receive** (« Envoyer et recevoir »), dans le menu à
côté du bouton. Il fait les deux étapes en une fois, à la date d'aujourd'hui pour
les deux. Pour un autre jour, faites les deux étapes l'une après l'autre.

### Confirmer que l'argent est arrivé {#tre-transfer-receive}

- Qui le fait : pour une caisse, son dépositaire. Pour une banque ou un portefeuille, le comptable ou Finance.
- Ce que cela change : le montant quitte 585 et entre dans le deuxième compte.
- Peut-on revenir en arrière ? Non. Comptez avant de confirmer.

L'argent qui arrive dans une caisse est confirmé par son dépositaire, et par personne d'autre. Rien ne le prévient : la personne qui a envoyé
l'argent le lui dit. Il le trouve dans [Treasury · Transfers](/treasury/transfers), sous **In Transit** (« En transit »).

1. Ouvrez le virement et appuyez sur **Confirm Receipt** (« Confirmer la réception »).
2. Saisissez **Received On** (« Reçu le ») : le jour où il est arrivé, jamais avant le jour où il a été envoyé.
3. Pour une caisse, comptez les billets, et saisissez le total dans **Cash Counted** (« Espèces comptées »). S'il est plus bas que ce qui a été
   envoyé, Praxis affiche **Short by** (« Manquant de ») et le montant : dites pourquoi dans **What Happened** (« Ce qui s'est passé »).
4. Appuyez sur **Confirm Receipt**.

Vous avez terminé quand la page dit *Received* et que la dernière étape, **Arrived** (« Arrivé »), est faite. Les deux soldes de
[Treasury · Accounts](/treasury/accounts) ont bougé de ce montant.

S'il manquait de l'argent, Praxis crée une demande de décaissement pour la partie manquante. Elle est sur la page, **Shortfall Request**
(« Demande pour le manquant »). Une fois approuvée, la perte est dans les comptes, au 658.

Entre deux devises, la différence entre ce qui est parti et ce qui est arrivé va toute seule en gain de change (776) ou en perte de change (676).

### Joindre le bordereau {#tre-transfer-slip}

- Qui le fait : le comptable ou Finance.

Le bordereau est la preuve. Joignez-le dès que vous l'avez : l'avis de la banque, ou le reçu du retrait.

1. Ouvrez le virement et allez à **Bank or Deposit Slips** (« Avis de virement ou bordereaux de versement »).
2. Appuyez sur **Attach the Slip** (« Joindre le bordereau »), et choisissez le PDF ou la photo. Sur un téléphone, vous pouvez prendre la photo à ce
   moment.

Vous avez terminé quand le bordereau est dans la liste. Vous pouvez en ajouter un à tout moment du virement, sauf sur un virement annulé.

### Annuler un virement {#tre-transfer-cancel}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien dans les comptes.
- Peut-on revenir en arrière ? Non. Préparez-en un nouveau si vous changez d'avis.

Un virement peut être annulé tant que l'argent n'est pas envoyé. Ouvrez-le, appuyez sur le menu à côté du bouton, puis sur **Cancel Transfer**
(« Annuler le virement »). Dites pourquoi si vous voulez, puis appuyez encore sur **Cancel Transfer**. **Keep It** (« Conserver ») ne change rien.

### Si un virement a été envoyé par erreur {#tre-transfer-wrong}

Une fois envoyé, vous ne pouvez ni l'annuler ni revenir d'une étape. Confirmez la réception, puis préparez un deuxième virement dans l'autre sens, du
même montant. Dites dans **Purpose** (« Objet ») lequel il corrige. Les deux restent dans les comptes, et les deux soldes sont de nouveau justes.
N'extournez pas l'écriture dans Journals : le virement dirait toujours que l'argent a bougé.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| The source account does not hold the amount and the fee today. It is checked again at approval and when the money is sent. « Le compte source ne détient pas aujourd'hui le montant et les frais. C'est vérifié à nouveau à l'approbation et à l'envoi. » | Le premier compte est trop bas aujourd'hui | Vous pouvez enregistrer le brouillon. Mettez d'abord de l'argent sur le compte, ou déplacez moins |
| *Account* holds *amount*. It cannot send *amount*. Move money into it first, or send less. | Praxis refuse de dépasser ce que le compte contient et ce que son découvert permet | La même chose |
| Both accounts must belong to the same company. Money between two companies is a loan or a payment, not a transfer. | Les deux comptes sont à deux sociétés | Utilisez une demande de décaissement, ou enregistrez un prêt |
| Pick two different accounts « Choisissez deux comptes différents » | **From** et **To** sont les mêmes | Changez-en un |
| You raised this transfer, so someone else must approve it. | Les deux rôles sont séparés | Attendez l'autre personne |
| Only the custodian of *account* can confirm what arrived in it | Vous n'êtes pas le dépositaire | Demandez au dépositaire. Son nom est sur la page du compte dans Master Data |
| Money cannot arrive before it was sent | **Received On** est avant **Sent On** | Corrigez le jour |
| The count is more than was sent. Count again. « Le comptage dépasse le montant envoyé. Recomptez. » | Plus d'argent que ce qui a quitté la banque | Recomptez. Si c'est vrai, le montant envoyé était faux : prévenez le comptable |
| The receiving cash box will hold more than its float once this arrives. « La caisse qui reçoit dépassera son fonds de caisse à l'arrivée. » | Cela dépasse la **Float Limit** | C'est un avertissement. Déplacez moins, ou continuez |

## Rapprochement {#tre-recon screen=/treasury/reconciliation needs="MOD-83 view"}

Reconciliation vérifie que votre comptabilité et le vrai argent concordent : un compte de banque ou Mobile Money avec son relevé, une caisse avec un
comptage.

Les chiffres du haut disent ce qui attend : **Lines to Match** (« Lignes à rapprocher »), **Counts to Attest** (« Comptages à attester »),
**Counts to Approve** (« Comptages à approuver »), **Reconciliations Open** (« Rapprochements ouverts »). En dessous, le tableau a une ligne par
compte, avec ce qui est en attente, **Waiting** (« En attente »), et la date du **Last Reconciled** (« Dernier rapprochement »).

Appuyez sur un compte du tableau. Son travail s'ouvre en dessous : pour une banque ou un portefeuille, les relevés et leurs lignes ; pour une caisse, le
comptage.

### Rapprocher un compte bancaire {#tre-recon-bank}

Rapprocher un mois a quatre parties. Une personne, le comptable ou Finance, fait les trois premières. Une personne qui a le droit d'approuver fait la
dernière.

1. Importer le relevé ([Importer un relevé](#tre-recon-import)).
2. Rapprocher ses lignes de la comptabilité ([Rapprocher les lignes](#tre-recon-match)).
3. Enregistrer ce qui manquait dans la comptabilité ([Une ligne que rien n'explique](#tre-recon-unexplained)).
4. Établir le rapprochement, et le faire approuver ([L'établir et le faire signer](#tre-recon-approve)).

Avant le premier, vérifiez que le montant d'ouverture du compte est dans la comptabilité comme écriture, et pas seulement dans **Opening Balance**
(« Solde d'ouverture ») sur la page du compte. Le rapprochement ne compte que les écritures
([Écrire les soldes d'ouverture](#acc-opening)).

### Importer un relevé {#tre-recon-import}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien dans les comptes. Les lignes sont gardées à côté, pour comparer.
- Peut-on revenir en arrière ? Aucun bouton ne retire un relevé : lisez l'aperçu avant de l'accepter.

1. Téléchargez le relevé depuis le site de votre banque ou votre portail Mobile Money. Praxis lit les fichiers CSV, Excel, PDF, camt.053 et MT940. Les
   deux derniers sont faits pour cela : choisissez l'un d'eux si votre banque le propose.
2. Ouvrez [Treasury · Reconciliation](/treasury/reconciliation) et appuyez sur le compte.
3. Sous **Import a Statement** (« Importer un relevé »), donnez le fichier à Praxis.
4. La première fois, pour un fichier CSV, Excel ou PDF, **New Statement Layout** (« Nouveau format de relevé ») peut s'ouvrir. Praxis propose quelle
   colonne est la date, le montant, la description. Vérifiez chacune, et l'ordre du jour et du mois, avec les premières lignes affichées. Puis appuyez sur
   **Confirm Mapping and Continue** (« Confirmer les colonnes et continuer »). Praxis
   garde votre réponse, et ne redemande que si les colonnes du fichier changent.
5. Lisez l'aperçu. Ce qu'il dit en haut décide :

   | Ce qu'il dit | Ce qu'il veut dire | Ce qu'il faut faire |
   |---|---|---|
   | **This statement adds up** (« Les totaux de ce relevé concordent ») | Le solde de départ plus les lignes donne le solde de fin | Continuez |
   | **This statement does not add up** (« Les totaux de ce relevé ne concordent pas ») | Une ligne manque ou a été mal lue | N'allez pas plus loin. Reprenez le fichier, ou corrigez les colonnes |
   | **Could not verify the totals** (« Les totaux n'ont pas pu être vérifiés ») | Le fichier ne donne pas ses soldes | Comparez quelques lignes et le total avec le papier |

6. Appuyez sur **Import This Statement** (« Importer ce relevé »).

Vous avez terminé quand le relevé est dans **Statements** (« Relevés »), avec sa période et son nombre de lignes. Quand il y en a plusieurs,
appuyez sur celui que vous voulez traiter : le rapprochement se fait sur celui-là. C'est le plus récent tant que vous n'avez pas choisi.

### Rapprocher les lignes {#tre-recon-match}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien dans les comptes. Cela dit quelle ligne est quelle écriture.
- Peut-on revenir en arrière ? Aucun bouton ne défait une paire confirmée. Regardez d'abord la date, le montant et le nom.

1. Sous **Match Against the Ledger** (« Rapprocher du grand livre »), appuyez sur **Find Matches** (« Rapprocher »). Praxis compare chaque ligne avec les
   écritures de ce compte. Quand la référence est exactement la même, il fait la paire tout seul. Pour les autres, il propose.
2. Appuyez sur **Review** (« Examiner ») sur une ligne qui attend encore. Praxis montre les écritures qui lui semblent être le même argent, et pourquoi.
3. Si c'est juste, appuyez sur **Confirm** (« Confirmer »). Sinon, appuyez sur **Not this one** (« Pas celui-ci »).
4. Faites de même pour chaque ligne. Quand une écriture a été ajoutée depuis, appuyez de nouveau sur **Find Matches**.

Vous avez terminé quand **Lines to Match** (« Lignes à rapprocher ») ne compte plus ce compte. Les lignes qui restent sont expliquées dans
[Une ligne que rien n'explique](#tre-recon-unexplained).

### Une ligne que rien n'explique {#tre-recon-unexplained}

- Qui le fait : le comptable ou Finance.

*Nothing in the ledger explains this line* veut dire que la banque montre un mouvement que votre comptabilité n'a pas. Cherchez d'abord ce que c'est.
Ensuite :

| La ligne est | Ce qu'il faut faire |
|---|---|
| De l'argent sorti, pris par la banque pour ses frais | Appuyez sur **Record as Payment** (« Enregistrer comme paiement »). Praxis crée aussitôt une demande de décaissement, déjà payée au jour du relevé et inscrite en frais bancaires (631). Elle change les comptes une fois approuvée, dans [Payments · Payment Requests](/payments/requests) |
| Tout autre argent sorti : un prélèvement, les intérêts d'un découvert, un paiement que personne n'a enregistré | N'appuyez pas sur **Record as Payment** : il serait inscrit en frais bancaires. Créez une [demande de décaissement](/payments/requests) qui dit à quoi il sert, et faites-la payer au jour du relevé |
| De l'argent reçu d'un client | Appuyez sur **Record as Receipt** (« Enregistrer comme encaissement »). La liste de ce que les clients doivent s'ouvre : ouvrez la facture et enregistrez-y son paiement, avec le jour et la référence du relevé |
| De l'argent reçu qui ne vient pas d'un client, par exemple des intérêts | Faites-le écrire par le comptable dans Journals : au débit le compte bancaire, au crédit le compte de produit qu'il choisit, avec la référence de la ligne ([Passer une écriture à la main](#acc-journal-post)) |
| Un mouvement déjà dans la comptabilité à un autre jour ou pour un autre montant | L'écriture est fausse, ou la banque se trompe. Corrigez la pièce d'où elle vient, ou demandez à la banque |

Une fois le mouvement dans la comptabilité, appuyez de nouveau sur **Find Matches** (« Rapprocher »), puis confirmez la paire avec **Confirm**
(« Confirmer »).

> **Important:** Deux boutons ne terminent pas le travail aujourd'hui. **Propose Draft Entry** (« Proposer une écriture ») crée un brouillon qu'aucun écran
> ne peut ensuite comptabiliser : faites plutôt passer l'écriture dans Journals. **Set Aside** (« Mettre de côté ») retire la ligne de votre liste, mais son
> montant reste dans l'écart, le rapprochement ne peut pas être approuvé, et aucun bouton ne fait revenir la ligne.

### L'établir et le faire signer {#tre-recon-approve}

- Qui le fait : le comptable ou Finance l'établit. Dans une nouvelle entreprise, le CEO seul l'approuve.
- Ce que change **Build Reconciliation** (« Établir le rapprochement ») : rien dans les comptes. Vous pouvez recommencer autant de fois qu'il faut.
- Ce que change **Approve** (« Approuver ») : le rapprochement est verrouillé, avec son numéro et la signature de celui qui approuve. On ne peut pas revenir
  en arrière.

1. Sous **Reconciliation Statement** (« État de rapprochement »), appuyez sur **Build Reconciliation**.
2. Lisez-le de haut en bas. Il part de votre comptabilité et arrive à la banque :

   | Ligne | Ce que c'est |
   |---|---|
   | **Balance per our ledger** (« Solde selon notre comptabilité ») | Ce que disent vos écritures au dernier jour |
   | **Deposits in transit** (« Remises non encore créditées ») | Dans votre comptabilité, pas encore à la banque |
   | **Unpresented payments** (« Paiements non encore débités ») | Payé dans votre comptabilité, pas encore pris par la banque |
   | **Credits we have not booked** (« Crédits que nous n'avons pas comptabilisés ») | Entré à la banque, absent de votre comptabilité |
   | **Charges we have not booked** (« Débits que nous n'avons pas comptabilisés ») | Sorti à la banque, absent de votre comptabilité |
   | **Balance per the statement** (« Solde selon le relevé ») | Ce que dit la banque |
   | **Unexplained difference** (« Écart inexpliqué ») | Ce qui reste. Il doit être de zéro |

3. Si l'écart est de zéro, le travail de la personne qui prépare est terminé. Les personnes qui peuvent approuver ont été prévenues la première fois
   qu'il a été établi, quel que soit l'écart : dites-leur vous-même quand il est prêt. Elles le trouvent dans
   [Control · Approvals](/control/approvals).
4. Celui qui approuve ouvre le compte dans [Treasury · Reconciliation](/treasury/reconciliation). La page ne montre pas ce qu'une autre personne a
   établi : il appuie de nouveau sur **Build Reconciliation**, lit l'état, puis appuie sur **Approve**. Praxis lui demande de
   prouver que c'est bien lui, par un mot de passe, une empreinte ou un visage : c'est sa signature.

Vous avez terminé quand il dit qu'il est approuvé. Le compte montre maintenant ce jour sous **Last Reconciled** (« Dernier rapprochement »).
**Issue Document** (« Émettre le document ») fait le document signé qu'un auditeur demande, et le classe dans la
[Library](/library). Appuyez dessus avant de quitter la page : le rapprochement n'est plus affiché ensuite. Avant l'approbation, le document dit
*Draft*.

#### Quand l'écart n'est pas de zéro

Regardez le montant lui-même. Il dit souvent ce qui ne va pas :

- C'est le montant d'ouverture du compte. Il est seulement sur la page du compte, pas dans la comptabilité
  ([Écrire les soldes d'ouverture](#acc-opening)).
- C'est le montant d'une ligne. Cette ligne n'est pas rapprochée, ou a été mise de côté.
- C'est deux fois un montant qui attend sous **Deposits in transit** ou **Unpresented payments**. Aujourd'hui Praxis compte ces deux-là dans le mauvais sens.
  Attendez que la banque montre le mouvement, puis importez le relevé suivant et établissez de nouveau pour ce jour-là.
- C'est un montant et quelques centaines de francs. Cherchez des frais bancaires.

### Compter une caisse {#tre-count}

- Qui le fait : le dépositaire, le comptable ou Finance.
- Ce que cela change : rien dans les comptes tant que le comptage n'est pas approuvé.
- Peut-on revenir en arrière ? Oui, il peut être annulé tant qu'il n'est pas approuvé.

Comptez caisse ouverte, sans que personne n'y prenne d'argent. Faites-le devant un témoin quand vous le pouvez. Un téléphone suffit.

1. Ouvrez [Treasury · Reconciliation](/treasury/reconciliation) et appuyez sur la caisse.
2. Sous **Count the Cash** (« Compter la caisse »), saisissez dans **Quantity** (« Quantité ») combien vous avez de chaque billet et de chaque pièce. Praxis fait
   le total : **Counted Total** (« Total compté »).
3. Dans **Witness** (« Témoin »), choisissez la personne qui a regardé, s'il y en avait une.
4. Si vous savez pourquoi le comptage ne concordera pas avec la comptabilité, écrivez-le dans **Explanation, if the count will not agree with the books**
   (« Explication, si le comptage ne concorde pas avec le grand livre ») : *5 000 remis au chauffeur, reçu pas encore classé*.
5. Appuyez sur **Record This Count** (« Enregistrer ce comptage »).

Praxis dit alors si cela concorde : *Count recorded and it agrees with the ledger*, ou *Over by* (excédent) ou *Short by* (manquant) et un montant. Le comptage est
dans **Counts** (« Comptages »), en brouillon. Le dépositaire doit maintenant l'attester.

S'il y a un écart, cherchez-en la raison avant tout : un reçu que personne n'a enregistré, un paiement fait deux fois, un virement pas confirmé. Si vous la trouvez,
corrigez, appuyez sur **Cancel** (« Annuler ») sur ce comptage, et recomptez.

### Attester un comptage {#tre-count-attest}

- Qui le fait : le dépositaire de la caisse.

Le dépositaire dit : voilà ce qu'il y avait dans la caisse. Si la caisse a un dépositaire, personne d'autre ne peut le faire.

1. Ouvrez la caisse dans [Treasury · Reconciliation](/treasury/reconciliation). Aucun message n'est envoyé pour cela : le tableau dit ce qui attend, et
   **Counts to Attest** (« Comptages à attester ») le compte.
2. Sous **Counts** (« Comptages »), vérifiez le **Counted** (« Comptés »), le **Ledger** (« Comptabilité ») et la **Difference** (« Écart »).
3. S'il y a un écart et que personne ne l'a expliqué, écrivez la raison dans **Explanation, if the count will not agree with the books**
   (« Explication, si le comptage ne concorde pas avec le grand livre »), sous **Count the Cash** (« Compter la caisse »).
4. Appuyez sur **Attest** (« Attester »).

Vous avez terminé quand le comptage dit *Attested*. Les personnes qui peuvent approuver sont prévenues, et le trouvent dans
[Control · Approvals](/control/approvals).

### Approuver un comptage {#tre-count-approve}

- Qui le fait : dans une nouvelle entreprise, le CEO seul.
- Ce que cela change : le comptage est verrouillé. S'il manquait de l'argent ou s'il y en avait trop, la comptabilité est remise d'accord.
- Peut-on revenir en arrière ? Non.

1. Ouvrez le comptage depuis la cloche ou depuis [Control · Approvals](/control/approvals).
2. Lisez l'écart et son explication. S'il ne vous convainc pas, appuyez sur **Cancel** (« Annuler ») et dites pourquoi : la caisse est recomptée.
3. Appuyez sur **Approve** (« Approuver »), et prouvez que c'est vous par votre mot de passe, votre empreinte ou votre visage.

| Ce qui a été trouvé | Ce que fait Praxis |
|---|---|
| Le comptage concorde | Rien d'autre |
| Moins d'argent que dans la comptabilité | Il crée une demande de décaissement pour le montant manquant. Le comptage montre **Shortfall Payment Request** (« Demande de décaissement du manquant ») : ouvrez-la. Une fois approuvée, la perte est au compte 658 |
| Plus d'argent que dans la comptabilité | Il passe l'écriture aussitôt : au débit la caisse, au crédit 758. Le comptage dit **Surplus posted** (« Excédent comptabilisé ») |

Vous avez terminé quand le comptage dit *Approved*. **Issue Sheet** (« Émettre la feuille ») fait la feuille de comptage et la classe
dans la [Library](/library). On peut appuyer dessus dès que le comptage est attesté, mais la signature de celui qui approuve n'y est qu'après
l'approbation.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| You already imported this exact file on *date*. « Vous avez déjà importé ce même fichier le *date*. » | Il y est déjà | Appuyez sur **View Existing Statement** (« Voir le relevé existant ») |
| This mapping does not fit the file « Cette correspondance ne convient pas au fichier » | Une colonne a été mal choisie | Lisez ce qui est écrit en dessous, et changez la colonne |
| No usable transaction rows could be read from this file « Aucune opération exploitable n'a pu être lue dans ce fichier » | Ce n'est pas un relevé que Praxis sait lire | Demandez une autre sorte de fichier à votre banque |
| This statement does not add up: its declared balances disagree with the sum of its lines. « Les totaux de ce relevé ne concordent pas : les soldes annoncés ne correspondent pas à la somme des lignes. » | Le fichier n'est pas complet, ou a été mal lu | Importez un meilleur fichier |
| Match or post the remaining lines before approving. « Rapprochez ou comptabilisez les lignes restantes avant d'approuver. » | L'écart n'est pas de zéro | Voir [L'établir et le faire signer](#tre-recon-approve) |
| This reconciliation still has an unexplained difference of *amount*. « Ce rapprochement a encore un écart non expliqué de *amount*. » | La même chose, quand vous approuvez | La même chose |
| The reconciliation for the period ending *date* is no longer a draft, so it cannot be rebuilt. « Le rapprochement de la période qui se termine le *date* n'est plus un brouillon : il ne peut pas être refait. » | Il est approuvé | Rien. Travaillez sur le mois suivant |
| The count is short by *amount*. A variance must carry an explanation before it is attested. « Il manque *amount* au comptage. Un écart doit être expliqué avant l'attestation. » | L'écart n'a pas d'explication | Écrivez-la dans le champ sous **Count the Cash**, puis appuyez de nouveau sur **Attest** |
| Only the designated custodian can attest this physical cash count « Seul le dépositaire désigné peut attester ce comptage » | Vous n'êtes pas le dépositaire de cette caisse | Demandez-le-lui |
| Cash count must be attested before approval « Le comptage doit être attesté avant l'approbation » | Le dépositaire n'a pas encore dit oui | Demandez-le-lui |
| Over the float limit « Plafond d'encaisse dépassé » | La caisse contient plus qu'elle ne devrait | Portez l'excédent à la banque, par un virement interne |

## Emprunts et prêts {#tre-financing screen=/treasury/financing needs="MOD-53 view"}

Financing garde tous les emprunts : ce que l'entreprise a emprunté, à qui, ce qui reste dû, et quand tombe la prochaine échéance. Il garde aussi l'argent que
l'entreprise a prêté.

Praxis calcule les échéances, écrit les intérêts chaque mois, prévient avant une échéance, et prépare sa demande de décaissement. Une personne approuve l'emprunt,
enregistre le jour où l'argent arrive, et paie.

> **Important:** C'est le contrat avec le prêteur qui compte. Comparez le tableau de remboursement de Praxis avec celui du contrat avant d'envoyer un emprunt pour
> approbation. S'ils sont différents, [saisissez celui du prêteur](#tre-loan-table).

### Lire la liste {#tre-loans-list}

[Treasury · Financing](/treasury/financing) s'ouvre sur les emprunts qui ne sont pas terminés. Les boutons au-dessus de la liste en montrent d'autres : **Open**
(« Non clôturés »), **Due Soon** (« Échéance proche »), **To Approve** (« À approuver »), **Running** (« En cours »), **Closed** (« Clôturé »), **All** (« Tous »).

| Chiffre | Ce qu'il dit |
|---|---|
| **We Owe** (« Nous devons ») | Ce qui reste à rembourser sur tous les emprunts, aujourd'hui |
| **Next Payment** (« Prochaine échéance »), ou **Late Payment** (« Échéance en retard ») | La première échéance à payer. Le premier nom devient le second quand le jour est passé |
| **To Approve** | Les emprunts qui attendent une décision |
| **Owed to Us** (« On nous doit ») | Ce que les autres doivent encore sur l'argent que vous avez prêté |
| **Guaranteed for Us** (« Garanties données pour nous ») | Les cautions bancaires en cours |

Appuyez sur un emprunt pour ouvrir sa page. Ses sections sont **Terms** (« Conditions »), **Repayments** (« Remboursements »), **Money Moved** (« Mouvements »),
**Files** (« Dossiers »), **Reminders** (« Rappels ») et **History** (« Historique »).

### Choisir le type de crédit {#tre-loan-kinds}

La première question du formulaire est le type de crédit. Prenez le mot de votre contrat.

| Type | En une phrase |
|---|---|
| Term Loan (« Crédit amortissable ») | Un montant reçu une fois et remboursé en plusieurs échéances, sur des mois ou des années |
| Bridge Loan (« Crédit relais ») | Un emprunt court, en attendant une autre somme qui est certaine |
| Spot Credit (« Crédit spot ») | Un emprunt court pour un besoin précis, remboursé en une fois à la fin |
| Customs Duty Advance (« Avance pour droits de douane ») | La banque paie les droits de douane d'un dossier, et vous remboursez quand le client paie |
| Invoice Advance (« Avance sur facture ») | La banque donne maintenant une partie d'une facture que votre client paiera plus tard |
| Bill Discounting (« Escompte de traites ») | La banque achète une traite signée par votre client, avant sa date, et garde ses intérêts tout de suite |
| Credit Line (« Ligne de crédit ») | Un montant tenu prêt, où vous prenez quand vous en avez besoin |
| Overdraft (« Découvert autorisé ») | Le compte bancaire peut passer sous zéro, jusqu'à une limite |
| Leasing (« Crédit-bail ») | Le crédit-bailleur achète la chose, vous payez un loyer et pouvez l'acheter à la fin |
| Bank Guarantee (« Caution bancaire ») | La banque promet de payer pour vous. Pour la douane, un appel d'offres ou un contrat |
| Other Bank Credit (« Autre crédit bancaire ») | Tout autre crédit d'une banque |
| Private Loan (« Prêt privé ») | L'argent d'une personne ou d'une société qui n'est pas une banque : un dirigeant, un associé, une société du groupe, une tontine |

### Enregistrer un emprunt {#tre-loan-new}

- Qui le fait : le comptable ou Finance.
- Ce que cela change : rien encore dans les comptes. L'emprunt part pour approbation.
- Peut-on revenir en arrière ? Oui, tant que l'argent n'est pas arrivé : on peut le corriger ou l'annuler.

Ayez le contrat à côté de vous.

1. Ouvrez [Treasury · Financing](/treasury/financing) et appuyez sur **New Loan** (« Nouvel emprunt ou prêt »).
2. Dans **The Credit** (« Le crédit »), choisissez **We Borrow** (« Nous empruntons ») ou **We Lend** (« Nous prêtons »), le **Kind of Credit** (« Type de crédit »)
   et la **Company** (« Société »). Cochez **It Was Already Running** (« Il était déjà en cours ») si l'argent est arrivé avant que vous n'utilisiez Praxis :
   seul ce qui reste dû est alors enregistré, et **Account the Balance Sits On Today** (« Compte où se trouve le solde aujourd'hui ») demande l'autre
   côté de cette écriture. Votre comptable le donne.
3. Dans **Who Lends** (« Qui prête »), choisissez le prêteur. S'il n'est pas dans la liste, choisissez **Someone Not Listed Yet** (« Quelqu'un qui n'est pas dans la
   liste ») ou **A Bank Not Listed Yet** (« Une banque qui n'est pas dans la liste »), et donnez son nom.
4. Dans **The Amount** (« Le montant »), saisissez le montant, la **Currency** (« Devise ») et le **Account That Receives the Money**
   (« Compte qui reçoit l'argent »). Si vous ne connaissez pas encore le compte, laissez **Say later** (« À préciser plus tard »). Le nom du premier champ
   change avec le type : **Amount Borrowed** (« Montant emprunté »), **Limit** (« Plafond »), **Amount Guaranteed** (« Montant garanti »), **Price of What Is Leased** (« Prix du bien loué »). Pour une caution, dites aussi **What It Guarantees** (« Ce qu'elle garantit ») et à qui elle est
   donnée, **Given To** (« Donnée à »).
5. Dans **The Interest** (« Les intérêts »), saisissez ce que dit le contrat :

   | Champ | Ce qu'il veut dire |
   |---|---|
   | **How It Is Worked Out** (« Mode de calcul ») | **Simple Interest** (« Intérêts simples ») : sur l'argent encore dû. **Compound Interest** (« Intérêts composés ») : aussi sur les intérêts pas encore payés. **No Interest** (« Sans intérêts »). Le contrat le dit |
   | **Rate (%)** (« Taux (%) »), **The Rate Is** (« Le taux est ») | Le chiffre, et s'il est pour un mois ou pour une année. Relisez le contrat deux fois ici |
   | **Time Is Counted** (« Calcul du temps ») | Par mois, ou par jour sur une année de 360 ou 365 jours. Le contrat le dit |

6. Dans **The Repayment** (« Le remboursement »), saisissez **Starts On** (« À partir du »), **Runs For (Months)** (« Durée (mois) ») ou le dernier jour, et le mode,
   **Repaid In** (« Mode de remboursement ») :

   | Choix | Ce qu'il veut dire |
   |---|---|
   | **Equal Payments** (« Échéances constantes ») | Le même montant à chaque fois |
   | **Equal Principal, Less Each Time** (« Capital constant, échéances dégressives ») | La même part de l'emprunt à chaque fois, et de moins en moins d'intérêts |
   | **Interest Only, Principal at the End** (« Intérêts seuls, capital à la fin ») | Seulement les intérêts, puis tout l'emprunt avec la dernière échéance |
   | **One Payment at the End** (« Une seule échéance à la fin ») | Tout en une fois |
   | **When It Suits Both Sides** (« Quand cela convient aux deux parties ») | Pas de dates. Souvent avec un dirigeant ou une société du groupe |

7. Vérifiez la périodicité, **How Often** (« Périodicité »), et donnez **First Payment On** (« Première échéance le ») si la première échéance n'est pas une
   période après le départ. **Months With Interest Only** (« Mois de différé (intérêts seuls) ») sert quand la banque prend seulement les intérêts au début.
8. Dans **Reminders** (« Rappels »), choisissez qui est prévenu. Il faut au moins une personne. Praxis propose 7, 3 et 1 jours avant.
9. Certains groupes sont fermés. Appuyez sur **Fill In** (« Remplir ») pour ceux dont vous avez besoin : **Fees** (« Frais »), **The Bank's Own Table**
   (« Tableau de la banque »), **Operations Files That Use It** (« Dossiers d'opérations qui l'utilisent ») et **Other Details** (« Autres détails »).
10. Lisez le coût à côté du formulaire : **Total to Repay** (« Total à rembourser »), **Interest** (« Intérêts »), **What Reaches the Account** (« Montant reçu sur le
   compte ») et **True Cost a Year** (« Coût réel par an »), qui compte aussi les frais. Appuyez sur **See Every Payment** (« Voir toutes les échéances ») et comparez le
   tableau avec le contrat.
11. Appuyez sur **Send for Approval** (« Envoyer pour approbation »).

Votre part est terminée quand la page de l'emprunt s'ouvre avec *Waiting Approval*. Dans une nouvelle entreprise, c'est le CEO qui approuve. Il est prévenu, et le trouve
dans [Control · Approvals](/control/approvals) et dans Financing, sous **To Approve** (« À approuver »).

Une erreur ? Tant qu'il attend, ouvrez le menu à côté des boutons et appuyez sur **Correct the Loan** (« Corriger l'emprunt »).

### Approuver ou refuser un emprunt {#tre-loan-approve}

- Qui le fait : dans une nouvelle entreprise, le CEO.
- Ce que cela change : cela dépend du type, comme le dit le tableau plus bas. Pour un emprunt dont l'argent doit encore arriver, rien ne bouge encore.
- Peut-on revenir en arrière ? Tant que l'argent n'est pas arrivé, l'emprunt peut être annulé.

1. Ouvrez l'emprunt et lisez **Terms** (« Conditions ») et **Repayments** (« Remboursements »).
2. Appuyez sur **Approve** (« Approuver »), puis confirmez. Ou appuyez sur **Reject** (« Rejeter ») et dites pourquoi.

La personne qui l'a enregistré est prévenue. Ce qui se passe ensuite :

| L'emprunt | Ce qui suit |
|---|---|
| De l'argent à recevoir | Il attend [l'arrivée de l'argent](#tre-loan-received) |
| Un crédit-bail | Il attend le jour où la chose est remise : **Record the Handover** (« Enregistrer la remise du bien ») |
| Une ligne de crédit, un découvert, une caution | Il court aussitôt. Rien n'est écrit dans les comptes : aucun argent n'a bougé |
| Il était déjà en cours | Praxis écrit dans les comptes ce qui reste dû, et l'emprunt court |
| De l'argent que nous prêtons | Praxis prépare la demande de décaissement qui remet l'argent. Le prêt court à partir du jour où elle est payée |

La personne qui a enregistré un emprunt ne peut pas l'approuver, sauf le CEO, à qui Praxis demande de confirmer. Après un refus, elle appuie sur **Correct and Send Again** (« Corriger et renvoyer »), ou, dans le menu,
sur **Cancel the Loan** (« Annuler l'emprunt »).

### Enregistrer l'argent reçu {#tre-loan-received}

- Qui le fait : dans une nouvelle entreprise, Management ou le CEO.
- Ce que cela change : l'argent entre sur le compte bancaire dans la comptabilité, et ce que vous devez au prêteur est écrit. Les intérêts courent à partir de ce jour.
- Peut-on revenir en arrière ? Oui, tant qu'aucun remboursement et aucuns frais ne sont enregistrés sur l'emprunt : [revenir en arrière](#tre-loan-undo).

Le comptable les prévient quand l'argent est sur le relevé bancaire.

1. Ouvrez l'emprunt et appuyez sur **Record the Money Received** (« Enregistrer l'argent reçu »).
2. Saisissez **Received On** (« Reçu le ») : le jour du relevé bancaire. Si ce n'est pas le jour du contrat, Praxis recalcule le tableau.
3. Vérifiez le **Account That Received It** (« Compte qui l'a reçu »), et ce que la banque a gardé pour ses frais.
4. Comparez **What Reaches the Account** (« Montant reçu sur le compte ») avec le relevé bancaire. Ils doivent être les mêmes.
5. Appuyez sur **Record the Money Received**.

Vous avez terminé quand l'emprunt dit *Running*. **Money Moved** (« Mouvements ») montre l'encaissement, et le solde du compte a augmenté. Dans le **Bilan**, l'emprunt est du
côté de ce que l'entreprise doit.

N'enregistrez pas cet encaissement ailleurs. Quand vous rapprochez la banque, sa ligne trouve cette écriture.

### Suivre ce qui est dû {#tre-loan-due}

Praxis fait ceci tout seul :

- chaque mois, au jour de l'emprunt, il écrit les intérêts du mois dans les comptes ;
- deux jours avant une échéance, il crée la demande de décaissement et l'envoie pour approbation. Quand ces deux jours tombent un week-end, il le fait le vendredi
  d'avant ;
- il prévient les personnes choisies dans **Reminders** (« Rappels »), 7, 3 et 1 jours avant si vous n'avez pas choisi d'autres jours, et quand une échéance est en retard.

Pour voir ce qui arrive, appuyez sur **Due Soon** (« Échéance proche »). Chaque ligne dit le jour, l'emprunt, ce qui est dû et le montant. Une note le dit quand un compte ne
contient pas assez pour les échéances qui en partent : faites un [virement](#tre-transfer-new) à temps. **How far ahead** (« Sur quelle période »)
choisit le nombre de jours affichés.

### Payer une échéance {#tre-loan-pay}

- Qui le fait : le comptable ou Finance demande. La personne qui peut payer, paie : dans une nouvelle
  entreprise, le CEO seul.
- Ce que change la demande : rien dans les comptes.
- Ce que change le paiement : l'argent quitte le compte. Les intérêts sont payés d'abord, puis l'emprunt baisse du reste.
- Peut-on revenir en arrière ? Avant le paiement, refusez ou annulez la demande de décaissement. Une fois payée, aucun bouton ne la défait.

La plupart des échéances sont demandées par Praxis deux jours avant. Pour en demander une vous-même, ou plus tôt :

1. Ouvrez l'emprunt. Dans **Repayments** (« Remboursements »), appuyez sur **Ask for Payment** (« Demander le paiement ») sur sa ligne. Ou appuyez en haut sur **Ask for a
   Repayment** (« Demander un remboursement »), et choisissez **One Payment** (« Une échéance »), **Everything** (« Tout ») ou **Another Amount** (« Un autre montant »).
2. Pour **Everything**, choisissez **Day It Will Be Paid** (« Jour du paiement ») : les intérêts courent jusqu'à ce jour. Les deux autres sont
   calculés à aujourd'hui. En cas de retard, **Penalty for Paying Late** (« Pénalité de retard ») est
   calculée avec le taux du contrat. Saisissez le chiffre du prêteur s'il est différent.
3. Lisez **To Pay** (« À payer »), puis appuyez sur **Ask for the Payment** (« Demander le décaissement »).

La suite est celle de tous les paiements :

1. La demande de décaissement est approuvée dans [Control · Approvals](/control/approvals).
2. Elle est payée dans [Payments · Payment Requests](/payments/requests), par la personne qui peut payer. Si le prêteur est une banque
   et qu'elle prend l'argent toute seule, ne la payez pas là : quand vous voyez le prélèvement sur le relevé, ouvrez l'emprunt, allez à
   **Repayments**, et appuyez sur **The Bank Took It** (« La banque l'a prélevé ») sur la demande approuvée, en haut. Saisissez le jour, le compte
   et le montant du relevé, puis appuyez sur **Record the Payment** (« Enregistrer le paiement »).

Vous avez terminé quand la ligne dit *Paid* et que **Still Owed** (« Restant dû ») a baissé.

### Quand une échéance est en retard {#tre-loan-late}

L'emprunt dit depuis quand, et **Late Payment** (« Échéance en retard ») s'affiche en haut de la liste. Les personnes de **Reminders** (« Rappels ») sont prévenues.

1. Regardez si une demande de décaissement attend déjà : la ligne dans **Repayments** (« Remboursements ») la montre. Si oui, faites-la approuver et payer.
2. S'il n'y en a pas, appuyez sur **Ask for a Repayment** (« Demander un remboursement »). Praxis n'en crée pas tout seul pour une échéance qui a plus d'une semaine de retard.
3. Si le prêteur demande une pénalité plus tard, après votre paiement, utilisez **Add a Penalty** (« Ajouter une pénalité ») dans le menu. Une autre personne l'approuve, dans
   **Repayments**, et elle est payée avec l'échéance suivante.

### Rembourser par avance, et clôturer {#tre-loan-close}

1. Appuyez sur **Ask for a Repayment** (« Demander un remboursement ») et choisissez **Everything** (« Tout »).
2. Saisissez le jour. Praxis ajoute les intérêts jusqu'à ce jour. Si le contrat a des frais de remboursement anticipé, ils sont dans **Fees Paid With It**
   (« Frais payés avec »).
3. Comparez **To Pay** (« À payer ») avec la lettre du prêteur, puis appuyez sur **Ask for the Payment** (« Demander le décaissement »).

Personne n'appuie sur un bouton pour clôturer un emprunt. Quand la dernière échéance est payée, il dit *Closed* tout seul et passe dans **Closed** (« Clôturé »). Demandez au
prêteur la lettre qui dit que plus rien n'est dû, et gardez-la dans la [Library](/library).

Une ligne de crédit, un découvert et une caution n'ont pas de dernière échéance. Une personne qui peut approuver appuie sur **Close This Credit** (« Clôturer ce crédit ») ou
**Release the Guarantee** (« Enregistrer la mainlevée ») dans le menu, et donne le jour. On ne peut pas revenir en arrière.

### Suivre le tableau du prêteur {#tre-loan-table}

- Qui le fait : le comptable ou Finance.

Quand la banque donne un tableau de remboursement, il passe avant celui de Praxis.

1. Ouvrez l'emprunt, puis le menu, et appuyez sur **Enter the Bank's Table** (« Saisir le tableau de la banque »). Pour un prêteur qui n'est pas une banque, c'est **Enter the
   Agreed Table** (« Saisir le tableau convenu »). Une fois un tableau suivi, le bouton est **Correct the Table** (« Corriger le tableau »).
2. Appuyez sur **Paste From a Spreadsheet** (« Coller depuis un tableur ») et collez les lignes : la date, le capital, les intérêts, les frais. Appuyez sur **Read the Lines**
   (« Lire les lignes »). Ou saisissez-les avec **Add a Line** (« Ajouter une ligne »).
3. Regardez sous le tableau : le capital de toutes les lignes doit faire le montant de l'emprunt. Praxis dit combien il manque.
4. Appuyez sur **Follow This Table** (« Suivre ce tableau »).

Les échéances déjà payées ou demandées restent comme elles sont. Si une personne paie plus que ce qui était dû, demandez à la banque son nouveau tableau et saisissez-le de nouveau.

### Changer quelque chose sur un emprunt en cours {#tre-loan-change}

- Qui le fait : le comptable ou Finance.

Tout est dans le menu à côté des boutons.

| Pour | Utilisez | Qui doit être d'accord |
|---|---|---|
| Mettre un nouveau taux | **Change the Rate** (« Changer le taux »), avec le jour où il commence. Pas pour un emprunt qui suit le tableau de la banque : saisissez plutôt le nouveau tableau | Une autre personne, dans **Repayments** (« Remboursements ») |
| Enregistrer une dette payée sans argent : un client a payé la banque directement, une dette a été abandonnée | **Settle Without Money** (« Solder sans argent »). Demandez le compte à votre comptable | Une autre personne, dans **Repayments** |
| Ajouter ce que le prêteur réclame pour un retard | **Add a Penalty** (« Ajouter une pénalité ») | Une autre personne, dans **Repayments** |
| Dire quels dossiers d'opérations ont utilisé l'argent, pour qu'ils en portent le coût | **Files That Use It** (« Dossiers qui l'utilisent ») | Personne |
| Choisir qui est prévenu, et quand | **Reminders** (« Rappels ») | Personne |
| Corriger la référence, la garantie, les notes | **Loan Details** (« Détails de l'emprunt ») | Personne |

Ce qui attend une autre personne est en haut de **Repayments**. Elle appuie sur **Approve** (« Approuver ») ou **Refuse** (« Refuser »). Avant cela, la personne qui l'a enregistré
peut appuyer sur **Take Back** (« Retirer »).

### Annuler un argent enregistré par erreur {#tre-loan-undo}

- Qui le fait : dans une nouvelle entreprise, Management ou le CEO.
- Ce que cela change : l'écriture qui a fait entrer l'argent est extournée, avec les intérêts écrits depuis. L'emprunt attend de nouveau son argent.
- Peut-on revenir en arrière ? Enregistrez de nouveau l'argent, avec le bon jour et le bon montant.

Ouvrez le menu à côté des boutons, appuyez sur **Take Back What Was Recorded** (« Annuler l'enregistrement de l'argent »), dites pourquoi, puis appuyez sur **Reverse the Entry**
(« Extourner l'écriture »). Ce n'est proposé que tant qu'aucun remboursement et aucuns frais ne sont enregistrés sur l'emprunt.

### Prêter de l'argent {#tre-lend}

- Qui le fait : le comptable ou Finance.

1. Appuyez sur **New Loan** (« Nouvel emprunt ou prêt ») et choisissez **We Lend** (« Nous prêtons »). Remplissez le formulaire comme pour un emprunt, avec **Who Borrows** (« Qui
   emprunte »).
2. Une fois le prêt approuvé, Praxis prépare la demande de décaissement. Quand elle est approuvée et payée, le prêt court.
3. Quand de l'argent revient, ouvrez le prêt, appuyez sur **Record Money Received** (« Enregistrer un remboursement reçu »), saisissez le jour, le compte et le montant, puis appuyez
   sur **Send for Approval** (« Envoyer pour approbation »). Une autre personne l'approuve dans **Repayments** (« Remboursements ») : il n'entre dans les comptes qu'à ce moment.

Ce que les autres vous doivent est dans **Owed to Us** (« On nous doit »), et leur prochaine échéance dans **Next Payment to Us** (« Prochaine échéance à recevoir »).

### Découverts et lignes de crédit {#tre-overdraft}

Enregistrez un **Overdraft** (« Découvert autorisé ») avec sa limite et le **Account That May Go Below Zero** (« Compte autorisé à passer sous zéro »). Dès lors, les virements et les
paiements peuvent utiliser cet argent, et [Treasury · Accounts](/treasury/accounts) montre **Overdraft Agreed** (« Découvert accordé ») sur la carte. Sa page montre **Below Zero,
Month by Month** (« Sous zéro, mois par mois ») : une estimation des intérêts, à comparer avec ce que prend la banque. Praxis ne les écrit pas dans les comptes : la banque les prend, et vous les
enregistrez par une demande de décaissement qui nomme le compte d'intérêts que votre comptable donne
([Une ligne que rien n'explique](#tre-recon-unexplained)).

Enregistrez une **Credit Line** (« Ligne de crédit ») avec sa limite. Chaque fois que vous y prenez de l'argent, enregistrez un emprunt et choisissez la ligne dans **Drawn On a Credit
Line** (« Utilisé sur une ligne de crédit »). La page de la ligne montre **Drawn** (« Utilisé ») et **Left to Draw** (« Reste à utiliser »).

### Les comptes où les emprunts sont écrits {#tre-loan-accounts needs="MOD-70 edit"}

**Loan Accounts** (« Comptes des emprunts »), en haut de Financing, dit quels comptes reçoivent les emprunts, les intérêts et les frais. Tous sont déjà remplis. N'en changez un que si
votre comptable le demande, puis appuyez sur **Save Accounts** (« Enregistrer les comptes »). Cela sert aux prochaines écritures : rien de ce qui est déjà dans les comptes ne bouge.

#### Les messages que vous pouvez voir

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| You recorded this loan, so someone else must approve it. « Vous avez enregistré cet emprunt : quelqu'un d'autre doit l'approuver. » | Les deux rôles sont séparés | Attendez l'autre personne |
| Only a bank or a financial institution grants this kind of credit. « Seule une banque ou un établissement financier accorde ce type de crédit. » | Le prêteur n'est pas une banque | Choisissez **Private Loan** (« Prêt privé »), ou corrigez le prêteur |
| Only *amount* is left to draw on this credit line. « Il ne reste que *amount* à utiliser sur cette ligne de crédit. » | La ligne est presque épuisée | Demandez moins, ou remboursez d'abord une partie |
| All of this loan is already repaid, or already asked for « Cet emprunt est déjà remboursé en totalité, ou déjà demandé » | Une demande de décaissement existe pour le reste | Cherchez-la dans **Repayments** (« Remboursements ») |
| A payment request already asks for this instalment. « Une demande de décaissement porte déjà sur cette échéance. » | La même chose, pour une échéance | Faites approuver et payer cette demande |
| This payment request is not approved yet. Have it approved, then confirm what the bank took. « Cette demande de décaissement n'est pas encore approuvée. Faites-la approuver, puis confirmez ce que la banque a prélevé. » | La banque a pris l'argent avant l'approbation | Faites d'abord approuver la demande |
| *Amount* was approved. Confirm that, then ask for the rest. « *Amount* ont été approuvés. Confirmez ce montant, puis demandez le reste. » | La banque a prélevé plus que le montant approuvé | Faites ce que dit le message |
| A loan closes by itself once everything is repaid. « Un emprunt se clôture de lui-même une fois tout remboursé. » | Il n'y a aucun bouton à utiliser | Remboursez ce qui reste |
| A repayment or a fee is already recorded on this loan, so its first entry stays. « Un remboursement ou des frais sont déjà enregistrés sur ce prêt : sa première écriture reste donc en place. » | Il est trop tard pour annuler l'argent reçu | Demandez à votre comptable comment corriger |
| *Account* needs *amount* more to make these payments. « Il manque *amount* sur *account* pour faire ces paiements. » | Le compte est trop bas pour ce qui arrive | Préparez un [virement](#tre-transfer-new) |
| Some interest is not in the books yet. « Des intérêts ne sont pas encore dans les comptes. » | Un mois clôturé ou un compte faux l'a empêché | Appuyez sur **Record the Interest** (« Enregistrer les intérêts ») : il dit ce qui a bloqué |

#### À lire aussi

- [Écrire les soldes d'ouverture](#acc-opening)
- [Clôturer un mois](#acc-close)
- [Ajouter un compte de banque, de caisse ou Mobile Money](#mdm-account-new)
- [Examiner une demande](#ctl-approval-review)
