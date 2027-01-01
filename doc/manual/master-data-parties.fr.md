---
title: Données de base · Clients, fournisseurs et entités juridiques
summary: Ajouter et tenir à jour vos clients, vos fournisseurs et vos propres sociétés : leurs documents, contacts, banques et conditions, leur activation, l'import d'une liste et les modifications soumises à approbation.
---

Trois registres ouvrent Master Data : les sociétés que vous facturez (**Clients**), celles auprès desquelles
vous achetez (**Suppliers**, « Fournisseurs ») et vos propres sociétés (**Corporate Entities**, « Entités
juridiques »). Chaque dossier d'opérations, devis, facture et bon de commande se rattache à l'une
d'elles. Les commerciaux et les opérationnels ajoutent un client ; la finance et la comptabilité ajoutent un
fournisseur et tiennent les banques et les conditions ; un administrateur tient vos propres sociétés.

Un client ou un fournisseur commence en **Draft** (« Brouillon ») et passe à **Active** (« Actif ») une fois ses documents fournis. Ceux d'un
client doivent aussi être vérifiés et encore valables. Dans LIVE, les modifications importantes (son statut, sa raison sociale, son plafond de crédit, un compte bancaire,
un numéro fiscal) attendent qu'une personne les approuve. Dans TEST, tout s'applique aussitôt : vous pouvez
vous entraîner.

## Qui peut faire quoi {#mdp-access}

Ce que vous pouvez faire sur ces écrans dépend de votre rôle. Voici les rôles avec lesquels démarre une
nouvelle entreprise ; votre administrateur peut les modifier dans [Control · Roles](/control/roles).

| Rôle | Clients | Fournisseurs | Entités juridiques |
|---|---|---|---|
| Super Admin | Voir, ajouter, modifier, supprimer un brouillon | Voir, ajouter, modifier, supprimer un brouillon | Voir, ajouter, modifier, retirer |
| Finance | Voir, modifier | Voir, ajouter, modifier | Voir, ajouter, modifier |
| Accountant | Voir, modifier | Voir, ajouter, modifier, supprimer un brouillon | Voir, ajouter, modifier, retirer |
| Sales | Voir, ajouter, modifier | Voir | Voir |
| Operations, Management (« Comité de direction ») et les autres rôles | Voir | Voir | Voir |
| CEO | Tout | Tout | Tout |

Un bouton que vous ne pouvez pas utiliser n'est pas affiché. Une personne qui peut seulement consulter un
registre voit la liste et chaque page, sans **New Client** (« Nouveau client »), sans **Edit** (« Modifier »)
et sans menu **Client Actions** (« Actions sur le client »).

Qui approuve (**approves**) une modification ne dépend pas d'un rôle ici. C'est le circuit d'approbation de
votre entreprise pour ce registre, dans [Control · Approval Chains](/control/approval-chains) : le CEO, tant
que votre entreprise ne le change pas ([Les modifications soumises à approbation](#mdp-approvals)).

Une étape revient à l'approbateur lui-même : **Verify** (« Vérifier ») sur la ligne d'un document
([Ajouter un document](#mdp-document-add)).

## Clients {#mdp-clients screen=/master/clients}

Clients liste toutes les sociétés que vous facturez, avec la page de celle qui est sélectionnée à côté de la
liste.

![La liste Clients et la page d'un client](shot:mdp-clients)

| Élément | Ce qu'il montre |
|---|---|
| Le champ de recherche | Trouve un client par son nom, sa raison sociale, son nom commercial, sa référence, son NIU ou son adresse e-mail, et par un code qu'il avait avant une renumérotation. Il cherche parmi tous les clients, pas seulement ceux qui sont affichés |
| **Sort by** (« Trier par ») | Trie la liste autrement, par exemple par dernière modification |
| La liste | Tous les clients, par nom, avec leur statut : Draft, Active, Suspended, Deactivated ou Archived. En gris, le jour de leur dernière modification. Au-delà d'une page de clients, la pagination se trouve en bas |
| **New Client** (« Nouveau client ») | Ouvre le formulaire pour ajouter un client ([Ajouter un client](#mdp-client-new)) |
| La roue dentée | Ouvre **Master Data Settings** (« Paramètres des données de base ») ([Paramètres de Master Data](#mdp-settings)) |
| Le ⋮ à côté de la roue dentée | Contient **To Review** (« À vérifier ») avec le nombre en attente ([Les demandes d'ouverture de compte](#mdp-applications)), **Import** (« Importer ») ([Importer des clients ou des fournisseurs](#mdp-import)) et **Account Opening Form** (« Fiche d'ouverture de compte ») ([La fiche d'ouverture de compte](#mdp-account-opening)) |
| La page | La page du client sélectionné ([La page d'un client ou d'un fournisseur](#mdp-party-360)) |

Un lien vers un client depuis un autre endroit, par exemple Ctrl+K, une notification ou une approbation, ouvre cet
écran sur ce client, même s'il ne figure pas sur la page de la liste que vous voyez.

Sur un téléphone, la liste occupe tout l'écran. Appuyez sur un client pour ouvrir sa page, puis sur retour
pour revenir à la liste.

### Trouver un client {#mdp-client-find}

1. Ouvrez [Master Data · Clients](/master/clients).
2. Tapez dans le champ de recherche une partie du nom, la référence, par exemple `SBX-CL-0001`, le NIU ou
   l'adresse e-mail.
3. Appuyez sur le client dans la liste. Sa page s'ouvre à côté de la liste.

Vous pouvez aussi utiliser Ctrl+K depuis n'importe où et taper le nom du client.

[Vidéo : trouver un client](video:mdp1-clients-and-suppliers@01:21)

### Ajouter un client {#mdp-client-new needs="MOD-03 create"}

1. Ouvrez [Master Data · Clients](/master/clients).
2. Appuyez sur **New Client** (« Nouveau client »). ![Le formulaire New Client](shot:mdp-client-new)
3. Remplissez le formulaire :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Country** (« Pays ») | Le pays où le client est immatriculé. Il détermine les immatriculations et les documents qui lui sont demandés | Oui |
   | **Legal Name** (« Raison sociale ») | Le nom inscrit sur son extrait du registre du commerce, par exemple *Société Anonyme des Brasseries Mont Fébé* | Oui |
   | **Trading Name** (« Nom commercial ») | Le nom sous lequel il exerce, s'il est différent | Non |
   | **Category** (« Catégorie ») | Le type de client, choisi dans votre liste, par exemple Shipper, Consignee, Business Partner ou Both | Non |
   | **Industry** (« Secteur d'activité »), **Website** (« Site web ») | Son activité et son site | Non |
   | NIU (Taxpayer Number) | Son numéro de contribuable, par exemple `M0100CL0001`. Cochez **No NIU** (« Sans NIU ») pour un client qui n'en a pas, par exemple une société étrangère | Selon vos paramètres |
   | RCCM (Trade Register) | Son numéro au registre du commerce | Non |
   | **Corporate Entity** (« Entité ») | Celle de vos sociétés qui le facture. Seules les sociétés actives sont proposées | Non |
   | **Contact Name** (« Nom du contact »), **Contact Email** (« E-mail du contact »), **Contact Phone** (« Téléphone du contact ») | La personne avec qui vous traitez. Elle devient son contact principal | Non |
   | **Address Line** (« Ligne d'adresse »), **City** (« Ville ») | Son adresse. Elle devient son adresse principale | Non |
   | **Account Manager** (« Chargé de clientèle ») | Le collègue qui s'en occupe. Il est prévenu en premier quand le client écrit, envoie un document ou demande un devis | Non |
   | **Also Notify** (« Autres personnes à prévenir ») | Des collègues prévenus eux aussi, avec le chargé de clientèle et le CEO. **Add a Person** (« Ajouter une personne ») en ajoute un | Non |
   | **Payment Terms (Days)** (« Délai de paiement (jours) ») | Le nombre de jours dont il dispose pour payer, par exemple `30` | Non |
   | Credit Limit | Le montant maximal qu'il peut vous devoir, dans la devise de votre entreprise | Non |
   | **Currency** (« Devise ») | La devise dans laquelle il est facturé quand un document ne la précise pas | Non |
   | **Billing Email** (« E-mail de facturation ») | L'adresse e-mail où sont envoyés les factures et les reçus | Non |
   | **Phone** (« Téléphone ») | Le numéro de la société elle-même. Le numéro d'un contact va avec ce contact | Oui |
   | **Language** (« Langue ») | Anglais ou français : la langue des documents, des liens de signature et des e-mails qu'il reçoit. Sans choix, ils sont en anglais | Non |
   | **Withholding Agent** (« Habilité à la retenue à la source ») | Cochez-le si le client pratique une retenue à la source sur ce qu'il vous paie | Non |

4. Appuyez sur **Create Client** (« Créer le client »). Le client est enregistré en **Draft** (« Brouillon ») et sa page
   s'ouvre. Sa liste **Required to Activate** (« Requis pour l'activation ») indique ce qui lui manque encore
   ([Activer un client ou un fournisseur](#mdp-activate)).

Un client qui accepte un devis en ligne est créé pour vous, à partir de ce qu'il a saisi sur le site. S'il
lui manque un champ exigé par votre société, il est tout de même enregistré en **Draft** pour que son
dossier d'opérations puisse s'ouvrir, et la Finance reçoit une notification qui nomme ce qu'il faut
compléter avant la première facture.

Votre entreprise peut rendre d'autres champs obligatoires dans [Master Data Settings](#mdp-settings). Un champ
obligatoire affiche un `*`.

Si un client avec le même nom, le même NIU ou la même adresse e-mail existe déjà, le formulaire affiche
**Possible duplicates** (« Doublons possibles ») avec les fiches qui se ressemblent. Ouvrez celle qui correspond à la même société
plutôt que de l'ajouter deux fois. **Continue anyway** (« Continuer quand même ») masque l'avertissement quand il s'agit d'une autre
société.

[Vidéo : ajouter un client](video:mdp1-clients-and-suppliers@01:38)

### Modifier les informations d'un client {#mdp-client-edit needs="MOD-03 edit"}

1. Ouvrez le client dans [Master Data · Clients](/master/clients).
2. Appuyez sur **Edit** (« Modifier ») en haut de sa page. Le même formulaire s'ouvre, déjà rempli.
3. Modifiez ce qu'il faut et appuyez sur **Save Changes** (« Enregistrer les modifications »).

Dans TEST, la modification s'applique aussitôt. Dans LIVE, une modification de la raison sociale ou du
plafond de crédit affiche **Sent for approval** (« Envoyé pour approbation ») et attend sur la page jusqu'à
ce qu'elle soit tranchée ([Les modifications soumises à approbation](#mdp-approvals)). Le reste s'applique
aussitôt.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Client created (« Client créé ») | Le client est enregistré en brouillon | Ajoutez ses documents, puis activez-le |
| Sent for approval (« Envoyé pour approbation ») | La modification attend l'approbateur de votre entreprise (LIVE seulement) | Rien : vous êtes prévenu quand elle est tranchée |
| Not an email address. (« Ce n'est pas une adresse e-mail. ») | Un champ d'e-mail ne contient pas une adresse | Corrigez-le |
| Enter the contact's name, or empty the email and the phone. (« Saisissez le nom du contact, ou videz l'e-mail et le téléphone. ») | L'e-mail ou le téléphone d'un contact a été saisi sans nom | Saisissez **Contact Name** (« Nom du contact »), ou videz les deux champs |
| Enter a whole number of days. (« Saisissez un nombre entier de jours. ») | **Payment Terms (Days)** (« Délai de paiement (jours) ») n'est pas un nombre entier | Saisissez un nombre, par exemple `30` |
| Cannot be negative. (« Ne peut pas être négatif. ») | Un montant est inférieur à zéro | Saisissez `0` ou plus |
| Use a 3-letter currency code. (« Utilisez un code devise à 3 lettres. ») | La devise n'est pas un code, par exemple `XAF` | Choisissez-en une dans la liste |

#### Voir aussi

- [La page d'un client ou d'un fournisseur](#mdp-party-360)
- [Importer des clients ou des fournisseurs](#mdp-import)

## La page d'un client ou d'un fournisseur {#mdp-party-360 screen=/master/clients}

La page d'un client, comme celle d'un fournisseur, rassemble tout ce qui le concerne : sa situation, son
argent, ses documents et ses interlocuteurs, et ses affaires en cours avec vous.

![La page d'un client](shot:mdp-client-page)

| Élément | Ce qu'il montre |
|---|---|
| Le nom | Sa raison sociale, avec sa référence et son NIU en dessous, par exemple *SBX-CL-0001 · NIU M0100CL0001* |
| La pastille de conformité | **OK**, **Warn** (« Avertissement »), **Escalated** (« Urgent »), **Onboarding** (« Intégration ») pendant la mise en place d'un brouillon, ou **Documents Missing** (« Documents manquants ») quand il manque un document à une fiche active |
| **Papers Not Checked Yet** (« Documents pas encore vérifiés ») | Un document obligatoire d'un client est enregistré et personne ne l'a vérifié. Appuyez dessus pour ouvrir **Documents** |
| La pastille de statut | Draft, Pending Review, Active, Suspended, Deactivated ou Archived |
| **Verified** (« Vérifié ») | Quelqu'un a contrôlé ses documents par rapport aux originaux ([Vérifier un client ou un fournisseur](#mdp-verify)) |
| AVL Approved | Un fournisseur de votre liste de fournisseurs agréés (fournisseurs seulement) |
| L'enveloppe | Rédige un e-mail à son intention, quand il a une adresse e-mail |
| **Edit** (« Modifier ») | Ouvre le formulaire de ses informations |
| Le ⋮ (**Client Actions** (« Actions sur le client ») ou **Supplier Actions** (« Actions sur le fournisseur »)) | Tout ce que vous pouvez faire d'autre sur cette fiche ([Les actions sur un client ou un fournisseur](#mdp-lifecycle)) |
| Les chiffres | Pour un client : **Outstanding** (« Reste dû »), **Overdue** (« En retard »), **Credit Available** (« Crédit disponible »), **YTD Revenue** (« Chiffre d'affaires de l'année ») et **Files in Progress** (« Dossiers en cours »). Pour un fournisseur : **Payables** (« Dettes fournisseurs »), **Overdue**, **YTD Spend** (« Dépenses de l'année ») et **Open POs** (« Bons de commande ouverts ») |

Sous les chiffres se trouvent ses onglets. Un nombre à côté d'un onglet indique combien d'éléments il
contient.

| Onglet | Ce qu'il contient |
|---|---|
| **Overview** (« Vue d'ensemble ») | Qui est prévenu à son sujet, sa conformité, sa balance âgée et, pour un fournisseur, sa fiche d'évaluation et ses conditions |
| **Documents** | Ses documents, leurs scans et si chacun est vérifié ([Documents et scans](#mdp-documents)) |
| **Contacts** | Les personnes avec qui vous traitez chez lui, avec **Message**, **Email** (« E-mail »), **Call** (« Appel ») et **WhatsApp** sur chacune. Un contact peut avoir sa propre **Language** (« Langue ») |
| **Signatories** (« Signataires ») | Qui peut signer pour le client ([Indiquer qui peut signer pour un client](#mdp-signatories)) (clients seulement) |
| **Addresses** (« Adresses ») | Ses adresses, la principale en premier |
| **Banks** (« Banques ») | Ses comptes bancaires et de mobile money. Un numéro de compte reste masqué jusqu'à ce qu'une personne de la finance l'affiche |
| **Registrations** (« Identifiants légaux ») | Ses numéros fiscaux et de registre du commerce, une ligne par type et par pays : NIU, RCCM et autres |
| **Owners** (« Bénéficiaires effectifs ») | Ses bénéficiaires effectifs |
| **Operations** (« Dossiers ») | Ses dossiers d'opérations, avec leur statut, leur jalon et leur valeur (clients seulement) |
| **Quote Requests** (« Demandes de devis ») | Toutes les demandes de devis qu'il a faites (clients seulement) |
| **Financial** (« Factures ») | Ses factures ou, pour un fournisseur, ses factures fournisseur, avec leur statut, leur échéance et leur total |
| **Portal** (« Accès portail ») | Qui, chez le client, peut se connecter à votre portail client, ce que vous lui avez demandé et les paiements qu'il a signalés. **Ask the Client** (« Demander au client ») demande un document ou une réponse, par e-mail et sur le portail à la fois (clients seulement, quand votre entreprise dispose du portail) |
| **Messages** | Ce que le client a écrit depuis le portail (clients seulement) |

Un onglet ou un chiffre d'un domaine que votre rôle ne peut pas ouvrir n'est pas affiché. Un commercial, par
exemple, ne voit ni l'onglet **Operations**, ni **Financial**, ni **Portal**, ni **Files in Progress**.

Dans **Contacts**, **Addresses**, **Banks**, **Registrations** et **Owners**, appuyez sur **+ Add** (« + Ajouter ») pour
ajouter une ligne. Chaque ligne propose **Edit**, **Set as Primary** (« Définir comme principal ») quand
c'est pertinent, et **Remove** (« Retirer »), qui demande d'abord confirmation.

[Vidéo : la page d'un client et ses onglets](video:mdp1-clients-and-suppliers@02:40)
[Vidéo : la page d'un client sur un téléphone](video:mdp1-clients-and-suppliers@04:05)

### L'onglet Overview {#mdp-overview}

| Carte | Ce qu'elle montre |
|---|---|
| **Account Manager** (« Chargé de clientèle ») | Le collègue qui s'occupe du client, avec **Assign** (« Attribuer »), ou **Change** (« Modifier ») et **Remove** (« Retirer ») une fois quelqu'un désigné. Tant que personne ne l'est, les messages du client vont à l'équipe de votre boîte de réception clients |
| **Also Notify** (« Autres personnes à prévenir ») | Des collègues prévenus eux aussi. **Add a Person** (« Ajouter une personne ») en ajoute un |
| Told about this client | Qui est prévenu quand le client écrit, envoie un document ou demande un devis : dans l'application, par notification sur le téléphone et par e-mail |
| **Compliance** (« Conformité ») | **Required to Activate** (« Requis pour l'activation ») : ce qui lui manque encore avant de pouvoir être activé. En dessous, les problèmes de conformité d'une fiche active, par exemple un document qui expire bientôt. **No open flags.** (« Aucune alerte ouverte. ») quand il n'y a rien |
| **Aging** (« Balance âgée ») | Ce qu'il vous doit par ancienneté : **Current** (« Non échu »), **1-30**, **31-60**, **61-90** et **90+** jours. Un fournisseur affiche **Aging (Payables)** (« Balance âgée (dettes fournisseurs) »), ce que vous lui devez |
| **Possible Duplicates** (« Doublons possibles ») | D'autres fiches qui semblent correspondre à la même société, avec **Merge** (« Fusionner ») ([Fusionner un doublon](#mdp-merge)) |
| **AVL Scorecard** (« Fiche d'évaluation du fournisseur ») | La note d'un fournisseur sur 100, globale et pour la conformité, l'exécution, les réclamations, les litiges, la réactivité et la sécurité (fournisseurs seulement) |
| **Supplier Terms** (« Conditions fournisseur ») | Les **Payment Methods** (« Moyens de paiement »), **Rating** (« Évaluation »), **Withholding Rate** (« Taux de retenue à la source ») et **Non-Resident** (« Non-résident ») d'un fournisseur (fournisseurs seulement) |
| **Record Details** (« Détails de la fiche ») | Quand la fiche a été créée, modifiée pour la dernière fois et approuvée, et par qui. Affichée seulement à la personne qui peut approuver dans ce registre |

[Vidéo : l'onglet Overview](video:mdp1-clients-and-suppliers@03:40)

### Attribuer un chargé de clientèle {#mdp-account-manager needs="MOD-03 edit or MOD-64C edit"}

1. Ouvrez le client et restez sur **Overview** (« Vue d'ensemble »).
2. Appuyez sur **Assign** (« Attribuer ») dans **Account Manager** (« Chargé de clientèle »), ou sur **Change**
   (« Modifier ») si quelqu'un est déjà désigné.
3. Choisissez le collègue et enregistrez. Il est désormais prévenu au sujet du client.
4. Pour prévenir d'autres personnes, appuyez sur **Add a Person** (« Ajouter une personne ») sous **Also
   Notify** (« Autres personnes à prévenir »).

### Documents et scans {#mdp-documents}

**Documents** liste les documents d'un client ou d'un fournisseur : son extrait du registre du commerce, sa
carte de contribuable, son attestation de conformité fiscale et les autres que votre entreprise demande.

![Les documents d'un client](shot:mdp-client-documents)

| Colonne | Ce qu'elle montre |
|---|---|
| **Type** | Le type de document, par exemple *Business Licence / RCCM* |
| **Number** (« Numéro ») | Le numéro qui y est inscrit |
| **Expires** (« Expire le ») | Sa date d'expiration, s'il en a une. Il est signalé dans **Overview** (« Vue d'ensemble ») à l'approche de cette date |
| **Scan** | Si un scan est enregistré |
| **Verification** (« Vérification ») | Si quelqu'un a contrôlé le scan par rapport à l'original |
| **File** (« Fichier ») | **View** (« Voir ») ouvre le scan ; **Replace** (« Remplacer ») le remplace par un nouveau |

Le document d'un client ne compte pour l'activation qu'une fois son scan enregistré, vérifié et non expiré.
Celui d'un fournisseur compte dès que son scan est enregistré. Vous pouvez enregistrer un document d'abord et
joindre le scan plus tard.

Pour un client, deux autres listes peuvent se trouver au-dessus des documents : ce qu'il a envoyé depuis le
portail, et **Received by Email** (« Reçus par e-mail »), les fichiers joints à ses e-mails
([Classer un document envoyé par e-mail](#mdp-document-email)).

[Vidéo : les documents et les scans](video:mdp1-clients-and-suppliers@04:19)

### Ajouter un document {#mdp-document-add needs="MOD-03 create or MOD-04 create"}

1. Ouvrez le client ou le fournisseur et appuyez sur **Documents**.
2. Appuyez sur **+ Add** (« + Ajouter »).
3. Choisissez le **Type**, et indiquez quand il a été délivré, **Issued** (« Émis »), et quand il expire,
   **Expires** (« Expire le »), s'il expire. Son **Number** (« Numéro ») est attribué à l'enregistrement.
4. Joignez le scan, un PDF ou une photo nette, sous **Document File** (« Fichier du document »), et appuyez sur **Add Document**
   (« Ajouter un document »). La ligne indique **Scanned** (« Scanné »).
5. Une fois le scan contrôlé par rapport à l'original, appuyez sur **Verify** (« Vérifier ») sur sa ligne. La
   ligne indique **Verified** (« Vérifié »).

Vérifier un document est l'étape de l'approbateur : elle exige le droit d'approuver du registre, qu'une
nouvelle entreprise ne donne qu'au CEO. Une personne qui ajoute des documents ne voit **Verify** que si son
rôle détient ce droit.

Appuyez sur **Remove** (« Retirer ») sur une ligne pour retirer un document. Une confirmation vous est
demandée, et son fichier part dans [Library · Trash](/library/trash) pour 30 jours.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Attach a scan before verifying this document. (« Joignez un scan avant de vérifier ce document. ») | Le document n'a pas encore de scan | Joignez le scan, puis appuyez sur **Verify** (« Vérifier ») |
| The attached scan is not ready yet. (« Le scan joint n'est pas encore prêt. ») | Le scan est encore en cours d'enregistrement | Attendez un instant et appuyez de nouveau sur **Verify** |
| Scan attached: the document is now marked scanned. (« Scan joint : le document est maintenant marqué comme scanné. ») | Le scan est enregistré | Appuyez sur **Verify** une fois que vous l'avez contrôlé |

[Vidéo : ajouter un document et son scan](video:mdp1-clients-and-suppliers@05:29)
[Vidéo : vérifier les documents](video:mdp1-clients-and-suppliers@06:13)

### Demander ses documents à un client {#mdp-document-ask needs="MOD-29 edit or MOD-65 edit"}

1. Ouvrez le client et appuyez sur **Documents**.
2. Appuyez sur **Request from Client** (« Demander au client »). **Request Documents** (« Demander les
   documents ») s'ouvre, avec les documents qui manquent encore déjà cochés.
3. Choisissez la boîte d'envoi et vérifiez l'adresse dans **To** (« À »). Vous pouvez en saisir une autre.
4. Cochez ce qu'il vous faut. **Other: describe it** (« Autre : précisez lequel ») demande un document qui n'est
   pas dans la liste, et **Due by (Optional)** (« À fournir avant le (facultatif) ») dit pour quand vous le voulez.
5. Vérifiez la **Language** (« Langue »), le **Subject** (« Objet ») et le **Message**. La liste des documents est
   ajoutée sous votre message.
6. Appuyez sur **Send Request** (« Envoyer la demande »), ou sur le
   même bouton, qui donne leur nombre, si vous en demandez plusieurs.

Le client reçoit un seul e-mail, et la demande figure aussi sur son portail. Les fichiers qu'il envoie en
réponse vous reviennent pour vérification.

Si vous n'avez pas de boîte d'envoi, les personnes qui utilisent le portail client ne reçoivent la demande que
là. Quand il n'y a personne, rien n'est envoyé : appuyez d'abord sur **Connect a Mailbox** (« Connecter une
boîte aux lettres »).

### Classer un document envoyé par e-mail {#mdp-document-email needs="MOD-03 create, MOD-03 edit"}

**Received by Email** (« Reçus par e-mail »), dans les **Documents** d'un client, liste les fichiers joints à ses
e-mails que personne n'a encore classés, avec le jour où chacun est arrivé. La ligne indique quand un fichier
répond à votre demande, et de quel document il s'agit probablement.

1. Appuyez sur **View** (« Voir ») pour lire le fichier, ou sur **Open the Email** (« Ouvrir l'e-mail ») pour lire
   ce qui l'accompagnait.
2. Appuyez sur **Match** (« Associer »). La fenêtre d'ajout d'un document s'ouvre, avec le fichier déjà dedans.
3. Vérifiez le **Type**, indiquez quand il expire, **Expires** (« Expire le »), et appuyez sur **Match**. Le
   document rejoint la liste.
4. Une fois que vous l'avez contrôlé, appuyez sur **Verify** (« Vérifier ») sur sa ligne.

Appuyez sur **Not a Document** (« Pas un document ») pour un fichier qui n'est pas un document du client, par
exemple une image dans une signature. Il quitte la liste, et l'e-mail le conserve.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| No mailbox to send from. (« Aucune boîte aux lettres pour l'envoi. ») | Vous n'avez pas de boîte aux lettres, et personne chez le client n'utilise le portail | Appuyez sur **Connect a Mailbox** (« Connecter une boîte aux lettres »), puis recommencez |
| Request recorded. TEST mode holds the email: nothing is delivered. (« Demande enregistrée. Le mode TEST retient l'e-mail : rien n'est envoyé. ») | Vous êtes dans TEST, d'où aucun e-mail ne part | Rien |
| Say which document this is. (« Indiquez de quel document il s'agit. ») | Vous avez associé un fichier sans son type | Choisissez le **Type** |

### Indiquer qui peut signer pour un client {#mdp-signatories needs="MOD-03 edit or MOD-20 edit"}

Seules les personnes listées dans **Signatories** (« Signataires ») peuvent accepter un devis ou signer un
document en ligne pour le client. Le code de signature part à leur propre adresse e-mail, et à aucune autre.

1. Ouvrez le client et appuyez sur **Signatories**.
2. Appuyez sur **+ Add** (« + Ajouter »). ![L'ajout d'une personne qui peut signer pour un client](shot:mdp-client-signatory)
3. Choisissez la personne dans **Copy From a Contact** (« Copier depuis un contact »), ou saisissez son **Full
   Name** (« Nom complet ») et son **Email** (« E-mail »). Le nom doit être celui qu'elle écrit quand elle signe.
   Les accents, les majuscules et l'ordre des noms ne comptent pas.
4. Sous **May Sign** (« Peut signer »), ne laissez cochés que les documents qu'elle peut signer : **Quotations**
   (« Devis »), **Transit Orders** (« Ordres de transit »), **Delivery Notes** (« Bons de livraison »), **Any
   Other Paper** (« Tout autre document »). Un magasinier, par exemple, ne signe que les bons de livraison.
5. Appuyez sur **Add Signatory** (« Ajouter un signataire »).

Les trois points d'une personne contiennent **Edit** (« Modifier »), **Stop Signing** (« Retirer le droit de
signer ») et **Remove** (« Retirer »). Ce qu'elle a signé reste signé. **Let Them Sign Again** (« Rendre le droit
de signer ») lui rend ce droit.

Quand une personne qui n'est pas dans la liste essaie de signer, elle est refusée et la personne qui s'occupe du
client reçoit une alerte. L'alerte ouvre cet onglet avec cette personne prête à être ajoutée. Un prospect a le
même onglet, et ses signataires le suivent quand il devient client.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nobody can sign online for this company yet (« Personne ne peut encore signer en ligne pour cette société ») | La liste est vide | Appuyez sur **+ Add** (« + Ajouter ») |
| Choose at least one paper. (« Choisissez au moins un document. ») | Rien n'est coché sous **May Sign** (« Peut signer ») | Cochez ce qu'elle peut signer |

## Les actions sur un client ou un fournisseur {#mdp-lifecycle screen=/master/clients needs="MOD-03 edit or MOD-04 edit"}

Tout ce que vous faites sur un client ou un fournisseur, en dehors de la modification de ses informations, se
trouve dans le ⋮ en haut de sa page, **Client Actions** (« Actions sur le client ») ou **Supplier Actions**
(« Actions sur le fournisseur »). Il ne propose que ce qui s'applique à cette fiche à ce moment-là.

![Le menu Client Actions](shot:mdp-client-actions)

| Action | Ce qu'elle fait | Proposée quand |
|---|---|---|
| **Verify** (« Vérifier ») | Enregistre que ses documents ont été contrôlés par rapport aux originaux | Chaque document obligatoire a un scan vérifié et non expiré, et la fiche n'est pas encore vérifiée |
| **Activate** (« Activer ») | La marque active une fois ses documents et ses informations complets. Seul un fournisseur actif et vérifié peut recevoir un bon de commande | Elle est en brouillon, à vérifier, suspendue ou désactivée |
| **Convert to Supplier** (« Convertir en fournisseur ») ou **Convert to Client** (« Convertir en client ») | Crée la même société dans l'autre registre | Elle n'a pas encore d'équivalent, et vous avez le droit d'ajouter des fiches dans l'autre registre |
| **View Supplier** (« Voir le fournisseur ») ou **View Client** (« Voir le client ») | Ouvre son équivalent | Elle en a un, et vous pouvez ouvrir ce registre |
| **Unblock** (« Débloquer ») | Lève un blocage | Elle est bloquée |
| **Deactivate** (« Désactiver ») | Empêche de la choisir pour un nouveau travail. Elle peut être réactivée | Elle est active, suspendue ou à vérifier |
| **Deactivate Instead** (« Désactiver plutôt ») | Proposée à la place de la suppression d'un brouillon qui a déjà un historique | Un brouillon avec des dossiers, des devis ou des factures |
| **Block** (« Bloquer ») | Arrête tout travail avec elle, avec une raison | Elle n'est pas bloquée |
| **Discard Draft** (« Supprimer le brouillon ») | Supprime un brouillon qui n'a jamais servi | C'est un brouillon sans historique, et vous avez le droit de le supprimer |

Les actions destructives, **Deactivate**, **Block** et **Discard Draft**, se trouvent en bas et demandent
d'abord confirmation.

[Vidéo : le menu Client Actions](video:mdp1-clients-and-suppliers@06:44)

### Activer un client ou un fournisseur {#mdp-activate needs="MOD-03 edit or MOD-04 edit"}

1. Ouvrez la fiche. Dans **Overview** (« Vue d'ensemble »), lisez **Required to Activate** (« Requis pour l'activation ») : chaque ligne est un document ou un champ qui lui manque encore, par exemple *Legal name not
   set* ou *Missing Business Licence / RCCM*. Appuyez sur un document pour ouvrir **Documents**.
2. Ajoutez ce qui manque : la raison sociale avec **Edit** (« Modifier »), chaque document avec son scan dans
   **Documents** ([Ajouter un document](#mdp-document-add)).
3. Pour un client, chaque document obligatoire doit aussi être vérifié et non expiré. Appuyez sur **Verify**
   (« Vérifier ») sur sa ligne, ou remplacez celui qui a expiré : il s'affiche parmi les problèmes de
   conformité, pas sous **Required to Activate**.
4. Quand **Required to Activate** a disparu et qu'aucun document obligatoire n'a expiré, appuyez sur le ⋮ puis sur **Activate** (« Activer »).

S'il manque encore quelque chose, l'activation est refusée et ce qui manque est listé en haut de la page. Appuyez
sur un document de cette liste pour ouvrir **Documents**. Rien ne change tant que la liste n'est pas vide.

Un client qui n'est pas encore actif peut tout de même accepter un devis et avoir un dossier ouvert.

Dans TEST, la fiche est active aussitôt. Dans LIVE, l'écran affiche **Sent for approval** (« Envoyé pour
approbation ») et la fiche devient active quand votre approbateur l'approuve.

[Vidéo : l'activation refusée indique ce qui manque](video:mdp1-clients-and-suppliers@04:58)
[Vidéo : activer une fois les documents vérifiés](video:mdp1-clients-and-suppliers@06:28)

### Vérifier un client ou un fournisseur {#mdp-verify needs="MOD-03 edit or MOD-04 edit"}

1. Contrôlez le scan de chaque document par rapport à l'original, et appuyez sur **Verify** (« Vérifier »)
   sur chaque ligne de **Documents**.
2. Appuyez sur le ⋮ puis sur **Verify**. La pastille **Verified** (« Vérifié ») apparaît à côté du statut. Un
   fournisseur devient aussi AVL Approved.

### Bloquer ou débloquer {#mdp-block needs="MOD-03 edit or MOD-04 edit"}

Bloquez un client ou un fournisseur avec lequel vous devez cesser de travailler immédiatement, par exemple en
cas de sanctions ou de fraude.

1. Appuyez sur le ⋮ puis sur **Block** (« Bloquer »).
2. Écrivez la raison. Elle s'affiche pour tout le monde en haut de la fiche, après **Blocked** (« Bloqué »).
3. Appuyez sur **Block**.

Pour lever le blocage, appuyez sur le ⋮ puis sur **Unblock** (« Débloquer »). Dans LIVE, les deux attendent
une approbation.

[Vidéo : bloquer un client](video:mdp1-clients-and-suppliers@07:10)

### Désactiver {#mdp-deactivate needs="MOD-03 edit or MOD-04 edit"}

1. Appuyez sur le ⋮ puis sur **Deactivate** (« Désactiver »).
2. Lisez ce que cela fait : la fiche ne peut plus être choisie pour de nouveaux dossiers, devis ou factures
   (ni pour de nouveaux bons de commande, pour un fournisseur). Ce qui existe déjà reste.
3. Appuyez sur **Deactivate**. Pour l'utiliser de nouveau plus tard, appuyez sur **Activate** (« Activer »).

[Vidéo : désactiver un client](video:mdp1-clients-and-suppliers@06:58)

### Supprimer un brouillon {#mdp-discard needs="MOD-03 delete or MOD-04 delete"}

Un brouillon ajouté par erreur et jamais utilisé peut être supprimé.

1. Appuyez sur le ⋮ puis sur **Discard Draft** (« Supprimer le brouillon »).
2. Lisez ce qui part avec lui : ses contacts, ses adresses, ses immatriculations, ses documents et ses accès
   au portail. Une copie complète est conservée dans le journal d'audit.
3. Appuyez sur **Discard Draft Client** (« Supprimer le brouillon de client ») ou sur **Discard Draft
   Supplier** (« Supprimer le brouillon de fournisseur »).

Un brouillon qui a déjà des dossiers, des devis ou des factures ne peut pas être supprimé : le menu propose
**Deactivate Instead** (« Désactiver plutôt »).

[Vidéo : supprimer un brouillon](video:mdp1-clients-and-suppliers@07:24)

### Passer dans l'autre registre {#mdp-convert needs="MOD-03 create or MOD-04 create"}

Une société que vous facturez peut aussi devenir une société auprès de laquelle vous achetez, et inversement.

1. Appuyez sur le ⋮ puis sur **Convert to Supplier** (« Convertir en fournisseur ») ou sur **Convert to
   Client** (« Convertir en client »).
2. Confirmez. Un brouillon est créé dans l'autre registre avec la même raison sociale et les mêmes
   immatriculations, lié à cette fiche. Ses banques, ses contacts et ses adresses sont vides au départ.
3. Complétez et activez le nouveau brouillon dans ce registre. **View Supplier** (« Voir le fournisseur »)
   ou **View Client** (« Voir le client ») l'ouvre désormais.

### Fusionner un doublon {#mdp-merge needs="MOD-03 edit or MOD-04 edit"}

Quand la même société a été ajoutée deux fois, **Possible Duplicates** (« Doublons possibles ») dans
**Overview** (« Vue d'ensemble ») liste l'autre fiche.

1. Ouvrez la fiche que vous voulez garder.
2. Appuyez sur **Merge** (« Fusionner ») sur le doublon dans **Possible Duplicates**. **Merge Duplicate**
   (« Fusionner le doublon ») s'ouvre, avec **Survivor (Kept)** (« Conservé ») et **Loser (Archived)**
   (« Archivé »), et les éléments qui seront transférés.
3. Saisissez la référence de la fiche conservée pour confirmer, par exemple `SBX-CL-0001`, et appuyez sur
   **Merge**.

Tout ce qui se trouve sur le doublon passe sur la fiche conservée, ses noms sont gardés comme alias, et il est
archivé, jamais supprimé.

> **Important:** Une fusion ne peut pas être annulée depuis l'écran.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Client activated (« Client activé »), Supplier activated (« Fournisseur activé ») | La fiche est active (dans TEST, ou après approbation dans LIVE) | Rien |
| Sent for approval (« Envoyé pour approbation ») | L'action attend l'approbateur de votre entreprise (LIVE seulement) | Rien : vous êtes prévenu quand elle est tranchée |
| This client cannot be activated yet. Put these right first: (« Ce client ne peut pas encore être activé. À régler d'abord : ») | L'activation est refusée : les lignes en dessous manquent encore, par exemple *Business Licence / RCCM not checked yet* | Réglez chacune d'elles, puis appuyez de nouveau sur **Activate** (« Activer ») |
| Cannot verify yet: every required document needs a verified scan on file that has not expired. (« Vérification impossible pour l'instant : chaque document obligatoire doit avoir un scan vérifié et non expiré. ») | Un document obligatoire n'a pas de scan vérifié, ou a expiré | Joignez-le et vérifiez-le dans **Documents** |
| This client is blocked. Unblock it before verifying it. (« Ce client est bloqué. Débloquez-le avant de le vérifier. ») | Une fiche bloquée ne peut pas être vérifiée | Appuyez d'abord sur **Unblock** (« Débloquer ») |
| A block reason is required. (« Indiquez le motif du blocage. ») | **Block** (« Bloquer ») exige une raison | Écrivez pourquoi |
| Only a draft client can be discarded. Deactivate instead. (« Seul un client à l'état de brouillon peut être supprimé. Désactivez-le plutôt. ») | La fiche n'est plus un brouillon | Appuyez sur **Deactivate** (« Désactiver ») |
| This client already has operations files (2). Deactivate instead. (« Ce client a déjà : dossiers d'opérations (2). Désactivez-le plutôt. »), par exemple | Elle a un historique, elle ne peut donc pas être supprimée | Appuyez sur **Deactivate Instead** (« Désactiver plutôt ») |
| A record cannot be merged into itself. (« Une fiche ne peut pas être fusionnée avec elle-même. ») | La fiche conservée et le doublon sont la même fiche | Choisissez l'autre fiche |
| That record has already been merged. (« Cette fiche a déjà été fusionnée. ») | Le doublon a déjà été fusionné | Rien à faire |
| Merge submitted for approval (« Fusion soumise pour approbation ») | La fusion attend votre approbateur (LIVE seulement) | Rien |
| Records merged (« Fiches fusionnées ») | Le doublon est fusionné et archivé | Rien |

## Les modifications soumises à approbation {#mdp-approvals screen=/master/clients}

Dans LIVE, une modification importante n'est pas faite par la personne qui la demande. Elle attend
l'approbateur de votre entreprise. Dans TEST, rien n'attend.

| Soumis à approbation dans LIVE | |
|---|---|
| Clients et fournisseurs | L'activation, la désactivation ou tout changement de statut, la raison sociale, le plafond de crédit, un compte bancaire, un numéro fiscal, **Verify** (« Vérifier »), **Block** (« Bloquer ») et **Unblock** (« Débloquer »), et **Merge** (« Fusionner ») |
| Entités juridiques | Un changement de statut |

La personne qui approuve est fixée par le circuit d'approbation de votre entreprise pour ce registre : *Client change approval*,
*Supplier change approval* et *Corporate entity change approval*, dans
[Control · Approval Chains](/control/approval-chains). Chacun commence par une seule étape, le CEO. Votre
entreprise peut le modifier à cet endroit : un responsable des opérations, la finance, plusieurs étapes
successives.

![Une modification en attente sur la page d'un client](shot:mdp-pending-change)

1. Quand vous demandez l'une de ces modifications, l'écran affiche **Sent for approval** (« Envoyé pour
   approbation »). La modification s'affiche en haut de la fiche sous **Changes Waiting for Approval**
   (« Modifications en attente d'approbation »), avec **Pending Approval** (« En attente d'approbation »),
   l'ancienne et la nouvelle valeur, qui l'a demandée, qui la tranche et la raison.
2. Votre approbateur est prévenu. Il la voit sur la fiche et dans [Control · Approvals](/control/approvals),
   sous le nom du client, du fournisseur ou de la société.
3. Il appuie sur **Approve** (« Approuver »), ou sur **Reject** (« Rejeter ») avec la raison. La
   modification s'applique ou non, et vous êtes prévenu.

Vous n'approuvez jamais votre propre modification : la carte indique **You raised this, so someone else
decides it.** (« Vous l'avez demandée : quelqu'un d'autre en décide. »). Le CEO peut trancher les siennes
avec **Approve as CEO** (« Approuver en tant que DG ») ou **Reject as CEO** (« Rejeter en tant que DG »), et
c'est enregistré comme tel dans le journal d'audit.

[Vidéo : une modification qui attend dans LIVE](video:mdp1-clients-and-suppliers@07:44)
[Vidéo : où le circuit d'approbation est défini](video:mdp1-clients-and-suppliers@08:38)

### Approuver ou rejeter une modification {#mdp-approve}

1. Ouvrez la fiche depuis la notification, ou depuis [Control · Approvals](/control/approvals).
2. Lisez **Changes Waiting for Approval** (« Modifications en attente d'approbation ») en haut de la fiche :
   ce qui change, de quelle valeur à quelle valeur, qui l'a demandé et pourquoi.
3. Appuyez sur **Approve** (« Approuver »). Ou appuyez sur **Reject** (« Rejeter »), écrivez le **Reason for
   Rejection** (« Motif du rejet ») (la personne qui a fait la demande le lit) et appuyez sur **Reject
   Change** (« Rejeter la modification »).

[Vidéo : approuver une modification en tant que CEO](video:mdp1-clients-and-suppliers@08:07)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Change approved (« Modification approuvée ») | Elle est appliquée | Rien |
| Change rejected (« Modification rejetée ») | Elle n'est pas appliquée ; la personne qui l'a demandée lit votre raison | Rien |
| You raised this change, so someone else must approve it. (« Vous avez demandé cette modification : une autre personne doit l'approuver. ») | Vous avez essayé d'approuver votre propre modification | Laissez-la à votre approbateur |
| This change was already approved. (« Cette modification a déjà été approuvée. »), ou rejected (« rejetée ») | Quelqu'un l'a tranchée avant vous | Rien |

#### Voir aussi

- [Control · Approval Chains](/control/approval-chains)
- [Lire une alerte ou une approbation](#ws-today-alerts)

## Fournisseurs {#mdp-suppliers screen=/master/suppliers}

Suppliers fonctionne comme [Clients](#mdp-clients) : la liste, la recherche, la page à côté et les mêmes
actions. Ce qui diffère, c'est ce dont un fournisseur a besoin pour que vous puissiez le payer.

![La liste Suppliers et la page d'un fournisseur](shot:mdp-suppliers)

La page d'un fournisseur comporte **Overview** (« Vue d'ensemble »), **Documents**, **Contacts**,
**Addresses** (« Adresses »), **Banks** (« Banques »), **Registrations** (« Identifiants légaux »), **Owners** (« Bénéficiaires effectifs ») et
**Financial** (« Factures »). Ses chiffres sont **Payables** (« Dettes fournisseurs »), **Overdue** (« En retard »), **YTD
Spend** (« Dépenses de l'année ») et **Open POs** (« Bons de commande ouverts »), et son **Overview** ajoute
**AVL Scorecard** (« Fiche d'évaluation du fournisseur ») et **Supplier Terms** (« Conditions fournisseur »).
Appuyez sur un chiffre pour voir les factures ou les bons de commande qui le composent, chacun dans sa devise.

[Vidéo : Suppliers et le compte bancaire d'un fournisseur](video:mdp1-clients-and-suppliers@09:06)

### Ajouter un fournisseur {#mdp-supplier-new needs="MOD-04 create"}

1. Ouvrez [Master Data · Suppliers](/master/suppliers).
2. Appuyez sur **New Supplier** (« Nouveau fournisseur »).
3. Remplissez le formulaire. **Country** (« Pays ») et **Legal Name** (« Raison sociale ») sont
   obligatoires. En plus de ce que comporte un client :

   | Champ | Ce qu'il faut saisir |
   |---|---|
   | **Category** (« Catégorie ») | Le type de fournisseur, par exemple Shipping Line, Transporter ou Customs Broker. **+** ajoute une catégorie qui manque |
   | **Payment Methods** (« Moyens de paiement ») | La façon dont vous le payez : **Bank Transfer** (« Virement bancaire »), **Cheque** (« Chèque »), **Cash** (« Espèces »), **Mobile Money**, un ou plusieurs |
   | **Withholding Rate (%)** (« Taux de retenue à la source (%) ») | La retenue à la source appliquée à ses factures, quand elle diffère de la règle de son pays de résidence |
   | **Email** (« E-mail ») | L'adresse e-mail où sont envoyés les bons de commande |
   | **Rating** (« Évaluation ») | Votre évaluation, de 1 à 5 |
   | **Non-Resident for Withholding** (« Non-résident (retenue à la source) ») | Cochez-le pour un fournisseur imposé comme étranger |

4. Appuyez sur **Create Supplier** (« Créer le fournisseur »). Il est enregistré en **Draft** (« Brouillon ») : ajoutez ses
   documents et son compte bancaire dans **Banks** (« Banques »), puis activez-le
   ([Activer un client ou un fournisseur](#mdp-activate)).

[Vidéo : ajouter un fournisseur](video:mdp1-clients-and-suppliers@09:12)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Rating is 1 to 5. (« La note va de 1 à 5. ») | L'évaluation est hors limites | Choisissez entre 1 et 5 |
| Enter a percentage between 0 and 100. (« Saisissez un pourcentage entre 0 et 100. ») | **Withholding Rate (%)** (« Taux de retenue à la source (%) ») est hors limites | Corrigez-le |
| Type the full number: a hidden value cannot be saved. (« Saisissez le numéro complet : une valeur masquée ne peut pas être enregistrée. ») | Un numéro bancaire est resté masqué pendant la modification | Saisissez le numéro complet |
| Bank account added (« Compte bancaire ajouté ») | Le compte est enregistré (dans TEST), ou attend une approbation (dans LIVE) | Rien |

## La fiche d'ouverture de compte {#mdp-account-opening screen=/master/clients needs="MOD-03 create or MOD-03 edit"}

Une société qui souhaite ouvrir un compte remplit en ligne votre fiche d'ouverture de compte, en anglais, en
français ou en allemand, et la signe avec un code envoyé à son adresse e-mail. Elle devient un client de la
société dont elle a utilisé le lien, au statut **Pending Review** (« À vérifier »), et attend
sa décision dans **To Review** (« À vérifier »). Le signataire reçoit aussitôt la copie signée par e-mail, avec un lien pour
suivre la demande.

Chacune de vos sociétés a son propre lien et sa propre fiche. La fiche standard demande les informations de la
société (les numéros d'immatriculation de son pays), ses adresses de facturation et de livraison, ses
contacts comptabilité et opérations, son mode de paiement souhaité et ses pièces : l'extrait du registre, la
pièce d'identité du représentant légal, l'attestation de conformité fiscale (ACF) d'une société immatriculée
au Cameroun, et une procuration quand une autre personne signe. Tout ce qui n'est pas indispensable à
l'ouverture d'un compte peut être retiré, renommé ou complété
([Changer ce que la fiche demande](#mdp-account-opening-edit)).

Le délai de paiement indiqué sur la fiche est une demande. Le client est informé qu'il est convenu après
votre étude de crédit.

### Envoyer la fiche à une société {#mdp-account-opening-share needs="MOD-03 create or MOD-03 edit"}

1. Ouvrez [Master Data · Clients](/master/clients), appuyez sur le ⋮ à côté de la roue dentée puis sur
   **Account Opening Form** (« Fiche d'ouverture de compte »).
2. Si vous avez plusieurs sociétés, choisissez-la sous **Company** (« Société »). La première fois, appuyez
   sur **Create Link** (« Créer le lien »).
3. Choisissez la **Language** (« Langue ») de l'e-mail et appuyez sur **Share by Email** (« Partager par
   e-mail »). Le message s'ouvre prêt à partir, avec son objet et le lien : choisissez la boîte d'envoi,
   ajoutez les adresses et envoyez.

**Copy Link** (« Copier le lien ») copie le lien pour le coller ailleurs. La société peut toujours changer la
langue de la fiche elle-même, sauf si vos documents commerciaux sont dans une seule langue : la fiche, son
e-mail et sa page sont alors dans cette langue, et aucune n'est demandée. La même fiche s'ouvre depuis le lien d'ouverture de compte de votre site web
et de la page de connexion du portail client.

### Changer ce que la fiche demande {#mdp-account-opening-edit needs="MOD-03 edit"}

Sous **Form** (« Formulaire ») dans la même fenêtre, pour la société choisie :

1. Appuyez sur l'interrupteur à côté d'une ligne pour la retirer de la fiche, par exemple **IBAN**. Appuyez de
   nouveau pour la remettre.
2. Cochez **Required** (« Obligatoire ») quand la fiche ne peut pas partir sans la réponse. **By Country**
   (« Selon le pays ») signifie que le pays du client décide, comme pour les numéros d'immatriculation.
3. Appuyez sur le nom d'une ligne pour ouvrir le reste : son **Name** (« Nom ») et une **Help Line** (« Texte d'aide ») en anglais, en français et en allemand, les pays où elle est demandée, **Asked In** (« Demandé
   dans »), et **Name It Differently in Some Countries** (« Un autre nom dans certains pays »).
4. Appuyez sur **Add a Question** (« Ajouter une question ») à la fin d'une section pour une réponse qui vous
   est propre : un texte, un nombre, une date, oui ou non, ou un choix parmi plusieurs.
5. Sous **Papers** (« Pièces »), appuyez sur **Add a Paper** (« Ajouter une pièce »). Une pièce de votre liste de
   documents est déjà nommée, et celle qui relève d'un pays n'est demandée qu'aux sociétés de ce pays.
   L'attestation de conformité fiscale (ACF) y est déjà, obligatoire pour les sociétés immatriculées au
   Cameroun : décochez **Required**, ou appuyez sur son interrupteur, si vous n'en avez pas besoin.
6. Appuyez sur **Preview** (« Aperçu ») pour lire la fiche comme une société d'un pays donné, dans chaque langue.
7. Appuyez sur **Publish Form** (« Publier le formulaire »). Les sociétés qui remplissent la fiche ensuite voient
   le changement.

Les lignes marquées **Always asked** (« Toujours demandé ») peuvent être renommées mais pas retirées : le nom,
le pays et l'adresse de la société, et qui signe avec quelle adresse e-mail. Les demandes déjà signées gardent
la fiche sur laquelle elles ont été signées.

Le ⋮ de l'onglet contient **Restore the Standard Form** (« Rétablir le formulaire standard ») et **Copy From**
(« Copier depuis ») pour partir de la fiche d'une autre de vos sociétés. Les deux ne changent que la fiche à
l'écran, jusqu'à sa publication.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| This form was published by someone else (« Ce formulaire vient d'être publié par quelqu'un d'autre ») | Un collègue a publié la fiche de cette société pendant que vous la modifiiez | Appuyez sur **Load Their Form** (« Charger la version publiée »), puis refaites vos modifications |
| Leave without publishing? (« Quitter sans publier ? ») | Vos modifications ne sont pas encore sur la fiche | **Keep Editing** (« Continuer à modifier ») et publiez, ou **Discard Changes** (« Abandonner les modifications ») |

### Imprimer la fiche vierge {#mdp-account-opening-print}

Pour une société qui préfère le papier, appuyez sur **Print Blank Form** (« Imprimer le formulaire
vierge ») dans la langue choisie. La fiche s'imprime sur le papier à en-tête de votre société, avec toutes
ses sections et les cases de signature. Une fois signée, ses informations sont saisies comme un client
habituel ([Ajouter un client](#mdp-client-new)).

### Les paramètres de la fiche {#mdp-account-opening-settings needs="MOD-03 edit"}

Sous **Settings** (« Paramètres ») dans la même fenêtre :

| Paramètre | Ce qu'il fait |
|---|---|
| **Colleagues Told** (« Collègues prévenus ») | Les personnes prévenues dans l'application, sur leur téléphone et par e-mail, en plus de la personne qui approuve ([Qui est prévenu, et quand](#mdp-account-opening-told)) |
| **Other Addresses** (« Autres adresses ») | Les adresses qui reçoivent chaque demande signée, pour une boîte partagée ou une personne hors de Praxis |
| **SEPA Creditor ID** (« Identifiant créancier SEPA ») | Avec un identifiant, la fiche propose le prélèvement SEPA et le mandat est signé avec lui |
| **Terms** (« Conditions ») | La page légale du site qu'ouvrent les conditions de la déclaration |
| **Payment Terms Line** (« Ligne sur les délais de paiement ») | La phrase sous le délai de paiement demandé, dans chaque langue |
| **Declaration, EU Companies** (« Déclaration, sociétés de l'UE ») et **Declaration, Other Companies** (« Déclaration, autres sociétés ») | Ce que le signataire déclare au-dessus de la signature, dans chaque langue |

Appuyez sur **Save Settings** (« Enregistrer les paramètres »). **Accepting applications** (« Accepter les demandes ») met le lien en pause sans le changer. **Replace Link** (« Remplacer le lien ») en crée un
nouveau : l'ancien cesse aussitôt de fonctionner, et les demandes déjà commencées continuent.

### Qui est prévenu, et quand {#mdp-account-opening-told}

| Quand | Qui est prévenu |
|---|---|
| Une demande est signée | La personne qui l'approuve, **Colleagues Told** (« Collègues prévenus ») et **Other Addresses** (« Autres adresses ») |
| Elle est approuvée ou refusée | La société par e-mail, et **Colleagues Told** |
| Elle a été commencée et n'est pas signée après un jour | La société par e-mail, avec son lien pour terminer, et **Colleagues Told** |
| Elle attend sa décision depuis plus de deux jours | La personne qui l'approuve, de nouveau, et **Colleagues Told** |

Dans l'application, sur le téléphone et par e-mail. Chaque personne règle ce qu'elle reçoit dans ses
préférences de notification.

## Les demandes d'ouverture de compte {#mdp-applications screen=/master/clients needs="MOD-03 view"}

Les fiches signées attendent dans **To Review** (« À vérifier ») sur [Master Data · Clients](/master/clients) (le ⋮ à côté de
la roue dentée). Le circuit d'approbation des ouvertures de compte, dans
[Control · Approval Chains](/control/approval-chains), désigne qui décide. Par défaut, c'est le CEO, qui voit
aussi chaque demande dans [Control · Approvals](/control/approvals).

Une demande montre toutes les réponses sous les noms que leur donne votre fiche, un avertissement quand elle **May already be a client** (« Peut-être
déjà client ») avec les fiches qu'elle rappelle, les pièces à télécharger, et **Open Signed Copy** (« Ouvrir
la copie signée »).

### Décider une demande {#mdp-applications-decide}

1. Ouvrez **To Review** (« À vérifier ») et appuyez sur la demande, ou ouvrez-la depuis son approbation ou son e-mail.
2. Lisez-la, ouvrez les pièces et vérifiez tout **May already be a client** (« Peut-être déjà client »).
3. Appuyez sur l'un de ces boutons :
   - **Approve** (« Approuver ») : le client devient **Active** (« Actif »), son compte bancaire est enregistré, son
     contact principal est invité sur le portail client et la société est informée par e-mail.
   - **Decline** (« Refuser ») : indiquez le motif, conservé pour votre équipe. La société est informée que
     la demande n'a pas été acceptée, sans le motif.
   - **Send Back** (« Renvoyer ») : dites ce qui doit être corrigé. La société le reçoit par e-mail avec son
     lien, corrige la fiche et la signe à nouveau (il faut le droit de modifier les clients).

C'est votre fiche qui décide de ce qui ouvre le compte : une pièce de votre liste de documents que la fiche n'a
pas demandée ne bloque jamais l'approbation. Elle est nommée sous **Still to collect** (« Reste à recueillir »)
sur la demande, et reste signalée sur le client jusqu'à son classement.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nothing on this application is waiting for a decision. (« Rien n'attend de décision sur cette demande. ») | Elle a été décidée, renvoyée ou n'est pas encore signée | Fermez-la et actualisez **To Review** (« À vérifier ») |
| You raised this item. Confirm that you are deciding it as CEO. (« Vous avez soumis cet élément. Confirmez que vous en décidez en tant que DG. ») | Vous avez vous-même lancé la demande | Confirmez en tant que CEO, ou laissez-la à un autre approbateur |
| Emails not sent (« E-mails non envoyés ») | Un e-mail de cette demande n'a pas pu partir | Appuyez sur **Send Again** (« Renvoyer ») (il faut le droit de modifier les clients) |
| This workspace has no public website address yet, so the form has no link to send (« Cet espace de travail n'a pas encore d'adresse de site web : le formulaire n'a pas de lien à envoyer ») | Le site web n'est pas configuré | Imprimez la fiche vierge, ou configurez le site |

## Importer des clients ou des fournisseurs {#mdp-import screen=/master/clients/import needs="MOD-03 create, MOD-03 edit"}

Pour ajouter de nombreux clients ou fournisseurs d'un coup, remplissez le modèle Excel et chargez-le. Chaque
ligne est comparée aux fiches existantes avec le même contrôle des doublons que le formulaire.

![Importer des clients à partir du modèle](shot:mdp-import)

- Une nouvelle société est ajoutée en **Draft** (« Brouillon »), comme si elle avait été saisie dans le formulaire.
- Une société déjà enregistrée reçoit seulement les champs qu'elle a laissés vides. Rien de ce qui est
  enregistré n'est modifié.
- Une ligne qui ressemble à une fiche existante, sans certitude, attend que vous choisissiez de quelle fiche
  il s'agit.

### Importer une liste {#mdp-import-run needs="MOD-03 create, MOD-03 edit"}

1. Ouvrez [Master Data · Clients](/master/clients), appuyez sur le ⋮ à côté de la roue dentée puis sur
   **Import** (« Importer »). Pour les fournisseurs, faites de même dans
   [Master Data · Suppliers](/master/suppliers).
2. Appuyez sur **Download Template** (« Télécharger le modèle »). Le fichier contient une feuille à remplir (**Clients** ou
   **Suppliers**) et une feuille de référence avec vos sociétés, catégories, pays et types de document.
3. Remplissez une société par ligne à partir de la ligne 2. Une ligne peut porter son contact principal et
   jusqu'à deux documents (leur type et leur numéro ; le scan s'ajoute plus tard dans **Documents**). Une
   ligne de fournisseur peut aussi porter un compte bancaire.
4. Sous **Upload the Filled Template** (« Importer le modèle rempli »), déposez le fichier ou choisissez-le. Rien n'est encore enregistré.
5. Lisez **What Happens** (« Ce qui se passe ») : chaque ligne avec son **Outcome** (« Résultat »), **New** (« Nouveau »), **On File**
   (« Déjà enregistré ») (et les champs qu'elle remplit), **To Pick** (« À identifier ») ou **Problems** (« Problèmes »). Utilisez **Show rows** (« Afficher les lignes ») pour
   n'afficher qu'un seul type.
6. Pour chaque ligne **To Pick**, choisissez la fiche correspondante, ou **A different one: create a new**,
   ou laissez la ligne de côté.
7. Appuyez sur **Load** (« Charger »), qui indique combien de lignes seront chargées, et confirmez avec
   **Load Clients** (« Charger les clients ») (ou **Load Suppliers** (« Charger les fournisseurs »)). **Import Finished** (« Import terminé ») indique combien de fiches ont été créées,
   complétées, ignorées et non chargées.

Les lignes qui ont des problèmes ne sont pas chargées. Corrigez-les dans le fichier et chargez-le de nouveau :
les lignes déjà chargées apparaissent alors comme déjà enregistrées.

Un rôle qui peut ajouter des fiches sans pouvoir les modifier ne peut pas importer, car un import complète
aussi des fiches existantes.

[Vidéo : importer une liste de clients](video:mdp1-clients-and-suppliers@10:01)
[Vidéo : What Happens et Load](video:mdp1-clients-and-suppliers@10:30)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Upload the filled .xlsx template (« Importez le modèle .xlsx rempli ») | Le fichier n'est pas le modèle, ou il est vide | Téléchargez le modèle et remplissez-le |
| No clients found. Fill the Clients sheet from row 2 and upload it again (« Pas de clients dans ce fichier. Remplissez la feuille “Clients” à partir de la ligne 2, puis importez-le à nouveau ») | La feuille ne contient aucune ligne | Remplissez-la à partir de la ligne 2 |
| This file has 2500 rows. Split it into files of 2000 or fewer (« Ce fichier contient 2500 lignes. Divisez-le en fichiers de 2000 lignes au maximum »), par exemple | Trop de lignes dans un seul fichier | Divisez le fichier |
| Some columns were not recognised (« Certaines colonnes n'ont pas été reconnues ») | Un en-tête ne fait pas partie de ceux du modèle | Utilisez les en-têtes du modèle ; ces cellules ont été ignorées |
| Ask an administrator to add both to your role. (« Demandez à un administrateur d'ajouter les deux à votre rôle. ») | L'import exige à la fois le droit d'ajouter et celui de modifier dans le registre | Adressez-vous à votre administrateur |

## Paramètres de Master Data {#mdp-settings screen=/master/clients needs="MOD-03 edit or MOD-04 edit"}

La roue dentée de Clients ou de Suppliers ouvre **Master Data Settings** (« Paramètres des données de base ») : la façon dont votre entreprise veut que les clients et les fournisseurs soient tenus.
Choisissez **Clients** ou **Suppliers** (« Fournisseurs ») en haut, puis un onglet.

| Onglet | Ce que vous réglez |
|---|---|
| **Required Fields** (« Champs obligatoires ») | Pour chaque champ du formulaire, **Required** (« Obligatoire ») : la fiche ne peut pas être enregistrée sans lui, et **Required to Activate** (« Requis pour l'activation ») : elle peut être enregistrée, mais pas activée sans lui. Appuyez sur **Save Configuration** (« Enregistrer la configuration ») |
| **Categories** (« Catégories ») | Les catégories proposées dans le formulaire |
| **Document Types** (« Types de documents ») | Les documents que votre entreprise demande, à qui chacun s'applique, et lesquels sont requis pour activer |
| **Client Portal** (« Portail client ») | Ce que vos clients peuvent faire dans le portail (clients seulement) |

Un document ou un champ marqué requis pour activer apparaît dans la liste **Required to Activate** de chaque
brouillon.

Un document occupe une seule ligne de **Document Types**, quel que soit son nom : une deuxième ligne le
demanderait deux fois à chaque client. Si votre liste contient déjà deux fois le même document, appuyez sur
**Deactivate** (« Désactiver ») sur la ligne que vous n'utilisez pas.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| "Tax Compliance Certificate (ACF)" is the same paper and is on this list already. A second line would ask for it twice. (« “Attestation de conformité fiscale (ACF)” est le même document et figure déjà dans cette liste. Une deuxième ligne le demanderait deux fois. »), par exemple | Vous ajoutez un document que la liste contient sous un autre nom | Utilisez la ligne existante |
| "Tax Compliance Certificate (ACF)" is the same paper and is on this list already, deactivated. Activate it instead. (« “Attestation de conformité fiscale (ACF)” est le même document et figure déjà dans cette liste, désactivé. Activez-le plutôt. »), par exemple | La liste le contient, désactivé | Appuyez sur **Activate** (« Activer ») sur cette ligne |

## Entités juridiques {#mdp-entities screen=/master/corporate-entities}

Les entités juridiques, Corporate Entities, sont vos propres sociétés : les entités juridiques qui facturent,
achètent, emploient du personnel et rendent compte. Leurs informations sont imprimées sur chaque facture et
chaque document qu'elles émettent.

![La page d'une entité juridique](shot:mdp-entity)

| Élément | Ce qu'il montre |
|---|---|
| **Sort by** (« Trier par ») | Trie la liste par code, par nom ou par dernière modification |
| La liste | Chaque société par code et par nom, par exemple *SBX · Smart Logistics Sandbox SARL*, avec son statut |
| **New Entity** (« Nouvelle entité ») | Ouvre le formulaire pour en ajouter une ([Ajouter une entité juridique](#mdp-entity-new)) |
| L'en-tête | Sa raison sociale, son statut, sa forme juridique, son pays et son référentiel comptable, son code et son nom commercial |
| **Edit Details** (« Modifier les détails ») | Ouvre le formulaire de ses informations |
| Le ⋮ (**Entity Actions** (« Actions sur l'entité »)) | **Change Status** (« Changer le statut »), **Edit Group Structure** (« Modifier la structure du groupe ») et **Change Operation Reference Prefix** (« Changer le préfixe des références d'opération ») |
| Les chiffres | **Shareholders** (« Actionnaires »), la part du capital enregistrée, **Employees** (« Employés »), **Subsidiaries** (« Filiales ») et **Journal Entries** (« Écritures comptables »). Un chiffre ouvre ce qu'il compte, si vous pouvez ouvrir ce domaine |

| Onglet | Ce qu'il contient |
|---|---|
| **Overview** (« Vue d'ensemble ») | Son profil, sa constitution, les valeurs par défaut que reprennent les autres modules (devise, pays de paie, langue, exercice, préfixes, TVA) et ce qu'imprime son papier à en-tête, avec **Use the Main Logo** (« Utiliser le logo principal ») quand elle a son propre logo ([Le logo imprimé](#set-appearance-printed)). **Record Details** (« Détails de la fiche »), pour la personne qui peut approuver, dit qui l'a créée et modifiée en dernier |
| **Identity & Registrations** (« Identité et immatriculations ») | Ses numéros fiscaux et de registre du commerce, une ligne par pays, avec **Add Registration** (« Ajouter une immatriculation ») |
| **Documents** | Ses statuts, attestations fiscales, licences et assurances, avec **Add Document** (« Ajouter un document »). Cochez des documents pour les partager par e-mail ou les télécharger ensemble |
| **Tax & Jurisdiction** (« Fiscalité et déclarations ») | Ses immatriculations fiscales et son **Filing Calendar** (« Calendrier des déclarations ») ([Son calendrier des déclarations](#mdp-filing)) |
| **People & Shareholding** (« Dirigeants et actionnaires ») | Ses actionnaires, avec **Add Shareholder** (« Ajouter un actionnaire »), et ses administrateurs, dirigeants et signataires, avec **Add Person** (« Ajouter une personne ») et **Add Role** (« Ajouter un rôle ») |
| **Contacts & Addresses** (« Contacts et adresses ») | Ses adresses, le **Registered Office** (« Siège social ») en premier, et ses contacts par département, avec **Add Address** (« Ajouter une adresse ») et **Add Contact** (« Ajouter un contact ») |
| **Structure** | Sa place dans votre groupe : société mère, participation, consolidation, ses filiales et ses établissements, avec **Edit Structure** (« Modifier la structure ») et **Add Establishment** (« Ajouter un établissement ») |
| **Banking & Treasury** (« Banque et trésorerie ») | Son compte principal, en lecture seule, et le nombre des autres. **Open Treasury** (« Ouvrir les comptes de trésorerie ») permet de les gérer |
| **Letterhead** (« En-tête ») | Ce que ses documents impriment en haut et en bas, en français et en anglais, avec **Save Wording and Brand** (« Enregistrer l'en-tête »). Une facture imprime un compte ouvert dans sa propre devise ; le compte choisi sous **Payment Block** (« Bloc de paiement ») passe en premier |
| **Renewals** (« Documents à renouveler ») | Ce qui a expiré ou expire bientôt : **Expired** (« Expiré »), **Due Now** (« À renouveler maintenant ») et **Approaching** (« Bientôt à renouveler ») |
| **Working Calendar** (« Calendrier de travail ») | Ses horaires d'ouverture et ses jours fériés, avec **Add a Holiday** (« Ajouter un jour férié ») et **Give This Entity Its Own Calendar** (« Donner à cette entité son propre calendrier ») |
| **Public Story** (« Présentation publique ») | Si votre site web public la présente, et ce qu'il en dit |

[Vidéo : la page d'une société, ses chiffres et ses onglets](video:mdp2-your-companies@00:25)
[Vidéo : modifier ses informations](video:mdp2-your-companies@01:39)
[Vidéo : son papier à en-tête](video:mdp2-your-companies@03:42)
[Vidéo : ses comptes bancaires, depuis Treasury](video:mdp2-your-companies@04:13)

### Ajouter une entité juridique {#mdp-entity-new needs="MOD-01 create"}

1. Ouvrez [Master Data · Corporate Entities](/master/corporate-entities) (« Données de base · Entités juridiques »).
2. Appuyez sur **New Entity** (« Nouvelle entité »).
3. Remplissez au moins le **Code**, une clé courte placée en tête de ses références (elle ne peut pas être modifiée
   plus tard), et la **Legal Name** (« Raison sociale »). Le reste peut suivre : son pays et sa **Legal
   Form** (« Forme juridique »), son contact, son **Registered Office** (« Siège social »), sa constitution et son capital, son **Document Prefix**
   (« Préfixe de document »), son **Accounting Framework** (« Référentiel comptable »), sa **Default Currency** (« Devise par défaut »), son **Payroll Country** (« Pays de paie »),
   **VAT Registered** (« Assujettie à la TVA »), **VAT on Deposits** (« TVA sur les acomptes ») et sa **Parent Entity** (« Société mère ») dans votre groupe. Le **Document Prefix** ouvre les numéros propres
   à la société, donc chaque société a le sien : `SBX` et `SBX-DE`, par exemple.
   Ne choisissez **Yes** (« Oui ») pour **VAT on Deposits** qu'une fois que votre comptable l'a confirmé : la TVA
   sur l'acompte d'un client est alors comptabilisée le jour où l'argent arrive.
4. Choisissez l'**Opening Status** (« Statut initial ») : **Draft** (« Brouillon ») pour la compléter plus tard, **Pending Review** (« À vérifier ») ou **Active** (« Actif »).
5. Appuyez sur **Create Entity** (« Créer l'entité »). Sa page s'ouvre.

### Changer le statut d'une entité {#mdp-entity-status needs="MOD-01 edit"}

1. Ouvrez l'entité, appuyez sur le ⋮ puis sur **Change Status** (« Changer le statut »).
2. Choisissez le **New Status** (« Nouveau statut »). Seuls les passages autorisés depuis son statut actuel
   sont proposés. **Archived** (« Archivée ») est marqué **Permanent**.
3. Écrivez le **Reason** (« Motif »). Il est enregistré dans le journal d'audit.
4. Appuyez sur **Update Status** (« Mettre à jour le statut »). Dans LIVE, l'écran affiche **Sent for
   approval** (« Envoyé pour approbation ») et le changement attend votre approbateur.

[Vidéo : changer le statut d'une entité](video:mdp2-your-companies@01:57)

### Son calendrier des déclarations {#mdp-filing}

Le **Filing Calendar** (« Calendrier des déclarations »), dans **Tax & Jurisdiction** (« Fiscalité et déclarations »), liste les déclarations obligatoires que doit la société,
établies à partir de ses immatriculations fiscales : une *VAT Return* chaque mois, par exemple, due le jour
indiqué par son immatriculation.

![L'immatriculation fiscale d'une entité et son calendrier des déclarations](shot:mdp-entity-filing)

| Colonne | Ce qu'elle montre |
|---|---|
| **Obligation** | Ce qui est dû et dans quel pays |
| **Period** (« Période ») | Le mois ou le trimestre concerné |
| **Due** (« Échéance ») | Le jour où elle doit être déposée |
| **Responsible** (« Responsable ») | Le collègue qui la dépose |
| **Status** (« Statut ») | **Pending** (« À faire »), **Done** (« Faite ») ou **Waived** (« Dispense accordée ») |

[Vidéo : une immatriculation fiscale et son calendrier des déclarations](video:mdp2-your-companies@02:23)
[Vidéo : le calendrier des déclarations sur un téléphone](video:mdp2-your-companies@03:25)

### Tenir le calendrier des déclarations {#mdp-filing-keep needs="MOD-01 edit"}

1. Ajoutez d'abord l'immatriculation fiscale de la société : **Add Tax Registration** (« Ajouter une
   immatriculation ») dans **Tax & Jurisdiction** (« Fiscalité et déclarations »), avec son impôt, son numéro, son régime et sa
   périodicité de déclaration.
2. Appuyez sur **Generate Now** (« Générer maintenant ») pour mettre le calendrier à jour immédiatement. Il se
   met aussi à jour chaque nuit.
3. Sur une ligne, appuyez sur **Assign** (« Attribuer ») pour désigner qui la dépose, sur **Mark Done**
   (« Marquer comme faite ») une fois qu'elle est déposée, ou sur **Waive** (« Dispenser du dépôt ») avec la
   raison quand elle n'est pas due.

[Vidéo : Assign, Mark Done et Waive](video:mdp2-your-companies@03:02)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Sent for approval (« Envoyé pour approbation ») | Le changement de statut attend votre approbateur (LIVE seulement) | Rien |
| Removed. (« Retiré. ») | Une ligne a été retirée après votre confirmation | Rien |

#### Voir aussi

- [Tax](/master/tax-jurisdictions)
- [Mettre à jour les taux après une nouvelle loi de finances](#rates-where)

```legend mdp-clients
1: Cherche parmi tous les clients
2: Ajoute un client
3: Tout ce que vous pouvez faire d'autre sur cette fiche
4: Modifie ses informations
```

```legend mdp-client-new
1: Le nom inscrit sur son extrait du registre du commerce
2: Son numéro de contribuable, ou No NIU
```

```legend mdp-client-page
1: Activer, désactiver, bloquer et le reste
2: Ses documents et leurs scans
3: Son chargé de clientèle
```

```legend mdp-client-documents
1: Ajoute un document
2: Un document, son scan et s'il a été contrôlé par rapport à l'original
```

```legend mdp-client-signatory
1: Part d'une personne que vous connaissez déjà
2: Les documents que cette personne peut signer, une case pour chacun
```

```legend mdp-client-actions
1: Active la fiche une fois Required to Activate vide
2: Supprime un brouillon jamais utilisé
```

```legend mdp-pending-change
1: Ce qui attend votre approbateur, et qui l'a demandé
2: Applique la modification
3: Refuse la modification, avec la raison
```

```legend mdp-suppliers
1: Ajoute un fournisseur
2: La façon dont il est payé
```

```legend mdp-import
1: Le modèle Excel
2: Charger le fichier rempli
```

```legend mdp-entity
1: Ajoute l'une de vos sociétés
2: Modifie ses informations
3: Change Status et le reste
```

```legend mdp-entity-filing
1: Met le calendrier à jour
2: Désigne qui dépose la déclaration
3: Enregistre que la déclaration a été déposée
4: Indique qu'elle n'est pas due, avec la raison
```
