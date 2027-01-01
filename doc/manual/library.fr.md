---
title: Bibliothèque
summary: Tous les documents classés dans Praxis au même endroit : en trouver un, l'ouvrir, importer un fichier ou une nouvelle version, retirer ce qui ne sert plus et le restaurer depuis la corbeille pendant 30 jours. Et Apprendre, les textes officiels que chacun peut lire dans l'entreprise.
---

La bibliothèque contient chaque document classé dans Praxis, où qu'il ait été classé : la licence d'un
client, la carte de contribuable d'un fournisseur, les statuts de votre propre société, le CV d'un employé,
le connaissement d'un dossier d'opérations, une facture, un bulletin de paie, la pièce jointe d'un e-mail.
Chacun n'y figure qu'une fois, sous le nom de la fiche à laquelle il appartient : vous le trouvez sans
savoir où il a été classé.

La bibliothèque a trois onglets : **Documents**, où vous trouvez, ouvrez et classez les documents ;
**Learning** (« Apprendre »), les lois, règlements et règles que chacun peut lire dans l'entreprise ; et
**Trash** (« Corbeille »), où un document retiré attend 30 jours avant d'être supprimé définitivement.

## Qui peut faire quoi {#lib-access}

Vous voyez dans la bibliothèque ce que vos autres accès vous permettent d'ouvrir. Un bulletin de paie suit
la paie, le document d'un client suit les clients, le document d'un dossier d'opérations suit les
opérations, et la pièce jointe d'un e-mail suit les boîtes de réception que vous lisez. Chacun voit les
documents qu'il a lui-même importés et ceux qui le concernent.

Une [conversation certifiée](#sc-chat-certify) n'est vue que par la personne qui l'a imprimée, pas par un
administrateur ni par le CEO.

Voici les rôles avec lesquels démarre une nouvelle entreprise ; votre administrateur peut les modifier
dans [Control · Roles](/control/roles).

| Rôle | Importer | Retirer et restaurer | Supprimer définitivement | Activité |
|---|---|---|---|---|
| Super Admin | Oui | Tout document | Oui | Oui |
| Accountant | Oui | Les documents des fournisseurs et de vos propres sociétés | Non | Non |
| HR | Oui | Les documents du personnel | Non | Non |
| Finance, Management (« Comité de direction »), Operations, Sales et les autres rôles | Oui | Non | Non | Non |
| CEO | Oui | Tout document | Oui | Oui |

**Remove** (« Retirer ») n'est proposé sur un document qu'à une personne qui peut retirer ce genre de
document : qui peut supprimer des clients retire les documents d'un client, des fournisseurs ceux d'un
fournisseur, des entités juridiques ceux de vos propres sociétés, les RH ceux du personnel, et qui a un
accès complet à la bibliothèque retire n'importe quoi. L'onglet **Trash** (« Corbeille ») n'apparaît qu'à
une personne qui peut retirer quelque chose.

**Learning** (« Apprendre ») ne demande aucun droit particulier : toute personne qui peut se connecter lit et
télécharge ses textes. Qui peut importer y ajoute les textes de votre entreprise, et modifie ou retire ceux
qu'il a ajoutés ; le Super Admin et le CEO modifient ceux de tout le monde.

**Activity** (« Activité » : qui a ouvert, téléchargé ou importé quoi) est réservée aux administrateurs
de la bibliothèque, au Super Admin et au CEO. Qui a importé un fichier voit aussi l'activité de ce
fichier.

[Vidéo : la corbeille de la comptable](video:lib1-library@04:17)

## Documents {#lib-documents screen=/library/documents}

Documents liste les documents que vous pouvez ouvrir, du plus récent au plus ancien, avec celui que vous
choisissez ouvert à côté de la liste.

![La liste Documents et un document ouvert](shot:lib-documents)

| Partie | Ce qu'elle montre |
|---|---|
| **Documents**, **Recent** (« Récents »), **Mail Attachments** (« Pièces jointes »), **Activity** (« Activité ») | Ce que contient la liste : tous les documents, ceux que vous avez ouverts récemment, les pièces jointes des boîtes de réception que vous lisez, ou qui a fait quoi (administrateurs de la bibliothèque seulement, [La vue Activité](#lib-activity)) |
| Le champ de recherche | Trouve un document par son nom, son numéro, ou le client, le fournisseur ou la personne à qui il appartient |
| **More Filters** (« Plus de filtres ») | Affine encore la liste ([Trouver un document](#lib-find)) |
| Les tuiles | **All** (« Tous »), **Added This Month** (« Ajoutés ce mois-ci »), **Pending Review** (« À vérifier »), **Expiring Soon** (« Expire bientôt ») et **Signed** (« Signé »). Appuyez sur l'une pour n'afficher que ceux-là ; appuyez sur **All** pour retirer tous les filtres |
| **Sort by** (« Trier par ») | L'ordre de la liste. Dans **Recent**, la liste reste dans l'ordre où vous avez ouvert les documents |
| Les domaines | **Finance**, **Sales** (« Ventes »), **Operations** (« Opérations »), **Procurement** (« Achats »), **HR** (« RH »), **Company** (« Société ») : la partie de l'entreprise à laquelle appartient un document |
| La liste | Chaque document par son nom, avec son type, son domaine et le jour de son ajout. **Expiring Soon**, **Expired** (« Expiré ») ou **Pending** apparaît à côté d'un document qui demande votre attention |
| **Upload Documents** (« Importer des documents ») | Classe de nouveaux documents ([Importer des documents](#lib-upload)) |

Un document est nommé d'après sa fiche : son type, son numéro et à qui il appartient, par exemple
*Business Licence / RCCM RC/DLA/2016/B/0417 · Brasseries Mont Fébé SA*. Un fichier classé dans la seule
bibliothèque garde le titre qu'on lui a donné.

Un document ouvert depuis Ctrl+K, une notification ou l'IA Praxis s'ouvre ici, même s'il n'est pas sur la page
de la liste que vous voyez.

Sur un téléphone, la liste occupe tout l'écran et les tuiles forment une seule rangée que vous faites
défiler sur le côté. Appuyez sur un document pour l'ouvrir, puis sur retour pour revenir à la liste.

[Vidéo : la liste des documents](video:lib1-library@00:27)
[Vidéo : la bibliothèque sur un téléphone](video:lib1-library@04:31)

### D'où viennent les documents {#lib-sources}

Vous n'avez pas à classer un document deux fois. Ce qui est classé sur une fiche apparaît ici de
lui-même :

| Où il a été classé | Où il apparaît dans la bibliothèque |
|---|---|
| Les documents d'un client ou d'un fournisseur ([Documents et scans](#mdp-documents)) | Nommé par le type et le numéro du document, sous **Company** (« Société ») |
| Les documents de votre propre société, sur une entité juridique | De même, sous **Company** |
| Les documents d'un employé, sur sa fiche ou envoyés par son lien | Nommé par le type du document, sous **HR** (« RH ») |
| Les documents d'un dossier d'opérations | Sous **Operations** (« Opérations »), avec **Open Record** (« Ouvrir la fiche ») vers le dossier |
| Les factures, devis, bons de commande, bulletins de paie et les autres documents que Praxis imprime | Sous leur domaine, nommés par leur numéro |
| La pièce jointe d'un e-mail | Dans **Mail Attachments** (« Pièces jointes »), nommée par son fichier et l'objet de l'e-mail |
| Une copie certifiée d'e-mails | Dans **Mail Attachments** (« Pièces jointes »), avec l'objet des e-mails, pour qui peut lire la conversation ([Créer une copie certifiée](#sc-mail-certified)) |
| **Upload Documents** (« Importer des documents »), ici | Sous le domaine que vous avez choisi |

[Vidéo : rien n'est classé deux fois](video:lib1-library@01:03)

### Trouver un document {#lib-find}

1. Ouvrez [Library · Documents](/library/documents).
2. Tapez un nom, un numéro ou une partie dans le champ de recherche. Un document dont le numéro correspond
   exactement s'ouvre aussitôt.
3. Pour affiner la liste, appuyez sur une tuile ou un domaine.
4. Pour le reste, appuyez sur **More Filters** (« Plus de filtres »). ![More Filters](shot:lib-filters)

   | Filtre | Ce qu'il garde |
   |---|---|
   | **Document Type** (« Type de document ») | Un seul type |
   | **Belongs To** (« Rattaché à ») | Les documents d'une **Corporate Entity** (« Entité »), d'un **Client**, d'un **Supplier** (« Fournisseur »), d'un **Employee** (« Employé ») ou d'un **Operations File** (« Dossier d'opérations ») |
   | **Added From** (« Ajouté à partir du »), **Added To** (« Ajouté jusqu'au ») | Ajoutés entre deux jours |
   | **Status** (« Statut ») | **Verified** (« Vérifié »), **Pending Review** (« À vérifier ») ou **Archived** (« Archivé »). Les documents archivés n'apparaissent qu'ici |
   | **Expiry** (« Expiration ») | **Expiring Soon** (« Expire bientôt », dans les 60 jours) ou **Expired** (« Expiré ») |
   | **Format** | PDF, **Image** ou **Office File** (« Fichier Office ») |
   | **Added By Me** (« Ajoutés par moi ») | Seulement ce que vous avez importé |
   | **Signed** (« Signé ») | Seulement les documents signés |

5. Appuyez sur **Done** (« Terminé »). **More Filters** indique alors combien de filtres sont actifs.
   Appuyez sur **Clear Filters** (« Effacer les filtres ») pour les retirer tous.

[Vidéo : trouver un document](video:lib1-library@01:11)

### Ouvrir un document {#lib-open}

1. Dans [Library · Documents](/library/documents), appuyez sur un document. Il s'ouvre à côté de la
   liste, avec un aperçu. ![Un document ouvert](shot:lib-document)
2. Appuyez sur **Download** (« Télécharger ») pour enregistrer le fichier. Il est enregistré sous le nom
   que montre la liste.
3. Appuyez sur **Full Screen** (« Plein écran »), au-dessus de l'aperçu d'un PDF, pour le lire sur tout
   l'écran ([Lire sur tout l'écran](#lib-reader)).
4. Appuyez sur **Open Record** (« Ouvrir la fiche ») pour aller à la fiche à laquelle il appartient, si
   vous pouvez l'ouvrir.

Sous l'aperçu :

| Partie | Ce qu'elle montre |
|---|---|
| **Belongs To** (« Rattaché à ») | La fiche, ou **Mail Subject** (« Objet du message ») pour la pièce jointe d'un e-mail |
| **Number** (« Numéro »), **File Name** (« Nom du fichier »), **Added** (« Ajouté »), **Added By** (« Ajouté par ») | Ce qu'est le fichier et qui l'a classé |
| **Expiry Date** (« Date d'expiration »), **Tags** (« Étiquettes ») | Quand il expire, et les mots avec lesquels il a été étiqueté |
| **Original File** (« Fichier d'origine ») | Un PDF lourd est allégé à l'importation. Le fichier tel qu'il a été envoyé peut être téléchargé ici pendant 30 jours |
| **Version** | De quelle version il s'agit |
| **Versions** | Toutes les versions, de la plus récente à la plus ancienne. Appuyez sur une version antérieure pour la voir |
| **Signatures** | Qui l'a signé, pour un document signé. Un administrateur de la bibliothèque peut **Revoke** (« Révoquer ») une signature, en donnant la raison |
| **Activity** (« Activité ») | Qui l'a ouvert, téléchargé ou remplacé, pour un administrateur de la bibliothèque ou la personne qui l'a importé |

![Les versions d'un document](shot:lib-versions)

[Vidéo : ouvrir un document](video:lib1-library@01:19)

### Importer des documents {#lib-upload needs="MOD-64 create"}

1. Dans [Library · Documents](/library/documents), appuyez sur **Upload Documents** (« Importer des
   documents »). ![Upload Documents](shot:lib-upload)
2. Sous **Files** (« Fichiers »), choisissez un ou plusieurs fichiers : un PDF, une image, un fichier texte
   ou Office, jusqu'à 25 Mo chacun. Chaque fichier montre un aperçu et sa progression.
3. Choisissez à quoi il appartient, dans **Belongs To** (« Rattaché à ») :

   | Choix | Ce qu'il fait |
   |---|---|
   | **No Record** (« Aucune fiche ») | Le classe dans la seule bibliothèque |
   | **Corporate Entity** (« Entité »), **Client**, **Supplier** (« Fournisseur »), **Employee** (« Employé ») | Le classe parmi les documents de cette fiche : il apparaît aussi dans l'onglet Documents de la fiche. Proposé seulement si vous pouvez modifier ce registre |
   | **Operations File** (« Dossier d'opérations ») | Le classe sur un dossier d'opérations |

4. Remplissez le reste :

   | Champ | Ce qu'il faut saisir | Obligatoire |
   |---|---|---|
   | **Document Type** (« Type de document ») | Ce qu'il est. Pour une fiche, les types de son registre. **Add Document Type** (« Ajouter un type de document ») ajoute un type, pour qui peut modifier les référentiels d'exploitation | Pour une fiche |
   | **Area** (« Domaine ») | La partie de l'entreprise à laquelle il appartient, pour un fichier de la seule bibliothèque ou d'un dossier d'opérations | Oui, dans ce cas |
   | **Title** (« Titre ») | Son nom, pour un seul fichier de la seule bibliothèque | Oui, dans ce cas |
   | **Document Number** (« Numéro du document ») | Le numéro du document lui-même, pour le document d'une fiche | Non |
   | **Expiry Date** (« Date d'expiration ») | Quand il cesse d'être valable, par exemple `31/12/2027`. La bibliothèque prévient 60 jours avant | Non |
   | **Tags** (« Étiquettes ») | Des mots pour le retrouver, séparés par des virgules | Non |

5. Appuyez sur **Upload** (« Importer »). Chaque fichier affiche sa progression. Quand tous sont arrivés, la
   fenêtre se ferme et un message dit ce qui est arrivé.

[Vidéo : importer un document](video:lib1-library@02:04)

### Importer une nouvelle version {#lib-new-version needs="MOD-64 create"}

1. Ouvrez le document.
2. Appuyez sur **Upload New Version** (« Nouvelle version »).
3. Choisissez le fichier et appuyez sur **Upload** (« Importer »).

Le nouveau fichier prend la place de l'ancien dans la liste. L'ancien reste sous **Versions**. La pièce
jointe d'un e-mail, un document archivé et un [document signé](#lib-signed) n'ont pas de nouvelle
version.

[Vidéo : les versions et une nouvelle version](video:lib1-library@01:44)

### Les documents signés {#lib-signed}

Quand la dernière personne a signé un document, par exemple un ordre de transit, un bon de livraison ou un
contrat, son PDF est classé ici tout seul. Ce fichier ne change plus jamais. C'est lui que tout le monde
ouvre, imprime et envoie, et c'est à lui que le code imprimé sur le document est comparé.

Un document signé ne peut pas être modifié, et aucun fichier ne peut être importé à sa place. Pour le
corriger :

1. Ouvrez sa fiche. Sur le document, **Open Record** (« Ouvrir la fiche ») vous y mène.
2. Sur un ordre de transit ou un bon de livraison, appuyez sur le cadenas ouvert, **Request Unlock**
   (« Demander le déverrouillage »). Toute personne qui peut approuver ce document peut le faire.
3. Donnez le motif sous **Reason** (« Motif »), puis appuyez sur **Unlock and Edit** (« Déverrouiller et
   modifier »). Son formulaire s'ouvre. Rien ne change tant que vous n'enregistrez pas votre correction.

Il redevient un brouillon, version 2, avec le même numéro, puis il est approuvé et signé à nouveau. La
première version reste sur la fiche, dans l'onglet **Signatures**, sous **Earlier Versions** (« Versions
précédentes ») : **View Signed File** (« Voir le fichier signé ») l'ouvre. Toute personne qui scanne son
code lit qu'elle a été remplacée, par quelle version et quand.

Les autres documents gardent leur propre moyen : un avoir pour une facture, **Revise** (« Réviser ») pour un
devis, **Request Unlock** (« Demander le déverrouillage ») pour un chiffrage ou un bon de commande, un
avenant pour un contrat.

| Message | Ce qu'il veut dire | Ce qu'il faut faire |
|---|---|---|
| This paper is signed, so it cannot be changed. (« Ce document est signé, il ne peut donc plus être modifié. ») | Quelqu'un l'a signé | Le message dit comment le corriger |
| This paper is out for signature, so it cannot be changed. (« Ce document est en cours de signature, il ne peut donc pas être modifié. ») | Quelqu'un a le lien de signature | Annulez d'abord la demande de signature |
| This paper is still a draft. (« Ce document est encore un brouillon. ») | Il a été envoyé à signer trop tôt | Émettez-le d'abord |

### Retirer des documents {#lib-remove needs="MOD-64 delete or MOD-03 delete or MOD-04 delete or MOD-01 delete or MOD-12 delete"}

Un document retiré va dans la [corbeille](#lib-trash), d'où il peut être restauré pendant 30 jours.

1. Dans [Library · Documents](/library/documents), cochez les documents à retirer. **Select All** (« Tout
   sélectionner ») coche tous les documents de la page que vous pouvez retirer. Eux seuls ont une case.
2. Appuyez sur **Remove** (« Retirer », il indique combien). Pour retirer celui qui est ouvert, appuyez
   sur **Remove** à côté de **Download** (« Télécharger »).
3. Lisez la confirmation et appuyez sur **Remove**. Le document quitte la liste aussitôt, et le suivant
   s'ouvre à sa place. ![La confirmation de Remove](shot:lib-remove)

La confirmation indique ce qui se passe d'autre :

- Le document d'un client, d'un fournisseur, d'une entité juridique ou d'un employé quitte aussi l'onglet
  Documents de cette fiche. La conformité d'un client ou d'un fournisseur est vérifiée à nouveau.
- Un document comptable, de paie, d'emploi ou signé est signalé comme un document légal, que la loi vous
  demande de conserver. Vous pouvez quand même le retirer.
- Un e-mail qui porte le fichier garde sa pièce jointe.

Une conversation certifiée ne peut pas être retirée : c'est à cette copie qu'un exemplaire imprimé est
comparé.

Un document du personnel retiré sur la fiche même de l'employé va dans la corbeille de la même façon.

[Vidéo : retirer un document](video:lib1-library@02:46)

### La vue Activité {#lib-activity needs="MOD-64 approve"}

1. Dans [Library · Documents](/library/documents), appuyez sur **Activity** (« Activité »).
2. Appuyez sur **Opened** (« Ouvert »), **Downloaded** (« Téléchargé »), **Uploaded** (« Importé »),
   **New Version** (« Nouvelle version ») ou **Archived** (« Archivé ») pour ne voir que cela, ou sur
   **All** (« Tous »). ![La vue Activité](shot:lib-activity)
3. Appuyez sur une ligne pour ouvrir son document.

[Vidéo : la vue Activité](video:lib1-library@03:20)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Moved to the Trash. | Le document est dans la corbeille | Restaurez-le depuis la [corbeille](#lib-trash) dans les 30 jours si besoin |
| 2 moved to the Trash. 1 could not be removed. | Certains documents sont partis, d'autres non | Ouvrez celui qui reste pour savoir pourquoi |
| You may not remove this document. | Vous ne pouvez pas retirer ce genre de document | Demandez à qui peut le retirer |
| That document is already in the Trash. | Quelqu'un l'a retiré avant vous | Rien |
| A certified conversation is kept and cannot be removed. | C'est à cette copie qu'un exemplaire imprimé est comparé | Rien |
| This file is not a PDF, an image, or an Office document | Le type du fichier n'est pas accepté | Enregistrez-le en PDF ou en image et importez-le à nouveau |
| File is empty | Le fichier n'a pas de contenu | Choisissez le bon fichier |
| A newer version of this file exists. Replace that one. | Quelqu'un a importé une version depuis que vous l'avez ouvert | Ouvrez la version la plus récente et appuyez sur **Upload New Version** (« Nouvelle version ») |
| Some files did not upload. Try again. | Un fichier n'est pas arrivé au serveur | Appuyez à nouveau sur **Upload** (« Importer ») |
| Customs Brokerage Agreement 2027 is in the Library. | Le fichier que vous avez titré est arrivé | Rien |
| 3 documents are in the Library. | Tous les fichiers choisis sont arrivés | Rien |
| No documents match | Rien ne correspond à votre recherche ou à vos filtres | Appuyez sur **Clear Filters** (« Effacer les filtres ») |

## Apprendre {#lib-learning screen=/library/learning}

Learning (« Apprendre ») contient les textes officiels que chacun peut lire dans l'entreprise : lois,
règlements et règles, par thème. Chacun indique son édition, sa date et d'où il vient. Certains sont fournis
avec Praxis et sont les mêmes pour toutes les entreprises, marqués **Included** (« Inclus ») ; votre entreprise
ajoute les siens, marqués **Added by Us** (« Ajouté par nous »).

| Partie | Ce qu'elle montre |
|---|---|
| **To Read** (« À lire ») | Les textes que quelqu'un vous a demandé de lire, avec le jour limite. Affiché seulement quand il y en a un |
| Les thèmes | **All Topics** (« Tous les thèmes »), ou un seul : la douane, par exemple |
| **Region** (« Région »), **Added By** (« Ajouté par ») | Seulement les textes d'une région ou d'un pays, et seulement ceux qui sont inclus ou les vôtres |
| Le champ de recherche | Trouve un texte par son nom, sa région, son édition ou sa source, en français ou en anglais |
| La liste | Les textes par thème, chacun avec sa région et son édition. **Search Being Prepared** (« Recherche en préparation ») apparaît sur un scan dont les mots sont encore en cours de lecture |
| Le texte ouvert | **Read** (« Lire »), **Download** (« Télécharger »), et **Ask to Read** (« Demander de lire ») pour qui peut le demander à d'autres. Puis sa **Source**, sa date, **Date of the Text** (« Date du texte »), et ses langues, **Languages** (« Langues ») |
| **Earlier Editions** (« Éditions antérieures ») | Les éditions qu'une plus récente a remplacées. On peut encore les lire, et elles sont marquées **Replaced** (« Remplacée ») |
| **Who Has Read** (« Qui a lu »), **Add a Document** (« Ajouter un document ») | Affichés à qui peut demander à d'autres de lire, et à qui peut ajouter un texte |

Un texte en deux langues s'ouvre dans la vôtre : **FR** et **EN** la changent. Un texte qui n'existe que dans une
langue le dit.

### Lire sur tout l'écran {#lib-reader}

1. Dans [Library · Learning](/library/learning), appuyez sur un texte, puis sur **Read** (« Lire »). Dans
   Documents, ouvrez un PDF et appuyez sur **Full Screen** (« Plein écran »).
   ![Un document lu sur tout l'écran](shot:lib-reader)
2. Utilisez la barre du haut :

   | Partie | Ce qu'elle fait |
   |---|---|
   | Le bouton de gauche | Ouvre **Chapters** (« Chapitres »), les chapitres du texte, et **Highlights** (« Surlignages »), les phrases que vous avez marquées. Appuyez sur l'une d'elles pour y aller |
   | **Search in this text** (« Rechercher dans ce texte ») | Trouve un mot et compte où il se trouve. Les deux flèches passent de l'un à l'autre |
   | Le numéro de page | Tapez une page pour y aller |
   | **Zoom In** (« Zoom avant »), **Zoom Out** (« Zoom arrière »), **Fit Width** (« Pleine largeur ») | La taille de la page |
   | **Listen** (« Écouter ») | Lit la page à voix haute ([Écouter un texte](#lib-reader-listen)) |
   | **My Notes** (« Mes notes ») | Ouvre vos notes à côté de la page |
   | **Dark Pages** (« Pages sombres ») | Des mots blancs sur des pages sombres |
   | Le ⋮ | **Copy Link to This Page** (« Copier le lien vers cette page »), **Download** (« Télécharger »), et pour un texte de Learning **Ask to Read** (« Demander de lire ») |

3. Appuyez sur **Exit Full Screen** (« Quitter le plein écran ») pour revenir.

Le texte s'ouvre la fois suivante à la page où vous vous étiez arrêté. Sur un téléphone, **Chapters**,
**Listen**, **My Notes** et **Highlights** sont en bas.

Un scan peut se lire aussitôt. Praxis en lit les mots en arrière-plan, et la recherche fonctionne une fois que
c'est fait : l'écran dit combien de temps il reste.

### Marquer une phrase ou la garder {#lib-reader-highlight}

1. Sélectionnez des mots sur une page.
2. Appuyez sur une couleur pour les surligner, ou sur **Add to My Notes** (« Ajouter à Mes notes ») pour garder
   la phrase dans vos notes, avec le texte et sa page
   ([Garder une phrase d'un document](#ws-notes-from-document)).

Vous seul voyez vos surlignages. Appuyez sur l'un d'eux dans la page pour changer sa couleur, ou sur **Remove
Highlight** (« Retirer le surlignage »).

### Écouter un texte {#lib-reader-listen}

1. Appuyez sur **Listen** (« Écouter »). La lecture part du haut de la page et passe à la suivante, en éclairant
   chaque phrase lue. Pour n'entendre qu'une phrase, sélectionnez-la et appuyez sur **Listen** à côté.
2. Appuyez sur **Pause** (« Suspendre ») et **Go On** (« Continuer »), ou sur **Stop** (« Arrêter »).

La voix est celle de votre téléphone ou de votre ordinateur, et ne coûte rien.

### Demander à des personnes de lire un texte {#lib-ask}

Un responsable le demande à sa propre équipe. Qui gère Training & SOPs (« Formations et procédures »), et le CEO, le
demandent à tout le monde.

1. Ouvrez le texte dans [Library · Learning](/library/learning) et appuyez sur **Ask to Read** (« Demander de
   lire »).
2. Choisissez **The Whole Text** (« Tout le texte ») ou **Some Pages** (« Quelques pages »), avec la première et
   la dernière page.
3. Sous **Who Should Read It** (« Qui doit le lire »), cochez les personnes. Une personne sans accès à Praxis ne
   peut pas être sollicitée.
4. Remplissez **To Read By** (« À lire pour le »), et ajoutez un message si vous le souhaitez.
5. Appuyez sur le bouton, qui dit à combien de personnes vous le demandez, par exemple *Ask 3 People*
   (« Demander à 3 personnes »).

Chaque personne reçoit une tâche pour ce jour, et un rappel la veille. Elle ouvre le texte, le lit, et appuie
sur **Mark as Read** (« Marquer comme lu ») au-dessus de la page : sa tâche est faite.

**Who Has Read** (« Qui a lu »), en haut de Learning, liste ce que vous avez demandé et qui l'a lu ou pas encore.
Qui peut le demander à tout le monde y voit les demandes de chacun.
Sous une demande, **Stop Asking** (« Ne plus demander ») retire la tâche à celles qui ne l'ont pas lu. Vous
recevez une notification quand tout le monde a lu.

### Ajouter un texte de votre entreprise {#lib-learning-add needs="MOD-64 create"}

1. Dans [Library · Learning](/library/learning), appuyez sur **Add a Document** (« Ajouter un document »).
   ![Add a Document](shot:lib-learning-add)
2. Donnez son nom en anglais, **Name in English** (« Nom en anglais »), en français, **Name in French** (« Nom en
   français »), ou les deux. Choisissez son **Topic** (« Thème ») et sa **Region** (« Région »), et appuyez sur
   **Continue** (« Continuer »).
3. Ajoutez le PDF, de 50 Mo au plus, et un second pour l'autre langue s'il y en a un. Praxis en lit les mots pour
   trouver sa langue : corrigez **Language** (« Langue ») si elle est fausse.
4. Dites sous **Source** qui l'a publié, par exemple un ministère ou votre propre entreprise. Donnez son
   **Edition** (« Édition ») et sa date, **Date of the Text** (« Date du texte »), s'il en a.
5. Appuyez sur **Publish** (« Publier »). Jusque-là, le texte est un **Draft** (« Brouillon ») que voit
   seulement qui peut ajouter un texte.

Ce qui manque encore est listé sous **Before Publishing** (« Avant de publier »).

Sur un texte que vous avez ajouté :

| Bouton | Ce qu'il fait |
|---|---|
| **Edit** (« Modifier ») | Corrige son nom, son thème ou sa source |
| **New Edition** (« Nouvelle édition ») | Prépare l'édition suivante. **Publish and Replace** (« Publier et remplacer ») la met à la place de l'ancienne pour tout le monde à la fois, et peut demander à ceux qui devaient lire l'ancienne de lire la nouvelle |
| **Unpublish** (« Dépublier ») | Plus personne ne le lit. Il reste en brouillon |
| **Remove** (« Retirer ») | L'envoie dans la [corbeille](#lib-trash) pour 30 jours |

Un PDF classé dans la seule bibliothèque peut être déplacé ici par qui peut le retirer : ouvrez-le dans Documents et appuyez sur **Move to
Learning** (« Déplacer vers Apprendre »). Il quitte Documents quand vous le publiez.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Nothing in Learning yet | Aucun texte n'y est encore | Appuyez sur **Add a Document**, si vous le pouvez |
| No documents match | Rien ne correspond à votre recherche ou à vos filtres | Appuyez sur **Clear Filters** (« Effacer les filtres ») |
| Search is being prepared. You can read in the meantime. | Les mots du texte sont en cours de lecture | Lisez-le maintenant, et cherchez plus tard |
| This text has no list of chapters. Search it, or go to a page. | Praxis n'y a pas trouvé de chapitres | Utilisez la recherche ou le numéro de page |
| That document is no longer in Learning. | Il a été retiré ou dépublié | Rien |
| Nobody to ask | Personne sous votre responsabilité n'a d'accès | Demandez à votre administrateur |
| This device could not read the page aloud. Try again in a moment. | La voix du téléphone ou de l'ordinateur n'a pas répondu | Appuyez à nouveau sur **Listen** |

## Corbeille {#lib-trash screen=/library/trash needs="MOD-64 delete or MOD-03 delete or MOD-04 delete or MOD-01 delete or MOD-12 delete"}

La corbeille liste ce qui a été retiré et peut encore revenir : les documents que vous pouvez retirer, du
plus récent au plus ancien.

![La corbeille](shot:lib-trash)

| Colonne | Ce qu'elle montre |
|---|---|
| **Document** | Le nom du document |
| **From** (« De ») | Le client, le fournisseur, la société ou la personne d'où il a été retiré |
| **Removed By** (« Retiré par »), **Removed** (« Retiré le ») | Qui l'a retiré, et quand |
| **Days Left** (« Jours restants ») | Les jours avant qu'il soit supprimé définitivement. **Today** (« Aujourd'hui ») est le dernier jour |

Les textes de votre entreprise retirés de [Learning](#lib-learning) ont leur propre liste en haut, pour qui peut
en ajouter.

Vous ne voyez que les genres de documents que vous pouvez retirer : un comptable voit les documents des
fournisseurs et ceux de vos propres sociétés, rien d'autre.

![La corbeille vue par un comptable](shot:lib-trash-accountant)

[Vidéo : la corbeille](video:lib1-library@03:43)

### Restaurer un document {#lib-restore}

1. Ouvrez [Library · Trash](/library/trash).
2. Appuyez sur **Restore** (« Restaurer ») sur la ligne du document.

Le document d'une fiche retourne sur sa fiche exactement comme il était : son numéro, ses dates, sa
vérification. Un fichier de la seule bibliothèque retourne dans la bibliothèque.

[Vidéo : restaurer un document](video:lib1-library@03:53)

### Supprimer un document définitivement {#lib-delete needs="MOD-64 delete"}

1. Ouvrez [Library · Trash](/library/trash).
2. Sur la ligne du document, appuyez sur le ⋮, puis sur **Delete for Good** (« Supprimer définitivement »).
3. Lisez la confirmation et appuyez sur **Delete for Good**.
   ![La confirmation de Delete for Good](shot:lib-delete)

> **Important:** Le fichier et sa fiche dans la bibliothèque sont supprimés aussitôt. Il ne peut plus
> être restauré ensuite.

Un fichier qu'un e-mail porte encore, ou sur lequel une signature a été faite, garde sa copie stockée pour
cet e-mail ou cette signature. Il quitte la corbeille et ne revient jamais dans la bibliothèque.

[Vidéo : supprimer un document définitivement](video:lib1-library@04:00)

### Après 30 jours {#lib-purge}

Chaque nuit, Praxis supprime définitivement ce qui est dans la corbeille depuis 30 jours, dans LIVE comme
dans TEST. Rien ne le demande avant. Restaurez un document avant que ses **Days Left** (« Jours
restants ») soient écoulés.

[Vidéo : la suppression de chaque nuit](video:lib1-library@04:11)

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Business Licence 2023 is back on its record. | Le document est de retour sur sa fiche | Rien |
| Port Tariff 2025 is back in the Library. | Le fichier est de retour dans la bibliothèque | Rien |
| Port Tariff 2025 is deleted for good. | Il n'existe plus | Rien |
| The corporate entity this document belonged to no longer exists, so it cannot be put back. | Sa fiche a été supprimée entre-temps | Téléversez le fichier à nouveau là où il doit être |
| This document is already back on its record. | Quelqu'un l'a restauré avant vous | Rien |
| That document is not in the Trash. | Il a été restauré ou supprimé entre-temps | Rien |
| Nothing in the Trash matches | Rien ne correspond à votre recherche | Videz le champ de recherche |
| Port Security Rules is back in Learning. | Le texte est de retour dans Learning, tel qu'il était | Rien |
| The Trash is empty | Rien n'a été retiré ces 30 derniers jours | Rien |

#### Voir aussi

- [Documents et scans](#mdp-documents) : les documents d'un client ou d'un fournisseur.
- [Control · Roles](/control/roles) : qui peut retirer des documents.

```legend lib-documents
1: Ce que contient la liste
2: Trouve par nom, numéro ou partie
3: Affine encore la liste
4: La partie de l'entreprise
5: Classe de nouveaux documents
```

```legend lib-document
1: Enregistre le fichier
2: Va au client
3: Le remplace par un fichier plus récent
4: L'envoie dans la corbeille
```

```legend lib-reader
1: Trouve un mot
2: Vos notes à côté de la page
3: Des mots blancs sur des pages sombres
4: Retour au document
```

```legend lib-learning-add
1: Une seule langue suffit
2: Sa place dans la liste
3: Ajoutez ensuite le PDF
```

```legend lib-upload
1: La fiche sur laquelle il est classé
2: Ce qu'il est
3: Sa place dans l'entreprise
```

```legend lib-activity
1: Une seule sorte d'action
```

```legend lib-trash
1: Trouve un document retiré
2: Le remet là où il était
3: Avant sa suppression définitive
```
