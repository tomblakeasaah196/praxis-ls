---
title: Bibliothèque
summary: Tous les documents classés dans Praxis au même endroit : en trouver un, l'ouvrir, importer un fichier ou une nouvelle version, retirer ce qui ne sert plus et le restaurer depuis la corbeille pendant 30 jours.
---

La bibliothèque contient chaque document classé dans Praxis, où qu'il ait été classé : la licence d'un
client, la carte de contribuable d'un fournisseur, les statuts de votre propre société, le CV d'un employé,
le connaissement d'un dossier d'opérations, une facture, un bulletin de paie, la pièce jointe d'un e-mail.
Chacun n'y figure qu'une fois, sous le nom de la fiche à laquelle il appartient : vous le trouvez sans
savoir où il a été classé.

La bibliothèque a deux onglets : **Documents**, où vous trouvez, ouvrez et classez les documents, et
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
| Les domaines | **Finance**, **Sales** (« Ventes »), **Operations** (« Opérations »), **Procurement** (« Achats »), **HR** (« RH »), **Company** (« Société ») : la partie de l'entreprise à laquelle appartient un document |
| La liste | Chaque document par son nom, avec son type, son domaine et le jour de son ajout. **Expiring Soon**, **Expired** (« Expiré ») ou **Pending** apparaît à côté d'un document qui demande votre attention |
| **Upload Documents** (« Importer des documents ») | Classe de nouveaux documents ([Importer des documents](#lib-upload)) |

Un document est nommé d'après sa fiche : son type, son numéro et à qui il appartient, par exemple
*Business Licence / RCCM RC/DLA/1948/B/0012 · Brasseries du Cameroun SA*. Un fichier classé dans la seule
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
3. Appuyez sur **Open Record** (« Ouvrir la fiche ») pour aller à la fiche à laquelle il appartient, si
   vous pouvez l'ouvrir.

Sous l'aperçu :

| Partie | Ce qu'elle montre |
|---|---|
| **Belongs To** (« Rattaché à ») | La fiche, ou **Mail Subject** (« Objet du message ») pour la pièce jointe d'un e-mail |
| **Number** (« Numéro »), **File Name** (« Nom du fichier »), **Added** (« Ajouté »), **Added By** (« Ajouté par ») | Ce qu'est le fichier et qui l'a classé |
| **Expiry Date** (« Date d'expiration »), **Tags** (« Étiquettes ») | Quand il expire, et les mots avec lesquels il a été étiqueté |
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
   | **Document Type** (« Type de document ») | Ce qu'il est. Pour une fiche, les types de son registre. **Add Document Type** (« Ajouter un type de document ») ajoute un type, pour qui peut modifier le catalogue des frais | Pour une fiche |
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
2. Sur un ordre de transit ou un bon de livraison, appuyez sur **Correct This Paper** (« Corriger ce
   document »). Toute personne qui peut approuver ce document peut le faire.
3. Dites ce qui est corrigé, puis appuyez sur **Correct This Paper** (« Corriger ce document »).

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
| This paper is out for signature, so it cannot be changed. (« Ce document est en cours de signature, il ne peut donc pas être modifié. ») | Quelqu'un a le lien de signature | Annulez la demande de signature, ou utilisez **Correct This Paper** (« Corriger ce document ») |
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
2. Appuyez sur **Delete for Good** (« Supprimer définitivement ») sur la ligne du document.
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
3: Le supprime maintenant
```
