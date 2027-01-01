---
title: Paramètres et administration
summary: L'apparence de votre entreprise sur chaque écran, la page de connexion, l'application installée et le site public ; la forme des numéros de documents ; les cadres de signature imprimés ; l'impression des documents ; les appels ; et les modules dont dispose votre entreprise.
---

Settings & Admin est l'endroit où l'administrateur de votre entreprise fait de Praxis l'outil de votre
entreprise : ses couleurs et son logo sur chaque écran, sa page de connexion, son application installée et
son site public. C'est aussi là que se règle la forme des numéros de documents et l'apparence des documents
imprimés, et que vous voyez les modules dont dispose votre entreprise. Chacun ouvre **Calls** (« Appels »)
ici pour ses propres préférences d'appel ; les autres onglets sont destinés aux personnes qui tiennent la
configuration de l'entreprise.

Ouvrez-le depuis le ruban : **Configure** (« Configuration »), puis **Settings & Admin** (« Paramètres
et administration »). Ses onglets se suivent dans cet ordre : **Appearance** (« Apparence »), **Login Screen** (« Écran
de connexion »), **App & PWA** (« Application et PWA »), **Website Pages** (« Pages du site »), **Numbering &
Signatures** (« Numérotation et signatures »), **Document Templates** (« Modèles de documents »), **Calls** et **Module Catalogue**
(« Catalogue des modules »).

## Qui peut faire quoi {#set-access}

Voici les rôles avec lesquels démarre une nouvelle entreprise ; votre administrateur peut les modifier dans
[Control · Roles](/control/roles).

| Rôle | Appearance, Login Screen, App & PWA, Numbering & Signatures, Document Templates, Module Catalogue | Website Pages | Calls |
|---|---|---|---|
| Super Admin | Voir et modifier | Voir, modifier et publier | Ses propres préférences, et les réglages d'appel de l'entreprise |
| Management (« Comité de direction ») | Voir | Voir | Ses propres préférences |
| CEO | Tout | Tout | Tout |
| Tous les autres rôles | Non affiché | Non affiché | Ses propres préférences |

Un bouton que vous ne pouvez pas utiliser n'est pas affiché. Une personne qui peut seulement consulter un
onglet voit chaque champ rempli et grisé, sans **Save Changes** (« Enregistrer les modifications »), sans
**Publish** (« Publier ») et sans **Set Starting Number** (« Fixer le numéro de départ »).

Le site web a sa propre autorisation, distincte du reste des paramètres : votre administrateur peut confier
le site à un collègue du marketing sans lui donner le reste des paramètres.

> **Important:** Appearance, Login Screen, App & PWA et Website Pages sont identiques en TEST et en LIVE.
> Un enregistrement dans l'un ou l'autre modifie la vraie apparence, la vraie page de connexion, la vraie
> application et le vrai site. Chacun de ces écrans affiche **Same in Test and Live.** (« Identique en Test
> et en Live. ») en haut.

[Vidéo : les onglets, et qui les voit](video:set1-settings-admin@00:31)

## Appearance {#set-appearance screen=/settings/appearance}

Appearance est l'apparence de votre entreprise dans Praxis : son nom, ses couleurs, ses logos et ses
polices. Elle s'applique à chaque écran, à la page de connexion, à l'application installée, aux documents
que Praxis imprime et aux e-mails qu'il envoie.

![L'onglet Appearance](shot:set-appearance)

| Élément | Ce que c'est |
|---|---|
| **Identity** (« Identité ») | **Display Name** (« Nom affiché »), le nom affiché dans toute l'application et sur la page de connexion, et **Theme Mode** (« Thème clair ou sombre ») |
| **Theme Mode** | **Dark** (« Sombre ») ou **Light** (« Clair ») : l'apparence de toute personne qui n'a pas choisi la sienne dans [My Appearance](/workspace/my-appearance). Les personnes qui ont choisi gardent leur choix |
| **Colours** (« Couleurs ») | Les couleurs de la marque : **Primary** (« Principal »), **Text on Primary** (« Texte sur la couleur principale »), **Secondary** (« Secondaire »), **Accent**, **Accent Deep** (« Accent foncé »), **Accent Glow** (« Accent lumineux »), **Info**, **Success** (« Succès »), **Warning** (« Avertissement ») et **Danger** |
| **Logos & Favicon** (« Logos et favicon ») | **Logo**, **Alt Logo** (« Logo alternatif », affiché à la place du logo dans le thème sombre : la barre latérale, la page de connexion, le pied de page du site et le portail client) et **Favicon**, la petite image de l'onglet du navigateur |
| **Typography & Shape** (« Typographie et forme ») | **Display Font** (« Police des titres »), **Body Font** (« Police du texte ») et **Mono Font** (« Police des chiffres et références »), et **Corner Radius** (« Arrondi des angles ») |
| **Email Subjects** (« Objets des e-mails ») | La forme de l'objet des e-mails qui portent un document ou demandent une signature : **Slashes** (« Barres obliques »), **Sentence** (« Phrase ») ou **Action First** (« Action en premier »), chacune avec un exemple |
| **Preview** (« Aperçu ») | Le rendu de vos choix ensemble, avant d'enregistrer |

### Modifier l'apparence de votre entreprise {#set-appearance-change needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Appearance](/settings/appearance).
2. Modifiez **Display Name** (« Nom affiché ») si le nom de votre entreprise a changé.
3. Sous **Colours** (« Couleurs »), saisissez une couleur en code hexadécimal avec son `#`, par exemple
   `#F5821F`, ou appuyez sur la pastille à côté pour en choisir une.
4. Sous **Logos & Favicon** (« Logos et favicon »), appuyez sur **Replace** (« Remplacer ») pour charger une nouvelle image,
   ou sur **Clear** (« Effacer ») pour la retirer. Un emplacement vide affiche **Drop an image or click to
   upload** (« Déposez une image ou cliquez pour l'importer »). La taille minimale est écrite dessous : une
   favicon demande au moins 512 pixels sur 512.
5. Sous **Typography & Shape** (« Typographie et forme »), choisissez une police dans chaque liste, ou cochez
   **Use a custom font stack** (« Utiliser une autre police ») pour saisir la vôtre.
6. Vérifiez l'**Preview** (« Aperçu »), puis appuyez sur **Save Changes** (« Enregistrer les
   modifications »).

Les autres personnes voient la nouvelle apparence la prochaine fois qu'elles ouvrent l'application. Les
documents imprimés à partir de ce moment portent le nouveau logo et la nouvelle couleur ; un document déjà
émis garde l'apparence avec laquelle il a été imprimé.

### Le logo imprimé {#set-appearance-printed}

Le logo choisi ici est votre logo principal. Une société peut aussi avoir le sien, choisi sur sa fiche dans
[Corporate Entities](#mdp-entities) (« Entités juridiques »). Sur les documents et les signatures e-mail, une société imprime :

1. son propre logo, si sa fiche en a un ;
2. le logo principal, si elle n'en a pas ;
3. son nom, s'il n'y a aucun logo.

**Which Logo Prints** (« Logo imprimé »), sous **Logos & Favicon** (« Logos et favicon »), nomme les sociétés qui impriment leur propre
logo. Changer le logo principal ne change pas leurs documents. Pour que l'une d'elles imprime le logo
principal, appuyez à côté d'elle sur **Use the Main Logo** (« Utiliser le logo principal »), puis de nouveau
sur **Use the Main Logo** pour confirmer. Son propre logo est retiré de sa fiche ; les copies déjà envoyées
ou classées ne changent pas.

### Choisir la forme des objets d'e-mail {#set-appearance-subjects needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Appearance](/settings/appearance) et allez à **Email Subjects** (« Objets des e-mails »).
2. Choisissez une forme. Chacune montre le même e-mail, écrit à sa façon :

| Forme | Exemple |
|---|---|
| **Slashes** (« Barres obliques ») | Ordre de transit // ABC-TRO-2027-0001 // Signature requise |
| **Sentence** (« Phrase ») | Ordre de transit ABC-TRO-2027-0001 : signature requise |
| **Action First** (« Action en premier ») | [Signature requise] Ordre de transit ABC-TRO-2027-0001 |

3. Appuyez sur **Save Changes** (« Enregistrer les modifications »).

Une entreprise qui n'a pas choisi a **Slashes**. Le choix vaut pour tout le monde et pour les prochains
e-mails : ordres de transit, bons de livraison, devis, demandes de signature avec leurs rappels et leurs
codes, bulletins de paie et contrats de travail signés. L'objet est dans la langue du document. Quand une
fenêtre vous laisse écrire l'objet avant l'envoi, elle s'ouvre sur celui-ci et vous pouvez le modifier.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Use a hex colour with its #, like #F5821F. | Une couleur n'est pas un code hexadécimal | Saisissez-la sous la forme `#` suivi de six caractères |
| Too small: this picture is 500 by 500 pixels. Load a larger one. (« Trop petite : cette image fait 500 sur 500 pixels. Chargez-en une plus grande. »), par exemple | La favicon serait floue, et un navigateur peut la refuser comme icône de l'application | Chargez une image carrée d'au moins 512 pixels sur 512 |
| The saved look did not load. | L'écran n'a pas pu lire l'apparence de votre entreprise | Rechargez la page |
| Leave without saving? | Vous quittez l'écran avec des modifications non enregistrées | Appuyez sur **Keep Editing** (« Continuer à modifier »), puis sur **Save Changes** |

[Vidéo : Appearance](video:set1-settings-admin@01:26)

## Login Screen {#set-login screen=/settings/login}

Login Screen est la page que vos collaborateurs voient avant de se connecter. Elle porte votre logo et vos
couleurs définis dans Appearance ; ici, vous choisissez ses textes et son image.

![L'onglet Login Screen](shot:set-login)

| Élément | Ce que c'est |
|---|---|
| **Words** (« Textes ») | **Headline** (« Titre ») et **Subtext** (« Sous-titre ») : les textes de la page de connexion. Laissés vides, la page affiche une phrase standard avec le nom de votre entreprise |
| **Layout** (« Mise en page ») | **Centered** (« Centrée »), le formulaire seul au milieu, ou **Split** (« En deux volets »), le formulaire à côté de votre image |
| **Background Image** (« Image d'arrière-plan ») | L'image derrière ou à côté du formulaire. **Replace** (« Remplacer ») en charge une autre ; **Clear** (« Effacer ») la retire |
| **Show Logo** (« Afficher le logo ») | Si votre logo apparaît au-dessus du formulaire |
| **Accent Override** (« Couleur d'accent spécifique ») | Une couleur propre à la page de connexion, quand elle doit différer de votre **Primary** (« Principal ») |

### Modifier la page de connexion {#set-login-change needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Login Screen](/settings/login).
2. Saisissez le **Headline** (« Titre ») et le **Subtext** (« Sous-titre »).
3. Choisissez **Centered** (« Centrée ») ou **Split** (« En deux volets »), et chargez une **Background Image**
   (« Image d'arrière-plan ») si vous le souhaitez.
4. Appuyez sur **Save Changes** (« Enregistrer les modifications »). Ouvrez la page de connexion dans une
   fenêtre privée pour la voir.

[Vidéo : la page de connexion](video:set1-settings-admin@02:05)

## App & PWA {#set-pwa screen=/settings/pwa}

App & PWA est l'apparence de Praxis une fois installé sur un téléphone ou un ordinateur : son icône, son
nom, son écran de démarrage et les messages liés à l'installation et au mode hors ligne. Il compte six
onglets.

![L'onglet App & PWA](shot:set-pwa)

| Onglet | Ce qu'il contient |
|---|---|
| **Icon** (« Icône ») | **App Icon** (« Icône de l'application »), l'image dont l'icône est tirée ; **Framing** (« Cadrage » : **Zoom**, **Safe-Zone Padding** (« Marge de sécurité »), **Nudge Left or Right** (« Décaler vers la gauche ou la droite »), **Nudge Up or Down** (« Décaler vers le haut ou le bas »), **Padding (Plain Icon)** (« Marge (icône simple) »), **Corner Rounding (Plain Icon)** (« Arrondi des angles (icône simple) »)) et **Backgrounds** (« Arrière-plans » : **Plain Icon Background** (« Fond de l'icône simple »), **Maskable Background** (« Fond de l'icône adaptative »)). Les aperçus montrent l'icône telle que chaque téléphone la découpe ; **Show the Maskable Safe Zone** (« Afficher la zone de sécurité de l'icône adaptative ») dessine la partie que tous les téléphones conservent |
| **Identity** (« Identité ») | **App Name** (« Nom de l'application »), **Short Name** (« Nom court », sous l'icône sur un écran d'accueil) et **Description** ; **Display Mode** (« Mode d'affichage ») et **Orientation** ; **Theme Colour** (« Couleur du thème ») et **Launch Background** (« Fond de lancement ») |
| **Title Bar** (« Barre de titre ») | La couleur de la barre de titre de l'application installée, pour le **Dark Theme** (« Thème sombre ») et le **Light Theme** (« Thème clair ») |
| **Splash** (« Démarrage ») | **Show a Branded Launch Screen** (« Afficher un écran de démarrage à vos couleurs »), son **Animation**, son **Tagline** (« Accroche »), son **Background** (« Arrière-plan »), son **Minimum Hold** (« Durée minimale ») et **Show the Progress Bar** (« Afficher la barre de progression ») |
| **Install** (« Installation ») | **Show the Install Prompt** (« Afficher l'invitation à installer »), avec son **Title** (« Titre »), son **Body** (« Corps »), son **Body (iOS)** (« Texte (iOS) ») et son **Button** (« Bouton ») |
| **Offline** (« Hors ligne ») | **Offline Notice** (« Avis hors ligne »), **Ready Offline Confirmation** (« Message de disponibilité hors ligne »), et le message de mise à jour : **Update Title** (« Titre de la mise à jour »), **Update Body** (« Texte de la mise à jour ») et **Update Button** (« Bouton de mise à jour ») |

### Modifier l'application installée {#set-pwa-change needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · App & PWA](/settings/pwa).
2. Dans **Icon** (« Icône »), chargez une image carrée d'au moins 512 pixels. Déplacez **Zoom** et
   **Safe-Zone Padding** (« Marge de sécurité ») jusqu'à ce que le dessin tienne dans le cercle de chaque
   aperçu.
3. Modifiez ce dont vous avez besoin dans les autres onglets.
4. Appuyez sur **Save Changes** (« Enregistrer les modifications »).

Un téléphone qui a déjà l'application reçoit la nouvelle icône et le nouveau nom à la prochaine mise à jour
de l'application, ce qui peut prendre une journée.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| The source image isn't square | L'image est plus large que haute, ou plus haute que large | Chargez une image carrée, ou acceptez l'espace vide sur deux côtés |
| Smaller than 512px | L'image est trop petite pour l'invitation à installer | Chargez une image d'au moins 512 pixels sur 512 |
| The saved app design did not load. | L'écran n'a pas pu lire l'apparence de l'application | Rechargez la page |

[Vidéo : l'application installée](video:set1-settings-admin@02:23)

## Website Pages {#set-website screen=/settings/website}

Website Pages est le site public de votre entreprise, page par page. Chaque page a une fiche qui ne contient
que ce que cette page affiche : ses photographies, ses textes, ses sections et la façon dont elle apparaît
dans les résultats de recherche.

![La liste Website Pages](shot:set-website)

| Élément | Ce que c'est |
|---|---|
| **Pages** | Les pages du site : Home, About, Services, Partners, Trust, Careers, Insights, Contact, Track, Quote, Our Work, Verify et Legal. Chacune indique ce que voit un visiteur : **Standard Page** (« Page standard ») ou **Published** (« Publié ») |
| **Whole Site** (« Tout le site ») | **Site Options** (« Options du site » : les langues, l'en-tête, la page affichée pour une adresse qui n'existe pas) et **SEO and AI** (« SEO et IA » : le résumé que lisent les moteurs de recherche et les assistants IA) |
| Les sections à côté de la liste | **About** (« À propos »), **Proof** (« Partenaires et certifications »), **Insights** (« Actualités »), **Documents**, **Social** (« Réseaux sociaux »), **Theme** (« Thème ») et **Wording** (« Textes ») : ce que plusieurs pages partagent |

Sur un téléphone, les sections forment une seule liste **Section** en haut, et la fiche d'une page s'ouvre
en plein écran.
![Website Pages sur un téléphone](shot:set-website-phone)

Une **Standard Page** (« Page standard ») est sur votre site avec le texte standard. Vos propres textes
s'affichent une fois la page publiée.

Si votre entreprise ne dispose pas du site web, la liste affiche **The public site is off** : les pages
peuvent être rédigées et publiées, mais rien ne les diffuse tant que Praxis n'a pas activé le site pour
votre entreprise.

> **Note:** Praxis définit les langues possibles de votre site web et de votre portail client,
> séparément de vos documents : l'anglais, le français ou les deux. Avec les deux, vous choisissez dans
> **Site Options** ce que propose votre site. Avec une seule, le site, le portail client et les e-mails
> qu'ils envoient sont dans cette langue, aucun choix de langue ne s'affiche, et **Site Options** indique
> laquelle. Sur un site en français uniquement, un texte qui n'a pas encore de français s'affiche en
> anglais jusqu'à ce que vous l'écriviez. Pour changer ce choix, faites-en la demande dans
> [Support & Feedback](/support).

### Modifier une page {#set-website-page needs="MOD-80 edit"}

1. Ouvrez [Settings & Admin · Website Pages](/settings/website).
2. Appuyez sur la page dans la liste. Sa fiche s'ouvre. ![La fiche d'une page](shot:set-website-page)
3. Sous **Photographs**, appuyez sur **Choose a file** (« Choisir un fichier »), ou faites glisser une image
   dans la zone, pour charger la photographie de la page. Indiquez **Where This Photograph Came From**, et
   décrivez-la dans **Description (English)** et **Description (French)** pour les personnes qui ne
   peuvent pas la voir.
4. Modifiez les textes : le **Hero** (« Bandeau ») (**Eyebrow**, **Headline** « Titre », **Opening Line** « Phrase
   d'introduction », **Button** « Bouton » et **Button Goes To**) et les parties propres à la page, par
   exemple **Figures** (« Chiffres ») et **How It Works** (« Comment ça marche ») sur Home.
5. Sous **Search and Sharing** (« Recherche et partage »), saisissez le **Search Title** (« Titre dans les
   résultats de recherche ») et la **Search Description** (« Description dans les résultats de recherche »)
   qu'affichent les moteurs de recherche et les liens partagés.
6. Appuyez sur **Save** (« Enregistrer »). **Discard Changes** (« Abandonner les modifications ») remet la
   fiche telle qu'elle était enregistrée.

Un champ laissé vide affiche le texte standard, écrit en clair à l'intérieur.

[Vidéo : modifier une page](video:set1-settings-admin@03:02)

### Publier une page {#set-website-publish needs="MOD-80 edit"}

1. Ouvrez la fiche de la page dans [Settings & Admin · Website Pages](/settings/website).
2. Appuyez sur **Publish** (« Publier »). **Put this page live?** (« Mettre cette page en ligne ? ») vous
   demande de confirmer.
3. Appuyez sur **Publish Page** (« Publier la page »). Les visiteurs lisent désormais vos textes.

Pour revenir au texte standard, appuyez sur **Unpublish** (« Dépublier ») et confirmez avec **Unpublish
Page** (« Dépublier la page »). Vos textes sont conservés pour la prochaine publication.

[Vidéo : publier une page](video:set1-settings-admin@03:49)

### Ce que plusieurs pages partagent {#set-website-sections needs="MOD-80 view"}

| Section | Ce qu'elle contient |
|---|---|
| **About** (« À propos ») | L'histoire de la page About : **Positioning** (« Positionnement »), **Our Story** (« Notre histoire »), **How We Work**, **The Leader's Message**, **Offices** (« Bureaux »), **Who We Move For**, **Standards and Closing**, **Mission and Vision** (« Mission et vision »), **Timeline** (« Chronologie »), **ESG**, **About Photographs** (« Photographies de la page À propos »), **Group Leadership** (« Direction du groupe ») et **Company Leadership** (« Direction des sociétés ») |
| **Proof** (« Partenaires et certifications ») | **Partners and Clients**, et **Certifications and Licences** : les références qu'affichent la page About, la page d'accueil, la page Trust, le pied de page et la fiche SEO and AI. Une certification expirée quitte le site d'elle-même |
| **Insights** (« Actualités ») | Les articles et les annonces. **New Article** en rédige un ; **Import** (« Importer ») en charge un depuis un fichier. Appuyez sur un article pour l'ouvrir : **Publish** (« Publier ») est en haut de sa page, et **Unpublish** (« Dépublier ») et **Delete** (« Supprimer ») sont dans le ⋮. Un article publié ne se supprime qu'une fois dépublié |
| **Documents** | **Trust Documents** : vos politiques et votre politique de confidentialité, chacune avec un brouillon que vous modifiez et une copie publiée que lisent les visiteurs |
| **Social** | **Footer Links** (« Liens du pied de page ») : un lien par plateforme. Un lien vide n'est pas affiché |
| **Theme** | **Website Theme** : **Brand Colours** (« Couleurs de la marque »), **Type**, **Shape and First Impression** (« Forme et première impression ») et **Labels** (« Libellés »), avec un aperçu clair et un aperçu sombre. Praxis fonce une couleur difficile à lire et indique ce qu'il a changé |
| **Wording** (« Textes ») | **Website Wording** : chaque titre et chaque phrase autour de votre contenu qu'aucune fiche de page ne modifie, par exemple le menu, le pied de page et les formulaires |

Chaque information se modifie à un seul endroit. Les références, par exemple, sont tenues uniquement dans
**Proof**, et les pages qui les affichent les y prennent.

### Les ports du formulaire de devis {#set-website-ports needs="MOD-70 edit"}

Une demande de devis maritime ou aérienne, sur le site web ou dans le portail client, cherche dans la liste
des ports et aéroports du monde. Quand un port est introuvable, la demande garde ce que le visiteur a saisi,
et les commerciaux le voient comme un port à confirmer.

Pour n'accepter que les ports de la liste :

1. Ouvrez [Settings & Admin · Website Pages](/settings/website) et appuyez sur **Contact**.
2. Sous **Ports on the Quote Form** (« Ports du formulaire de devis »), activez **Ports Must Be Chosen From
   the List** (« Les ports doivent être choisis dans la liste »). C'est enregistré aussitôt.

Laissez-le désactivé si vous préférez une demande avec un port inconnu à pas de demande du tout. Le site en
tient compte sous cinq minutes.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Put this page live? | Vous avez appuyé sur **Publish** | Appuyez sur **Publish Page** pour publier, ou annulez |
| Take this page's words down? | Vous avez appuyé sur **Unpublish** | Appuyez sur **Unpublish Page**, ou annulez |
| The public site is off | Votre entreprise ne dispose pas encore du site web | Demandez à Praxis de l'activer |
| Leave without saving? | Vous quittez une fiche avec des modifications non enregistrées | Appuyez sur **Keep Editing** (« Continuer à modifier »), puis sur **Save** |

[Vidéo : ce que plusieurs pages partagent](video:set1-settings-admin@03:59)
[Vidéo : le site sur téléphone](video:set1-settings-admin@04:14)

## Numbering & Signatures {#set-numbering screen=/settings/numbering}

Numbering & Signatures a deux onglets. **Numbers** (« Numéros ») décide de la forme de chaque numéro de
document : une facture, un reçu, un bon de commande. **Signatures** décide des cadres de signature que chaque
document imprime ([Choisir les cadres de signature](#set-signature-boxes)).

Un numéro se compose du **Document Prefix** (« Préfixe de document ») de votre société, puis du
code, de l'année et du compteur, par exemple `SLS-INV-2026-00042`. Chacune de vos sociétés compte de son
côté : deux sociétés de votre groupe n'impriment jamais le même numéro.

![L'onglet Numbering & Signatures](shot:set-numbering)

| Élément | Ce que c'est |
|---|---|
| **Document Type** (« Type de document ») | Le document dont vous voyez la numérotation, regroupé en **Documents**, **People** (« Personnes »), **Client and Supplier Codes** (« Codes clients et fournisseurs ») et **Company and Party Documents** (« Documents des sociétés et des tiers ») |
| **Code** | Imprimé après le préfixe de document de la société, par exemple `INV`. Laissez-le vide pour l'omettre |
| **Year** (« Année ») | La forme de l'année après le code. Chaque choix se présente tel qu'il s'imprime : `CL-2026`, `CL-26`, `CL2026` ou `CL26` |
| **Padding** (« Nombre de chiffres ») | Le nombre de chiffres du compteur : `4` imprime `0042` |
| **Reset** (« Réinitialiser ») | **Every Year** (« Chaque année »), le compteur repart de 1 chaque année, ou **Never** (« Jamais ») |
| **Separator** (« Séparateur ») | Le caractère entre les parties, par exemple `-` ou `/`. Laissez-le vide pour les coller : la case affiche alors **None** (« Aucun ») |
| Le tableau des sociétés | Chacune de vos sociétés, son **Next Number** (« Prochain numéro ») et son **Starting Number** (« Numéro de départ ») |
| **Signature Boxes** (« Cadres de signature ») | Les cadres de signature qu'impriment les documents de cette série, quand elle a un document qui se signe |

Le **Document Prefix** lui-même appartient à chaque société, dans
[Master Data · Corporate Entities](/master/corporate-entities).

Praxis ne répète jamais un numéro et n'en saute jamais. Un numéro est attribué une seule fois, quand un
document est émis : pour la plupart des documents, à leur dernière approbation. Un brouillon n'en a pas, et un document garde le numéro qu'il a imprimé même si la numérotation
change ensuite. TEST et LIVE ont chacun leurs propres compteurs : vous pouvez vous entraîner dans TEST.

### Modifier la forme des numéros {#set-numbering-change needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Numbering & Signatures](/settings/numbering).
2. Choisissez le **Document Type** (« Type de document »).
3. Modifiez le **Code**, le **Year** (« Année »), le **Padding** (« Nombre de chiffres »), le **Reset**
   (« Réinitialiser ») ou le **Separator** (« Séparateur »). Le tableau des sociétés montre le prochain
   numéro tel qu'il se lira.
4. Appuyez sur **Save Scheme** (« Enregistrer la numérotation »). Si des numéros ont déjà été émis, Praxis liste
   le prochain numéro de chaque société avant et après. Appuyez sur **Change Numbering** (« Modifier la
   numérotation »), ou sur **Keep As Is** (« Ne rien changer »).

Les numéros déjà émis gardent le leur. Un nouveau **Reset** a son propre compteur : il repart donc de 1.

> **Tip:** Pour des codes clients de la forme `SLS-CL26-001`, choisissez **Client Code** (« Code
> client »), saisissez `CL` dans **Code**, choisissez `CL26` dans **Year**, saisissez `3` dans **Padding** et
> choisissez **Every Year** (« Chaque année ») dans **Reset**. Le premier client de 2027 sera alors
> `SLS-CL27-001`.

[Vidéo : la forme des numéros](video:set1-settings-admin@04:30)

### Renuméroter les codes clients déjà attribués {#set-numbering-renumber needs="MOD-70 edit"}

Une nouvelle forme ne vaut que pour les prochains clients. Vous pouvez aussi donner à vos anciens clients des
codes de cette forme.

1. Ouvrez [Settings & Admin · Numbering & Signatures](/settings/numbering) et choisissez **Client Code**
   (« Code client »). Appuyez d'abord sur **Save Scheme** (« Enregistrer la numérotation ») si vous venez de le
   modifier.
2. Appuyez sur **More Options** (« Plus d'options »), puis sur **Renumber Past Codes** (« Renuméroter les
   anciens codes »).
3. Lisez la liste : chaque client avec son **Old Code** (« Ancien code ») à côté de son **New Code**
   (« Nouveau code »), dans l'ordre de création des clients. Rien n'a encore changé.
4. Appuyez sur **Renumber** (« Renuméroter ») suivi du nombre de clients, ou sur **Keep As Is** (« Ne rien
   changer »).

Un client dont le code est imprimé sur un chiffrage émis le garde, et la liste indique laquelle.
L'ancien code permet toujours de retrouver le client dans la recherche et dans la liste des clients. Chaque
changement est inscrit au journal d'audit.

### Poursuivre une série commencée ailleurs {#set-numbering-start needs="MOD-70 edit"}

Quand votre entreprise passe à Praxis en cours d'année, ses factures peuvent reprendre à partir du dernier
numéro émis auparavant.

1. Ouvrez [Settings & Admin · Numbering & Signatures](/settings/numbering) et choisissez le **Document Type**
   (« Type de document »).
2. Appuyez sur **Set Starting Number** (« Fixer le numéro de départ ») sur la ligne de la société.
3. Saisissez le numéro que doit prendre le prochain document, par exemple `312`, et appuyez sur **Continue**
   (« Continuer »).
4. Praxis affiche le prochain numéro en entier. Appuyez sur **Set Starting Number**.

> **Important:** Le numéro de départ ne peut être modifié que tant que la série n'a pas émis son premier
> document de l'année. Il est ensuite figé, et le bouton disparaît. Chaque modification est inscrite au
> journal d'audit.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Already used by … | Un autre type de document utilise ce code, leurs numéros pourraient donc être identiques | Choisissez un autre code |
| No spaces in a code. | Le code contient une espace | Retirez-la |
| Use punctuation, like - or /. | Le séparateur est une lettre ou un chiffre | Saisissez un signe de ponctuation, ou laissez-le vide |
| Enter a whole number from 1. | Le numéro de départ n'est pas un nombre entier | Saisissez `1` ou plus |
| Save the scheme first: past codes follow the saved one. | Vous avez modifié le schéma sans l'enregistrer | Appuyez sur **Close** (« Fermer »), puis sur **Save Scheme** |
| Every client code already reads this way. | Il n'y a rien à renuméroter | Rien |
| This series has already issued a number this year, so its starting number can no longer change. | La série a commencé | Rien : le compteur reprend à partir du dernier numéro |

[Vidéo : poursuivre une série](video:set1-settings-admin@05:04)

### Choisir les cadres de signature {#set-signature-boxes needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Numbering & Signatures](/settings/numbering?tab=signatures) et appuyez sur
   **Signatures**. Tous les documents qui se signent y sont, par famille.
   ![Les cadres de signature de chaque document](shot:set-signature-boxes)
2. Sur la ligne du document, cochez les cadres à imprimer, et décochez ceux à omettre :

   | Cadre | La signature de qui |
   |---|---|
   | **Our Signature** (« Notre signature ») | Celle de votre entreprise |
   | **Others Who Sign** (« Autres signataires ») | Celle du client, du fournisseur, de l'employé ou de la personne qui reçoit. Sur un bon de commande, il s'imprime une fois que le fournisseur a signé |

Chaque case cochée est enregistrée aussitôt, pour toutes vos sociétés.

Un document avec un cadenas, par exemple un ordre de transit, un bon de livraison ou un contrat de travail,
imprime toujours ses cadres : il ne vaut rien sans sa signature.

> **Note:** Le choix ne change que ce qui est dessiné sur les documents imprimés ensuite. Il ne change rien à
> qui signe ni comment, et un document déjà signé reste tel qu'il est. Un document signé dont le cadre est
> omis imprime quand même le code qui prouve sa signature.

## Document Templates {#set-templates screen=/settings/document-templates}

Document Templates définit l'apparence de chaque document que Praxis imprime : factures, reçus, bulletins
de paie, contrats, rapports. Vous la réglez une fois pour toutes vos sociétés, et la modifiez pour une
société quand elle diffère.

![L'onglet Document Templates](shot:set-templates)

| Élément | Ce que c'est |
|---|---|
| **Document** | Le document que vous mettez en forme |
| **Entity** (« Entité ») | **All entities (default)** (« Toutes les entités (par défaut) »), ou l'une de vos sociétés. Son papier à en-tête, son préfixe de document et ses coordonnées bancaires s'impriment sur l'aperçu |
| **Preview** (« Aperçu ») | **Sample data** (« Données d'exemple »), ou l'un de vos propres documents de ce type, pour le voir avec de vrais chiffres |
| **Brand** (« Marque ») | **Accent Colour** (« Couleur d'accent ») |
| **Language** (« Langue ») | **Français** ou **English** (« Anglais »), ou **Entity default** (« Langue de l'entité ») pour utiliser la langue de la société. Un document s'imprime dans une seule langue. Elle n'apparaît pas quand votre entreprise écrit ce type de document dans une seule langue |
| **Paper** (« Papier ») | **A4** ou **Letter** (« Lettre »), et la **Margin** (« Marge ») en millimètres |
| **Show Logo** (« Afficher le logo ») | Si le logo s'imprime |
| **Sections** | **Notes**, **Bank Details** (« Coordonnées bancaires »), **Terms & Conditions** (« Conditions générales ») et **Verify QR Line** (« Ligne de vérification QR »). **Choose the Signature Boxes** (« Choisir les cadres de signature ») ouvre l'onglet **Signatures**, où se choisissent les cadres de signature de chaque document ([Choisir les cadres de signature](#set-signature-boxes)) |
| **Content** (« Contenu ») | **Footer Text** (« Texte de pied de page »), **Terms Text** (« Texte des conditions »), **Signatory Name** (« Nom de signature »), **Signatory Title** (« Fonction du signataire ») et **Watermark** (« Filigrane ») |
| **Company Seal** (« Cachet de la société ») | Tenu dans [My Signature](/workspace/my-signature), avec les personnes autorisées à l'apposer. **Open My Signature** (« Ouvrir Ma signature ») y mène |

Sur chaque document, les dates s'impriment jour en premier, par exemple `27/07/2026`.

> **Note:** L'équipe Praxis peut régler les documents de votre entreprise sur l'anglais seul, le français seul
> ou les deux, pour chaque famille de documents : officiels, du personnel, commerciaux et internes. Avec une
> seule langue, chaque document de la famille est écrit dans cette langue, quel que soit le client ou
> l'employé concerné, de même que l'e-mail qui le porte et la page où il est signé. Aucun écran ne demande
> alors de langue. Un devis ou un contrat déjà écrit dans l'autre langue garde la sienne. Pour changer ce
> réglage, faites-en la demande dans [Support & Feedback](/support).

### Mettre un document en forme {#set-templates-change needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Document Templates](/settings/document-templates).
2. Choisissez le **Document**.
3. Laissez **Entity** (« Entité ») sur **All entities (default)** (« Toutes les entités (par défaut) ») pour le
   modifier pour toutes les sociétés, ou choisissez une société.
4. Modifiez ce dont vous avez besoin. L'aperçu montre les pages telles qu'elles s'impriment et suit chaque
   modification.
5. Appuyez sur **Save** (« Enregistrer »). Le bouton affiche alors **Saved** (« Enregistré »).

**Generate PDF** (« Générer le PDF ») télécharge l'aperçu en PDF pour que vous le vérifiiez sur papier. Il
ne conserve rien.

Pour une société qui a ses propres réglages, **Use the Default** (« Utiliser le modèle par défaut ») les retire, et
elle s'imprime de nouveau avec le défaut.

#### Messages que vous pouvez voir

| Message | Ce que cela signifie | Que faire |
|---|---|---|
| Template saved | Vos modifications sont enregistrées | Rien |
| PDF downloaded | L'aperçu a été téléchargé | Ouvrez-le depuis vos téléchargements |
| Use the default for this entity? | Vous avez appuyé sur **Use the Default** | Appuyez sur **Use the Default** pour confirmer, ou annulez |
| This entity now follows the default | Cette société s'imprime avec le défaut | Rien |
| Discard unsaved changes? | Vous avez changé de document ou de société avec des modifications non enregistrées | Appuyez sur **Discard Changes** (« Abandonner les modifications »), ou annulez puis appuyez sur **Save** |

[Vidéo : mettre un document en forme](video:set1-settings-admin@05:48)

## Calls {#set-calls screen=/settings/calls}

Calls est l'onglet de tout le monde : vos propres préférences d'appel, et les réglages d'appel de votre
entreprise. Seul un administrateur des paramètres peut modifier ceux de l'entreprise ; les autres les voient
à titre indicatif.

![L'onglet Calls](shot:set-calls)

| Élément | Ce que c'est |
|---|---|
| **This Device** (« Cet appareil ») | Si les appels peuvent sonner sur l'appareil que vous utilisez, même application fermée, et ce qu'il faut corriger sinon. **Send a test ring** (« Envoyer une sonnerie de test ») le fait sonner |
| **Test Calls** (« Test des appels ») | Pour les personnes qui peuvent tester Smart Comms : **Run the test** (« Lancer le test ») vérifie chaque étape d'un appel sur cet appareil et sur le serveur, et nomme celle qui ne marche pas |
| **Call Screen** (« Écran d'appel ») | L'apparence d'un appel vocal pour toute votre entreprise : **Route** (« Liaison »), les deux personnes reliées par une ligne, ou **Portrait**, la photo de l'autre personne, en grand. Le choix d'un administrateur est enregistré aussitôt, et chacun le voit à la prochaine ouverture de Praxis |
| **Yard Noise Filter** (« Filtre anti-bruit ») | Un filtre de bruit plus fort pour les appels passés depuis une cour bruyante. **Company Setting** (« Paramètre de l'entreprise », **Filter calls by default** « Activer le filtre anti-bruit par défaut ») s'applique à toute personne qui n'a pas choisi ; **My Preference** est votre choix : **Follow the Company** (« Comme l'entreprise »), **Always On** (« Toujours activé ») ou **Always Off** (« Toujours désactivé ») |
| **Call Privacy** (« Confidentialité des appels ») | **Relay-Only Calls** (« Appels par relais uniquement ») : faire passer chaque appel par le relais de votre entreprise, pour qu'aucune adresse réseau ne soit partagée |
| **Call Recording** (« Enregistrement des appels ») | **Record and summarise calls** (« Enregistrer et résumer les appels »), **Send each summary by itself** (« Envoyer chaque résumé automatiquement »), **Keep Recordings for (Days)** et **Keep Transcripts for (Days)** |
| **How Calls Are Processed** (« Comment les appels sont traités ») | Si des données d'appel sortent de Praxis. Un administrateur des paramètres lit aussi quelles sociétés extérieures les reçoivent, et pour quoi faire |
| **My Call Preferences** (« Mes préférences d'appel ») | **Do not disturb** (« Ne pas déranger »), **Quiet hours** (« Heures calmes ») et **Hide my last seen** (« Masquer ma dernière connexion ») |
| **Erase a Person's Call Records** (« Effacer les données d'appel d'une personne ») | Pour une demande de protection des données : efface les données d'appel d'une personne. L'effacement est inscrit au journal d'audit |

Quand un administrateur active **Record and summarise calls** (« Enregistrer et résumer les appels »), Praxis
demande d'abord confirmation : prévenez votre personnel par écrit que ses appels sont enregistrés, puis appuyez
sur **Turn On Recording** (« Activer l'enregistrement »). À partir de là, les deux personnes sont prévenues que
l'appel est enregistré, avant la réponse et pendant tout l'appel. La personne qui appelle peut décocher
**Record This Call** (« Enregistrer cet appel ») pendant que l'appel sonne.

Les réglages de l'entreprise sont ici les mêmes dans TEST et dans LIVE : un appel est réel dans les deux.

**Send each summary by itself** (« Envoyer chaque résumé automatiquement ») est coché au départ : quand tout un
appel enregistré a été transcrit, son résumé arrive dans la conversation dès qu'il est prêt. Un résumé auquel il
manque des minutes attend toujours la personne qui a appelé. Décochez cette case, et chaque résumé attend que
cette personne [le vérifie et l'envoie](#sc-calls-summary).

### Régler vos propres préférences d'appel {#set-calls-mine needs="MOD-64V view"}

1. Ouvrez [Settings & Admin · Calls](/settings/calls).
2. Sous **Yard Noise Filter** (« Filtre anti-bruit »), choisissez **Follow the Company** (« Comme
   l'entreprise »), **Always On** (« Toujours activé ») ou **Always Off** (« Toujours désactivé »).
3. Sous **My Call Preferences** (« Mes préférences d'appel »), cochez **Do not disturb** (« Ne pas
   déranger »), **Quiet hours** (« Heures calmes ») ou **Hide my last seen** (« Masquer ma dernière
   connexion »).

Chaque modification est enregistrée aussitôt et vous suit sur tous vos appareils.

[Vidéo : vos préférences d'appel](video:set1-settings-admin@06:34)

### Effacer les données d'appel d'une personne {#set-calls-erase needs="MOD-70 edit"}

1. Ouvrez [Settings & Admin · Calls](/settings/calls).
2. Sous **Erase a Person's Call Records** (« Effacer les données d'appel d'une personne »), trouvez la
   personne dans **Person** (« Personne »).
3. Appuyez sur **Erase call records** (« Effacer les données d'appel ») et confirmez.

> **Important:** Les données d'appel effacées ne peuvent pas être récupérées.

## Module Catalogue {#set-catalogue screen=/settings/catalogue}

Module Catalogue liste chaque module de Praxis et indique s'il est activé pour votre entreprise. Seul Praxis
active ou désactive un module.

![L'onglet Module Catalogue](shot:set-catalogue)

| Élément | Ce que c'est |
|---|---|
| Les compteurs | **Modules**, **On** (« Activé ») et **Off** (« Désactivé ») |
| Les groupes | **All Groups** (« Tous les groupes »), ou un groupe du ruban : **Configure** (« Configuration »), **Empower** (« Équipes »), **Engage** (« Commercial »), **Fulfil** (« Exploitation »), **Monitor** (« Pilotage ») ou **Transact** (« Finances ») |
| Le champ de recherche | Trouve un module par son code, son nom ou son groupe |
| Le tableau | **Module** (son code, par exemple `MOD-27`), **Name** (« Nom »), **Group** (« Groupe ») et **Status** (« Statut »), **On** ou **Off** |
| **Roles** (« Rôles ») | Ouvre [Control · Roles](/control/roles), où les modules sont attribués aux rôles |

Un module désactivé est masqué partout : le ruban, les onglets, les liens des autres écrans, Ctrl+K, la Control
Tower, l'IA Praxis et le centre d'aide. Son adresse ouvre une page indiquant qu'il est désactivé pour votre
entreprise.

Le fait qu'une personne puisse ouvrir un module activé dépend de son rôle, dans
[Control · Roles](/control/roles).

[Vidéo : le Module Catalogue](video:set1-settings-admin@06:59)

#### Voir aussi

- [Control · Roles](/control/roles)
- [Master Data · Corporate Entities](/master/corporate-entities)
- [My Appearance](#ws-my-appearance)

```legend set-appearance
1: Le nom affiché dans l'application et sur la page de connexion
2: L'apparence des personnes qui n'ont pas choisi la leur
3: Les couleurs de la marque
4: Enregistre l'apparence pour tout le monde
```

```legend set-login
1: Les textes de la page de connexion
2: Centré, ou à côté de votre image
3: L'image derrière le formulaire
4: Enregistre la page de connexion
```

```legend set-pwa
1: L'icône de l'application et son découpage par les téléphones
2: L'écran de démarrage
3: La partie que tous les téléphones conservent
4: Enregistre l'application installée
```

```legend set-website
1: Une page, et si elle est publiée
2: Un seul site pour TEST et LIVE
3: Les textes que plusieurs pages partagent
```

```legend set-website-phone
1: Les sections du site, dans une seule liste
2: Une page, et si elle est publiée
```

```legend set-website-page
1: Met vos textes en ligne
2: La photographie de la page et sa description
3: Décrit la photographie pour les personnes qui ne peuvent pas la voir
4: Enregistre la fiche
```

```legend set-numbering
1: Le document que vous numérotez
2: Imprimé après le préfixe de la société
3: La forme du prochain numéro de chaque société
4: Enregistre la numérotation
```

```legend set-signature-boxes
1: Les cadres de signature de chaque document
2: Le cadre de votre entreprise
3: Le cadre du client ou du fournisseur
```

```legend set-templates
1: Le document que vous mettez en forme
2: Toutes les sociétés, ou une seule
3: Ce qui s'imprime, et ce qui ne s'imprime pas
4: Télécharge l'aperçu
```

```legend set-calls
1: L'apparence d'un appel pour tout le monde
2: Le filtre de bruit plus fort
3: Votre propre choix
```

```legend set-catalogue
1: Trouve un module
2: Activé ou désactivé pour votre entreprise
3: Les personnes autorisées à ouvrir chaque module
```
