---
title: Données de base · Comptes de trésorerie, devises et taxes
summary: Tenir vos comptes bancaires, vos caisses et vos comptes Mobile Money, leurs signataires et leurs pièces ; les devises dans lesquelles vous travaillez et leurs taux de change ; les pays d'imposition et les codes de taxe avec lesquels vos documents sont comptabilisés.
---

Trois sections de Master Data tiennent les réglages financiers de votre entreprise. **Treasury**
(« Comptes de trésorerie ») tient les comptes par lesquels l'argent entre et sort : comptes bancaires, caisses, caisses
de menues dépenses et portefeuilles Mobile Money. **Currencies** (« Devises ») tient les devises dans
lesquelles vous facturez et payez, et leur taux de change par rapport à votre devise de base. **Tax**
(« Taxes et taux ») tient, pays par pays, les codes de taxe avec lesquels vos factures, vos achats et la paie sont
comptabilisés.

Chaque compte de trésorerie a son propre compte comptable, créé avec lui. Son solde, son relevé et son
rapprochement lisent les mêmes chiffres : il n'y a rien à tenir en accord à la main. Dans LIVE, les
modifications importantes d'un compte de trésorerie attendent qu'une personne les approuve. Dans TEST, tout
s'applique aussitôt : vous pouvez vous entraîner.

## Qui peut faire quoi {#mdm-access}

Ce que vous pouvez faire sur ces écrans dépend de votre rôle. Voici les rôles avec lesquels démarre une
nouvelle entreprise ; votre administrateur peut les modifier dans [Control · Roles](/control/roles).

| Rôle | Comptes de trésorerie | Devises | Taxes et taux |
|---|---|---|---|
| Super Admin, Accountant | Voir, ajouter, modifier | Voir, ajouter, modifier, supprimer | Voir, ajouter, modifier |
| Finance | Voir, ajouter, modifier | Voir, ajouter, modifier | Voir, ajouter, modifier |
| Management (« Comité de direction ») | Voir | Voir | Voir |
| Operations, Sales | Choisir un compte dans un formulaire seulement | Rien | Rien |
| CEO | Tout | Tout | Tout |

Un bouton que vous ne pouvez pas utiliser n'est pas affiché. Operations et Sales peuvent choisir un compte de
trésorerie là où un formulaire le demande, par exemple un encaissement, mais ne peuvent pas ouvrir l'écran
Treasury, ni ses soldes, ses relevés, ses signataires ou ses pièces.

Celui qui approuve une modification d'un compte de trésorerie n'est pas un rôle. C'est le circuit
d'approbation de Treasury de votre entreprise, dans [Control · Approval Chains](/control/approval-chains) :
le CEO, tant que votre entreprise ne le change pas
([Les modifications de trésorerie soumises à approbation](#mdm-approvals)).

## Comptes de trésorerie {#mdm-treasury screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

Treasury liste chaque compte bancaire, caisse et compte Mobile Money, avec la page du compte choisi à côté
de la liste.

![La liste Treasury et la page d'un compte](shot:mdm-treasury)

| Partie | Ce qu'elle affiche |
|---|---|
| Les catégories | Une pastille par catégorie, avec le nombre de comptes qu'elle contient : Bank, Cash, MTN Mobile Money, Orange Money, Petty Cash, et celles que votre entreprise a ajoutées. Appuyez sur l'une d'elles pour n'afficher que ses comptes |
| **New Category** (« Nouvelle catégorie ») | Ajoute une catégorie à vous ([Ajouter une catégorie](#mdm-category)) |
| La zone de recherche | Trouve un compte par son libellé, sa banque, son IBAN ou son numéro Mobile Money |
| **Sort by** (« Trier par ») | Trie la liste autrement, par exemple par nom ou par dernière modification. Elle s'ouvre avec le compte principal en premier |
| La liste | Chaque compte, avec sa catégorie, son compte comptable et sa devise. En gris, le jour de sa dernière modification. **Primary** (« Principal ») signale le compte par défaut de sa catégorie, et **Verified** (« Vérifié ») ou **Unverified** (« Non vérifié ») dit si ses informations ont été contrôlées par rapport au courrier de la banque |
| **New Account** (« Nouveau compte ») | Ouvre le formulaire pour ajouter un compte ([Ajouter un compte](#mdm-account-new)) |
| La page | La page du compte choisi ([La page d'un compte de trésorerie](#mdm-account-page)) |

Un lien vers un compte depuis un autre endroit, par exemple Ctrl+K ou une approbation, ouvre cet écran sur ce
compte.

Sur un téléphone, la liste occupe tout l'écran. Appuyez sur un compte pour ouvrir sa page, puis revenez en
arrière pour retrouver la liste. ![Treasury sur un téléphone](shot:mdm-treasury-phone)

[Vidéo : la liste de la trésorerie](video:mdm1-treasury-currencies-tax@00:25)
[Vidéo : la trésorerie sur un téléphone](video:mdm1-treasury-currencies-tax@01:37)

### Ajouter un compte {#mdm-account-new needs="MOD-09 create"}

1. Ouvrez [Master Data · Treasury](/master/treasury-accounts).
2. Appuyez sur **New Account** (« Nouveau compte »). ![Le formulaire New Account](shot:mdm-account-new)
3. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Corporate Entity** (« Entité ») | Celle de vos sociétés qui détient le compte | Oui |
   | **Category** (« Catégorie ») | Bank, Cash, Petty Cash, MTN Mobile Money, Orange Money, ou une catégorie ajoutée par votre entreprise. Elle décide des informations que le formulaire demande et de l'endroit où son compte comptable est créé. Elle ne peut plus changer ensuite | Oui |
   | **Label** (« Libellé ») | Le nom sous lequel on le choisira, par exemple *Afriland First Bank 521-1* | Oui |
   | **Currency** (« Devise ») | La devise du compte | Oui |
   | **Bank Name** (« Nom de la banque »), **Branch** (« Agence »), **Account Number** (« Numéro de compte »), **IBAN**, **SWIFT / BIC** | Pour un compte bancaire, comme sur le courrier de la banque | Pour le vérifier |
   | **MoMo Network** (« Réseau MoMo »), **MoMo Number** (« Numéro MoMo ») | Pour un portefeuille Mobile Money | Oui, pour un portefeuille |
   | **Custodian** (« Dépositaire »), **Float Limit** (« Plafond d'encaisse ») | Pour une caisse de menues dépenses : le collègue qui répond de l'argent, et le montant maximum qu'elle doit contenir | Oui, pour une caisse de menues dépenses |
   | **Opening Balance** (« Solde d'ouverture »), **Opening Date** (« Date d'ouverture ») | Ce que contenait le compte le jour où vous commencez à utiliser Praxis | Non |
   | **Statement Day** (« Jour du relevé ») | Le jour du mois où la banque arrête son relevé | Non |

4. Appuyez sur **Create Account** (« Créer le compte »). Le compte et son compte comptable sont créés, et sa
   page s'ouvre. Tant qu'il manque une information obligatoire, le bouton reste indisponible et le formulaire
   dit ce qui manque.

Cochez **Make it the primary account of its category** (« En faire le compte principal de sa catégorie »)
pour en faire le compte par défaut de sa catégorie.

[Vidéo : le formulaire d'un nouveau compte](video:mdm1-treasury-currencies-tax@01:50)

### Modifier les informations d'un compte {#mdm-account-edit needs="MOD-09 edit"}

1. Ouvrez le compte dans [Master Data · Treasury](/master/treasury-accounts).
2. Appuyez sur **Edit** (« Modifier ») en haut de sa page. Le même formulaire s'ouvre, déjà rempli.
3. Modifiez ce qu'il faut et appuyez sur **Save Changes** (« Enregistrer les modifications »).

À savoir :

- **Category** (« Catégorie ») porte la mention **Permanent**. Un compte créé sans catégorie peut en
  recevoir une, une seule fois, ici.
- **Currency** (« Devise ») peut changer tant qu'aucun mouvement n'a eu lieu sur le compte. Ensuite, elle ne
  change plus : ouvrez un autre compte dans l'autre devise.
- Modifier l'**Opening Balance** (« Solde d'ouverture ») d'un compte qui a déjà des écritures demande un
  **Reason for the Change** (« Motif de la modification »), conservé avec la modification.
- Modifier la banque, le numéro de compte, l'IBAN, le code SWIFT ou le numéro Mobile Money d'un compte
  vérifié le repasse en **Unverified** (« Non vérifié ») : contrôlez les nouvelles informations et vérifiez-le
  de nouveau.
- Dans LIVE, une modification de ces informations bancaires affiche **Sent for approval** (« Envoyé pour
  approbation ») et attend sur la page jusqu'à la décision
  ([Les modifications de trésorerie soumises à approbation](#mdm-approvals)). Le reste s'applique aussitôt.

### Ajouter une catégorie {#mdm-category needs="MOD-09 create"}

Les catégories fournies suffisent à la plupart des entreprises. Ajoutez-en une quand vous voulez un groupe
à part avec son propre compte de regroupement, par exemple pour un second opérateur Mobile Money.

1. Appuyez sur **New Category** (« Nouvelle catégorie ») dans [Master Data · Treasury](/master/treasury-accounts).
2. Donnez-lui un **Code** et un **Label** (« Libellé »), choisissez son **Kind** (« Type » : banque, caisse ou
   Mobile Money) et son **Heading Account** (« Compte de regroupement »), le compte sous lequel ses comptes
   sont créés, puis cochez ce que ses comptes doivent porter : les informations bancaires, les informations
   Mobile Money, ou un dépositaire qui répond de l'argent.
3. Appuyez sur **Create Category** (« Créer la catégorie »).

Pour modifier ou retirer une catégorie ajoutée par votre entreprise, appuyez sur sa pastille, puis sur
**Category Actions** (« Actions sur la catégorie »), le ⋮ à côté : **Edit Category** (« Modifier la
catégorie ») ou **Deactivate Category** (« Désactiver la catégorie »). Les catégories fournies ne peuvent pas
être modifiées.

#### Messages que vous pouvez voir

| Message | Ce que cela veut dire | Ce qu'il faut faire |
|---|---|---|
| Treasury account created (« Compte de trésorerie créé »), Treasury account updated (« Compte de trésorerie mis à jour ») | C'est enregistré | Rien |
| Saved. The bank details were sent for approval. (« Enregistré. Les coordonnées bancaires ont été envoyées pour approbation. ») | Le reste est enregistré ; les informations bancaires attendent votre approbateur (LIVE seulement) | Rien : vous êtes prévenu de la décision |
| Fill in MoMo Network first. (« Renseignez d'abord : Réseau MoMo. »), par exemple | Une information obligatoire est vide | Remplissez ce qu'il cite |
| The category of this account is fixed once it is set. (« La catégorie de ce compte ne change plus une fois choisie. ») | Le compte a déjà une catégorie | Ajoutez plutôt un nouveau compte dans la bonne catégorie |
| Pick a category of the same kind as this account (Bank). (« Choisissez une catégorie du même type que ce compte (banque). ») | Un compte bancaire ne peut pas devenir une caisse | Choisissez une catégorie de son type |
| Money has already moved on this account in XAF, so its currency can no longer change. Open another account in EUR. (« Ce compte a déjà des mouvements en XAF, sa devise ne peut donc plus changer. Ouvrez un autre compte en EUR. »), par exemple | Le compte a déjà des écritures, dans la devise choisie à son ouverture | [Ajoutez un compte](#mdm-account-new) dans l'autre devise |

#### Voir aussi

- [Entités juridiques](#mdp-entities)
- [Control · Approval Chains](/control/approval-chains)

## La page d'un compte de trésorerie {#mdm-account-page screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

La page d'un compte dit ce qu'il contient et ce qu'il attend.

![La page d'un compte de trésorerie](shot:mdm-account-page)

| Partie | Ce qu'elle affiche |
|---|---|
| Le haut | Son libellé, **Primary** (« Principal »), **Verified** (« Vérifié ») ou **Unverified** (« Non vérifié »), **Active** (« Actif ») ou **Inactive** (« Inactif »), sa catégorie et son compte comptable |
| **Edit** (« Modifier »), **Verify** (« Vérifier »), le ⋮ | Modifier ses informations, le vérifier, et **Account Actions** (« Actions sur le compte ») ([Les actions sur le compte](#mdm-account-actions)) |
| Les chiffres | **Balance** (« Solde »), **Opening Balance** (« Solde d'ouverture »), **Debits Posted** (« Débits comptabilisés »), **Credits Posted** (« Crédits comptabilisés »), **Net This Month** (« Net du mois »), **Net This Year** (« Net de l'année »), et le nombre de lignes de relevé pas encore rapprochées. Appuyez sur l'un d'eux pour voir les lignes qui le composent |
| **Readiness** (« Configuration ») | Ce qui manque encore pour que le compte soit complet, par exemple un IBAN ou le courrier de la banque. Disparaît quand il ne manque plus rien |

Ses sections :

| Section | Ce qu'elle contient |
|---|---|
| **Overview** (« Vue d'ensemble ») | Ses informations bancaires ou Mobile Money, ses derniers mouvements et qui l'a vérifié. **Record Details** (« Détails de la fiche »), pour la personne qui peut approuver, dit qui l'a créé et modifié en dernier |
| **Statement** (« Relevé ») | Les dernières écritures passées sur le compte, avec **Posted** (« Comptabilisée »), **Draft** (« Brouillon ») ou **Reversed** (« Extournée ») sur chacune |
| **Reconciliation** (« Rapprochement ») | Les relevés importés et rapprochés de la comptabilité, ou pour une caisse, les comptages, à consulter. Le travail lui-même se fait dans la trésorerie ([Rapprochements et comptages de caisse](#mdm-reconciliation)) |
| **Ledger Account** (« Compte comptable ») | Son compte comptable et le compte de regroupement sous lequel il se trouve |
| **Signatories** (« Signataires ») | Qui peut signer sur le compte, et la lettre d'habilitation ([Les signataires](#mdm-signatories)) |
| **Documents** | Les pièces de la banque : le RIB, le mandat, la lettre d'ouverture ([Les documents](#mdm-documents)) |
| **Timeline** (« Historique des modifications ») | Chaque modification du compte, qui l'a faite et quand |

[Vidéo : la page d'un compte et ses chiffres](video:mdm1-treasury-currencies-tax@00:52)

### Les signataires {#mdm-signatories needs="MOD-09 edit"}

![Les signataires d'un compte](shot:mdm-signatories)

1. Ouvrez le compte et appuyez sur **Signatories** (« Signataires »).
2. Appuyez sur **Add Signatory** (« Ajouter un signataire »). Saisissez le **Full Name** (« Nom complet »), sa
   **Role or Title** (« Fonction ou titre »), son **Email** (« E-mail ») et son **Phone** (« Téléphone »).
3. Choisissez le **Signatory Type** (« Type de signataire ») (**Primary Signatory**, « Signataire principal », ou
   **Joint Signatory**, « Signataire conjoint ») et la **Signing Rule** (« Règle de signature ») (**Single Signature**, « Signature
   unique », ou **Joint Signature Required**, « Signature conjointe requise »). Le **Spending Limit** est le
   montant maximum qu'il peut signer ; laissez-le vide pour aucune limite.
4. Indiquez **Effective From** (« En vigueur à partir du »), et **Effective To** (« En vigueur jusqu'au ») si
   son mandat prend fin, puis appuyez sur **Save Signatory** (« Enregistrer le signataire »).

**Edit** (« Modifier ») sur une ligne la modifie, et **Remove** (« Retirer ») la retire après confirmation.

**Authorisation Letter** (« Lettre d'habilitation ») demande qui signe pour l'entreprise (**Signed for the
Company By**, « Signé pour l'entreprise par », facultatif). Appuyez sur **Generate Letter** (« Générer la
lettre ») : la lettre pour la banque qui liste les signataires actifs est rédigée et s'ouvre. Elle attend l'approbateur de *Bank Letters* dans
[Control · Approval Chains](/control/approval-chains), qui la signe en l'approuvant. Elle reçoit alors son numéro
et est rangée dans **Documents**. D'ici là, **Signatories** (« Signataires ») et **Documents** affichent **Bank
Letter Waiting for Approval** (« Lettre à la banque en attente d'approbation »), avec **Open Letter** (« Ouvrir la
lettre »).

[Vidéo : les signataires d'un compte](video:mdm1-treasury-currencies-tax@01:12)

### Les documents {#mdm-documents needs="MOD-09 edit"}

1. Ouvrez le compte et appuyez sur **Documents**, puis sur **Attach Document** (« Joindre un document »).
2. Choisissez le **Document Type** (« Type de document »), par exemple le RIB ou la lettre d'ouverture,
   indiquez son **Title** (« Titre »), son **Document Number** (« Numéro du document »), son **Issue Date** (« Date d'émission ») et
   son **Expiry Date** (« Date d'expiration »), et choisissez le scan.
3. Appuyez sur **Attach Document**. Un aperçu s'affiche pendant l'envoi, avec le pourcentage jusqu'à la fin.

Appuyez sur **Verify** (« Vérifier ») sur une ligne une fois le scan contrôlé par rapport à l'original.
**Remove** (« Retirer ») demande d'abord confirmation ; le fichier attend ensuite dans la
[Corbeille de la bibliothèque](/library/trash), d'où il peut être restauré.

[Vidéo : les papiers d'un compte](video:mdm1-treasury-currencies-tax@01:27)

### Rapprochements et comptages de caisse {#mdm-reconciliation needs="MOD-83 edit"}

**Reconciliation** (« Rapprochement ») compare ce que dit la banque avec ce que dit la comptabilité. Il se fait dans
[Trésorerie · Rapprochement](/treasury/reconciliation), qui liste ce que chaque compte attend : des lignes
de relevé à rapprocher, des comptages à attester ou à approuver, des rapprochements à signer. Appuyez sur un
compte pour y travailler. Sur la page du compte, la section **Reconciliation** garde les mêmes relevés,
rapprochements et comptages à consulter, et **Reconcile in Treasury** (« Rapprocher dans Trésorerie »)
ouvre le compte là-bas.

- Pour un compte bancaire ou Mobile Money, **Import a Statement** (« Importer un relevé ») : déposez l'export
  de votre banque ou de votre portail Mobile Money (CSV, Excel, PDF, camt.053 ou MT940). Rien n'est importé
  tant que vous n'avez pas accepté l'aperçu. Praxis propose ensuite un rapprochement pour chaque ligne et dit
  pourquoi. **Build Reconciliation** (« Établir le rapprochement ») prépare le **Reconciliation Statement**
  (« État de rapprochement ») que demande un auditeur, qui ne peut pas être approuvé tant qu'un écart reste
  inexpliqué.
- Une ligne du relevé que rien n'explique en comptabilité est l'une de deux choses. Une entrée d'argent, comme
  des intérêts : **Propose Draft Entry** (« Proposer une écriture »). Une sortie d'argent, comme des
  frais bancaires ou un prélèvement : **Record as Payment** (« Enregistrer comme paiement »). L'argent ne sort
  de la comptabilité que par une demande de décaissement : celle-ci est créée déjà payée, datée du relevé, pour
  approbation par la finance.
- Pour une caisse, personne n'émet de relevé : vous faites **Count the Cash** (« Compter la caisse ») en
  saisissant le nombre de billets et de pièces de chaque valeur, nommez un **Witness** (« Témoin ») si
  quelqu'un a assisté au comptage, expliquez un éventuel écart, puis appuyez sur **Record This Count**
  (« Enregistrer ce comptage »).
- Quand un comptage est approuvé, l'écart est réglé en comptabilité. Une caisse inférieure aux livres sort
  par une demande de décaissement, déjà payée et datée du comptage, pour approbation par la finance, et
  **Shortfall Payment Request** (« Demande de décaissement du manquant ») sur le comptage l'ouvre. Une caisse
  supérieure aux livres est comptabilisée en produit sur la caisse.
- La personne qui approuve un rapprochement ou un comptage le signe : Praxis lui demande de confirmer que c'est
  bien elle, avec une empreinte, un visage ou un mot de passe.

## Les actions sur le compte {#mdm-account-actions screen=/master/treasury-accounts needs="MOD-09 edit"}

**Edit** (« Modifier ») reste en haut de la page, ainsi que **Verify** (« Vérifier ») tant que le compte n'est
pas vérifié. Tout le reste se trouve dans le ⋮, **Account Actions** (« Actions sur le compte »). Il ne
propose que ce qui s'applique au compte à ce moment-là, et chaque action demande confirmation.

![Le menu Account Actions](shot:mdm-account-actions)

| Action | Ce qu'elle fait | Proposée quand |
|---|---|---|
| **Verify** (en haut) | Enregistre que ses informations ont été contrôlées par rapport au courrier de la banque | Il n'est pas vérifié |
| **Set as Primary** (« Définir comme principal ») | En fait le compte par défaut de sa catégorie pour les paiements et les encaissements | Il est actif et n'est pas déjà principal |
| **Mark Unverified** (« Marquer non vérifié ») | Retire la vérification, par exemple quand la banque change quelque chose | Il est vérifié |
| **Activate** (« Activer ») | Le propose de nouveau dans les listes et permet de nouveau des écritures sur son compte comptable | Il est inactif |
| **Deactivate** (« Désactiver ») | Le retire des listes ; son compte comptable ne reçoit plus d'écritures. Son historique reste | Il est actif |

[Vidéo : le menu Account Actions](video:mdm1-treasury-currencies-tax@02:40)

### Vérifier un compte {#mdm-verify needs="MOD-09 edit"}

1. Contrôlez les informations de **Overview** (« Vue d'ensemble ») par rapport au courrier de la banque ou
   au RIB.
2. Appuyez sur **Verify** (« Vérifier ») et confirmez.

**Verify** reste indisponible tant qu'il manque une information nécessaire : un compte bancaire a besoin de
sa banque, de son numéro de compte, et de son IBAN ou de son code SWIFT ; un portefeuille, de son réseau et
de son numéro ; une caisse de menues dépenses, de son dépositaire et de son montant maximum. Le ⓘ à côté dit
laquelle, et **Edit** (« Modifier ») permet de la saisir.

[Vidéo : vérifier un portefeuille](video:mdm1-treasury-currencies-tax@02:22)

### Désactiver le compte principal {#mdm-deactivate needs="MOD-09 edit"}

Un compte principal désigne d'abord son successeur.

1. Appuyez sur le ⋮, puis sur **Deactivate** (« Désactiver »).
2. Choisissez le compte actif de la même catégorie qui devient principal, ou aucun.
3. Appuyez sur **Deactivate Account** (« Désactiver le compte »).

Dans TEST, cela s'applique aussitôt. Dans LIVE, **Verify** (« Vérifier »), **Set as Primary** (« Définir comme principal ») et **Deactivate** affichent
**Sent for approval** (« Envoyé pour approbation ») et attendent votre approbateur.

[Vidéo : désactiver le compte principal](video:mdm1-treasury-currencies-tax@02:55)

#### Messages que vous pouvez voir

| Message | Ce que cela veut dire | Ce qu'il faut faire |
|---|---|---|
| Sent for approval (« Envoyé pour approbation ») | L'action attend votre approbateur (LIVE seulement) | Rien : vous êtes prévenu de la décision |
| Fill in IBAN or SWIFT / BIC first, using Edit. (« Complétez d'abord avec “Modifier” : IBAN ou SWIFT / BIC. »), par exemple | **Verify** (« Vérifier ») a besoin de ces informations | Appuyez sur **Edit** (« Modifier ») et ajoutez-les |
| An inactive account cannot be the primary account. Activate it first. (« Un compte inactif ne peut pas être le compte principal. Activez-le d'abord. ») | Le compte est inactif | Appuyez sur **Activate** (« Activer »), puis sur **Set as Primary** (« Définir comme principal ») |
| The new primary account must be another active account in the same category. (« Le nouveau compte principal doit être un autre compte actif de la même catégorie. ») | Le successeur choisi ne peut pas prendre le relais | Choisissez-en un autre, ou aucun |
| Add at least one active signatory before generating the authorisation letter. (« Ajoutez au moins un signataire actif avant de créer la lettre d'habilitation. ») | **Authorisation Letter** (« Lettre d'habilitation ») a besoin d'un signataire | Appuyez d'abord sur **Add Signatory** (« Ajouter un signataire ») |
| Letter sent for approval (« Lettre envoyée pour approbation ») | La lettre à la banque attend son approbateur | Rien : vous êtes prévenu quand elle est tranchée |
| Bank Letter Not Approved (« Lettre à la banque non approuvée ») | Son approbateur a refusé la lettre | Appuyez sur **Open Letter** (« Ouvrir la lettre ») pour lire pourquoi, puis rédigez-en une nouvelle |

## Les modifications de trésorerie soumises à approbation {#mdm-approvals screen=/master/treasury-accounts needs="MOD-09 edit or MOD-55 view"}

Dans LIVE, une modification importante d'un compte de trésorerie n'est pas faite par la personne qui la
demande. Elle attend l'approbateur de votre entreprise. Dans TEST, rien n'attend.

| Ce qui attend une approbation dans LIVE |
|---|
| **Verify** (« Vérifier »), **Set as Primary** (« Définir comme principal ») et **Deactivate** (« Désactiver ») |
| Une modification de la banque, du numéro de compte, de l'IBAN, du code SWIFT, ou du réseau ou du numéro Mobile Money |

Celui qui approuve est le circuit *Treasury account change approval* de votre entreprise, dans
[Control · Approval Chains](/control/approval-chains). Il commence par une étape, le CEO, et votre entreprise
peut le modifier à cet endroit.

![Un Verify en attente sur un compte de trésorerie](shot:mdm-pending-change)

1. Quand vous demandez l'une de ces modifications, l'écran affiche **Sent for approval** (« Envoyé pour
   approbation »). La modification s'affiche en haut du compte sous **Changes Waiting for Approval**
   (« Modifications en attente d'approbation »), avec qui l'a demandée et qui en décide. L'action n'est plus
   proposée tant qu'elle attend.
2. Votre approbateur est prévenu. Il la voit sur le compte et dans [Control · Approvals](/control/approvals).
3. Il appuie sur **Approve** (« Approuver »), ou sur **Reject** (« Rejeter ») en donnant le motif. La
   modification s'applique, ou non, et vous êtes prévenu.

Vous n'approuvez jamais votre propre modification. Cela fonctionne comme pour les clients et les fournisseurs
([Les modifications soumises à approbation](#mdp-approvals)).

[Vidéo : une vérification approuvée en LIVE](video:mdm1-treasury-currencies-tax@03:12)

## Devises {#mdm-currencies screen=/master/currencies needs="MOD-08 view"}

Currencies liste les devises qu'utilise votre entreprise, avec la page de la devise choisie à côté de la
liste. L'une d'elles est votre devise de base, marquée **Base** : chaque montant de la comptabilité est tenu dans cette
devise, et chaque autre devise a un taux de change par rapport à elle.

![La liste Currencies et la page d'une devise](shot:mdm-currencies)

| Partie | Ce qu'elle affiche |
|---|---|
| La ligne de synchronisation | Quand les taux de change ont été récupérés pour la dernière fois, et ce qui s'est mal passé |
| **Sync Now** (« Synchroniser maintenant ») | Récupère aussitôt les taux du jour |
| **Add Currency** (« Ajouter une devise ») | Ajoute une devise de la liste mondiale ([Ajouter une devise](#mdm-currency-add)) |
| **Sort by** (« Trier par ») | Trie la liste par code ou par dernière modification |
| La liste | Chaque devise, avec **Base**, **Fixed** (« Fixe ») pour un taux fixé par traité, **Inactive** (« Inactive »), et **Most Used** (« La plus utilisée ») |
| La page | Son format, les pays qui l'utilisent, son **Rate History** (« Historique des taux »), où elle est utilisée, sa synchronisation et ses taux saisis à la main |

Un lien vers une devise depuis Ctrl+K ouvre cet écran sur elle.

[Vidéo : la liste des devises et la synchronisation](video:mdm1-treasury-currencies-tax@03:52)

### Ajouter une devise {#mdm-currency-add needs="MOD-08 edit"}

1. Appuyez sur **Add Currency** (« Ajouter une devise ») dans [Master Data · Currencies](/master/currencies).
2. Choisissez la **Currency** (« Devise ») dans la liste mondiale. Son **Name** (« Nom »), son **Symbol**
   (« Symbole ») et ses **Decimals** (« Décimales ») se remplissent ; modifiez-les si vous les écrivez
   autrement. **Preview** (« Aperçu ») montre l'affichage d'un montant.
3. Appuyez sur **Add Currency**.

**Decimals** fixe aussi l'arrondi des montants. Le franc CFA n'a pas de décimale : une facture, un paiement
et leurs écritures en comptabilité sont en francs entiers ; l'euro et le dollar gardent leurs centimes. Ce
réglage porte la mention **Permanent** dès que la devise est utilisée quelque part : le changer changerait
chaque montant déjà enregistré.

### Les taux de change {#mdm-currency-rates needs="MOD-08 edit"}

Chaque nuit, et chaque fois que quelqu'un appuie sur **Sync Now** (« Synchroniser maintenant »), Praxis
récupère les taux du jour de chaque devise active auprès du fournisseur de taux. Votre administrateur garde la
clé du fournisseur dans **Settings** (« Paramètres »), en haut de l'écran.

![Les taux de change d'une devise](shot:mdm-currency-rates)

**Rate in Force** (« Taux en vigueur ») est le taux qu'utilise un document daté d'aujourd'hui, et le tableau
en dessous donne chaque taux précédent, avec sa provenance. Un document utilise toujours le dernier taux
connu à sa propre date ou avant.

Un paiement, un reçu ou une avance dans une autre devise est inscrit dans la comptabilité dans votre devise de
base, au taux de son jour. Sans taux à cette date ou avant, il peut être préparé, mais ni approuvé, ni payé,
ni comptabilisé : le message cite la devise et le jour, et vous ajoutez le taux ici.

Pour utiliser votre propre taux, par exemple celui que votre banque vous a donné :

1. Ouvrez la devise et appuyez sur **Set Rate** (« Saisir le taux »).
2. Saisissez le **Rate** (« Taux ») par rapport à votre devise de base et le jour auquel il s'applique,
   **As Of** (« Date du taux »).
3. Appuyez sur **Save Rate** (« Enregistrer le taux »). **Manual Rate Stands** (« Taux manuel en vigueur »)
   s'affiche sur la devise : la synchronisation de nuit ne l'écrase pas.

**Follow the Feed Again** (« Revenir au flux quotidien ») libère votre taux, et la synchronisation suivante
reprend la main. Le taux de l'euro par rapport au franc CFA est une **Fixed Parity** (« Parité fixe »), fixée
par traité : il n'est jamais synchronisé et ne peut pas être saisi à la main.

[Vidéo : saisir un taux à la main puis le libérer](video:mdm1-treasury-currencies-tax@04:14)

### Définir la devise de base {#mdm-base needs="MOD-08 edit"}

Une entreprise choisit sa devise de base à son démarrage, avant toute écriture. **Set as Base** (« Définir
comme base ») n'est proposé que jusqu'à la première écriture comptabilisée ; ensuite, la page de la devise
dit pourquoi il ne l'est plus. Il demande d'abord confirmation, car chaque montant se lit alors dans la
nouvelle base.

### Désactiver ou supprimer une devise {#mdm-currency-remove needs="MOD-08 edit"}

**Deactivate** (« Désactiver ») ne propose plus la devise sur les nouveaux documents ; ce qui l'utilise déjà
ne change pas. **Delete** (« Supprimer ») n'est proposé que pour une devise que rien n'utilise encore, et
demande d'abord confirmation.

#### Messages que vous pouvez voir

| Message | Ce que cela veut dire | Ce qu'il faut faire |
|---|---|---|
| The exchange-rate provider refused the key. Check it under Settings. (« Le fournisseur de taux de change a refusé la clé. Vérifiez-la dans “Paramètres”. ») | La clé enregistrée pour le fournisseur est fausse ou expirée | Demandez à votre administrateur de la saisir de nouveau dans **Settings** (« Paramètres ») |
| No exchange-rate key is set. Add one under Settings to sync rates automatically. (« Aucune clé de taux de change n'est définie. Ajoutez-en une dans “Paramètres” pour synchroniser les taux automatiquement. ») | Aucune clé n'a jamais été enregistrée | Demandez à votre administrateur d'en ajouter une |
| The exchange-rate provider could not be reached. Try again in a few minutes. (« Le fournisseur de taux de change n'a pas pu être joint. Réessayez dans quelques minutes. ») | Le fournisseur n'a pas répondu | Appuyez plus tard sur **Sync Now** (« Synchroniser maintenant ») |
| There is no USD rate for 15/12/2026. Add it in Master Data › Currencies first. (« Aucun taux USD n'est enregistré pour le 15/12/2026. Ajoutez-le d'abord dans Données de base › Devises. »), par exemple | Un montant dans cette devise n'a aucun taux à cette date ou avant | Ouvrez la devise et appuyez sur **Set Rate** (« Saisir le taux »), ou appuyez sur **Sync Now** (« Synchroniser maintenant »), puis recommencez |
| The base currency cannot change once journal entries are posted. (« La devise de base ne peut plus changer une fois que des écritures sont comptabilisées. ») | Des écritures existent déjà dans la devise de base | Rien : la base reste |
| The decimals cannot change once the currency is used: every stored amount is read with them. (« Le nombre de décimales ne peut plus changer une fois la devise utilisée : il sert à lire tous les montants enregistrés. ») | **Decimals** (« Décimales ») est permanent | Rien |
| The base currency cannot be deactivated. Set another base first. (« La devise de base ne peut pas être désactivée. Définissez d'abord une autre devise de base. ») | C'est la devise de base | Rien, sauf si votre entreprise est encore en démarrage |

## Taxes et taux {#mdm-tax screen=/master/tax-jurisdictions needs="MOD-07 view"}

Tax liste vos pays d'imposition, avec la page du pays choisi à côté de
la liste. Un pays d'imposition range ses codes de taxe par familles : **VAT (TVA)** (« TVA »), **Withholding**
(« Retenue à la source »), **Corporate Tax (IS)** (« Impôt sur les sociétés (IS) »), **Payroll & Social**
(« Paie & social ») et **Other Taxes** (« Autres taxes »). Chaque facture, achat et bulletin de paie
comptabilise sa taxe avec l'un de ces codes, au taux en vigueur à sa date.

![L'écran Tax](shot:mdm-tax)

| Partie | Ce qu'elle affiche |
|---|---|
| **Sort by** (« Trier par ») | Au-dessus de la liste : la trie par pays, par nom ou par dernière modification |
| **Overview** (« Vue d'ensemble ») | Chaque code, sa famille, son **Current Rate** (« Taux actuel »), ce à quoi il s'applique, **Applies To** (« S'applique à »), les comptes sur lesquels il est imputé, **Posts (Debit → Credit)** (« Imputation (débit → crédit) »), et le jour où il est entré en vigueur |
| Les onglets de famille | Les codes d'une famille, chacun avec **Amend Rate** (« Modifier le taux ») et son **Version History** (« Historique des versions ») |
| Les chiffres | Le nombre de codes, les taux de TVA normale et d'impôt sur les sociétés, et le nombre de codes de retenue et de paie |

Un taux ne s'écrase jamais. Un nouveau taux est une nouvelle version à partir du jour où il s'applique, et
chaque jour précédent garde l'ancien. Comment en saisir un pour une nouvelle loi de finances, et ce qui
arrive à la paie, est expliqué dans [Mettre à jour les taux pour une nouvelle loi de finances](#rates-enter).

[Vidéo : l'écran Tax et ses familles](video:mdm1-treasury-currencies-tax@04:56)

### Ajouter un code de taxe {#mdm-tax-code needs="MOD-07 create"}

Ajoutez un code pour une taxe que votre entreprise ne collectait pas jusque-là, par exemple une nouvelle
redevance.

1. Ouvrez le pays d'imposition dans [Master Data · Tax](/master/tax-jurisdictions) et appuyez sur **Add Code**
   (« Ajouter un code »). ![Le formulaire Add Tax Code](shot:mdm-tax-code)
2. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir |
   |---|---|
   | **Code** | Un nom court que votre comptable reconnaîtra, par exemple `TVA_STD` |
   | **Kind** (« Type ») | Sa famille |
   | **Rate %** (« Taux % ») | Le taux. Une taxe de paie calculée par tranches ou plafonnée a plutôt son barème en dessous |
   | **Applies To** (« S'applique à ») | Ce sur quoi elle porte, choisi dans la liste, par exemple Sales ou Salaries |
   | **Base Rule** (« Base de calcul ») | Le montant sur lequel elle est calculée, choisi dans la liste |
   | **Legal Reference** (« Référence légale ») | L'article ou la loi de finances dont elle vient |
   | **Debit Account** (« Compte débité »), **Credit Account** (« Compte crédité ») | Les deux comptes comptables sur lesquels elle est imputée. Les deux sont obligatoires |
   | **Effective From** (« En vigueur à partir du »), **Effective To** (« En vigueur jusqu'au ») | Les jours où elle s'applique. Laissez **Effective To** vide pour aucune fin |
   | **Recoverable** (« Récupérable ») | Cochez-le pour une TVA déductible que l'entreprise peut récupérer |

3. Appuyez sur **Add Code**.

[Vidéo : le formulaire Add Tax Code](video:mdm1-treasury-currencies-tax@05:28)

### Ajouter ou modifier un pays d'imposition {#mdm-jurisdiction needs="MOD-07 create"}

1. Appuyez sur **New Jurisdiction** (« Nouveau pays d'imposition »), choisissez le **Country** (« Pays ») et la
   **Currency** (« Devise »), donnez-lui un **Name** (« Nom »), puis appuyez sur **Create Jurisdiction**
   (« Créer le pays d'imposition »).
2. Pour changer plus tard son nom ou sa devise, appuyez sur **Edit** (« Modifier ») sur sa page.

Un pays d'imposition qui a des codes de taxe reste actif : sa page le dit à la place de **Deactivate**
(« Désactiver »). Un pays d'imposition sans code peut être désactivé, après confirmation.

#### Messages que vous pouvez voir

| Message | Ce que cela veut dire | Ce qu'il faut faire |
|---|---|---|
| Choose both the account the tax code debits and the account it credits. A code mapped on one side only posts nowhere. (« Choisissez le compte débité et le compte crédité par le code de taxe. Un code qui n'a que l'un des deux n'est imputé nulle part. ») | L'un des deux comptes est vide | Choisissez les deux |
| Both accounts must be postable accounts of the chart of accounts. A heading such as 44 or 52 cannot be posted to. (« Les deux comptes doivent être des comptes imputables du plan comptable. Rien ne peut être imputé à un compte de regroupement comme 44 ou 52. ») | Un compte choisi est un compte de regroupement | Choisissez un compte en dessous |
| Choose what the tax code applies to from the list. (« Choisissez dans la liste ce à quoi le code de taxe s'applique. ») | **Applies To** (« S'applique à ») est vide ou inconnu | Choisissez dans la liste |
| The rate must be between 0 and 100. (« Le taux doit être compris entre 0 et 100. ») | **Rate %** (« Taux % ») est hors limites | Corrigez-le |
| This tax code needs a rate or a scale. (« Ce code de taxe doit avoir un taux ou un barème. ») | Ni l'un ni l'autre n'est rempli | Saisissez le taux, ou ouvrez le barème |

#### Voir aussi

- [Mettre à jour les taux pour une nouvelle loi de finances](#rates-where)

```legend mdm-treasury
1: Ajoute une catégorie à vous
2: Trouve un compte
3: Ajoute un compte
4: Tout ce que vous pouvez faire d'autre sur ce compte
```

```legend mdm-treasury-phone
1: Trouve un compte
```

```legend mdm-account-new
1: Décide des informations demandées ; permanente
2: Dit ce qui manque tant que le compte ne peut pas être créé
```

```legend mdm-account-page
1: Contrôlez ses informations, puis vérifiez-le
2: Ce qui manque encore
3: Appuyez sur un chiffre pour voir les lignes qui le composent
```

```legend mdm-signatories
1: Ajoute une personne habilitée à signer
2: La lettre pour la banque
```

```legend mdm-account-actions
1: En fait le compte par défaut de sa catégorie
2: Le met hors service, après confirmation
```

```legend mdm-pending-change
1: Ce qui attend, qui l'a demandé et qui en décide
2: Applique la modification
3: La refuse, avec le motif
```

```legend mdm-currencies
1: Récupère les taux du jour
2: Ajoute une devise de la liste mondiale
3: Ne la propose plus sur les nouveaux documents
```

```legend mdm-currency-rates
1: Le taux qu'utilisent les documents aujourd'hui
2: Utiliser plutôt votre propre taux
```

```legend mdm-tax
1: Ajoute un pays
2: Ajoute un code de taxe
3: Pourquoi il n'y a pas de Deactivate
```

```legend mdm-tax-code
1: Choisi dans la liste que lit la comptabilité
2: Les deux comptes sont obligatoires
```
