---
title: Personnel et RH · Votre personnel
summary: Toutes les personnes que vous employez, du jour de l'embauche au jour du départ : leur fiche, leurs documents, leur rémunération, leurs contrats et l'organigramme où elles se trouvent.
---

Ce chapitre porte sur les personnes que votre entreprise emploie. **Employees** (« Employés ») tient une
fiche pour chacune : qui elle est, ce qu'elle fait, ce qu'elle gagne, ses documents et tout ce qui s'est
passé depuis son arrivée. **Contracts** (« Contrats »), sur la même page, prépare, fait signer, renouvelle
et termine les contrats. **Organisation** dessine qui travaille dans quel département et qui rend compte à qui.

Ce qu'un employé fait lui-même, par exemple envoyer un document que les RH demandent ou signer son propre
contrat, se trouve dans [My HR](#ws-my-hr). Si votre entreprise démarre seulement avec Praxis, lisez d'abord
[Par où commencer](#hr-begin). Un mot que vous ne connaissez pas, comme matricule ou période d'essai, est dans
[Les mots du personnel](#people-words).

## Qui peut faire quoi {#people-access}

Voici les rôles avec lesquels une nouvelle entreprise commence. Votre entreprise peut les modifier dans
[Control · Roles](/control/roles).

| Rôle | Ouvre | Peut modifier |
|---|---|---|
| CEO (« DG », le directeur général) | Tout Personnel et RH | Tout |
| Human Resources (« Ressources humaines », les RH) | Tout Personnel et RH | Tout dans Personnel et RH : embaucher, modifier, suspendre et mettre fin à l'emploi, les documents, les contrats, et signer pour l'entreprise |
| Super Admin, Management (« Comité de direction »), Finance | Tout Personnel et RH | Rien ici : ces rôles consultent. Le Comité de direction et Finance ne voient pas ce que les gens gagnent, ni sur la fiche ni dans un contrat, tant qu'on ne leur a pas donné le droit de voir les salaires |
| Tous les autres rôles | Leur propre fiche seulement, dans **My HR** (« Mon dossier RH ») | Rien ici |

Trois actions de ces pages relèvent plutôt de Control, parce qu'elles décident qui peut se connecter et
voir quoi : ouvrir un accès à quelqu'un, ajouter un département et en déplacer un. Elles reviennent au directeur général
ou aux personnes à qui votre entreprise confie [les utilisateurs](#ctl-users).

Un bouton que vous ne pouvez pas utiliser n'est pas affiché. Un onglet de la fiche que vous ne pouvez pas
ouvrir n'y figure pas.

## Employés {#people-employees screen=/hr/employees}

Cette page liste tout le personnel. Choisissez une personne à gauche : sa fiche complète s'ouvre à droite. Sur un
téléphone, la fiche s'ouvre par-dessus la liste.
Appuyez sur sa photo, en haut de la fiche, pour la voir en grand.

![La page des employés](shot:people-employees)

| Élément | Ce qu'il fait |
|---|---|
| **Staff** (« Personnel »), **Contracts** (« Contrats ») | Les deux vues de la page. **Contracts** a [sa propre partie](#people-contracts) |
| Le champ de recherche | Trouve une personne par son nom ou son matricule |
| **New Employee** (« Nouvel employé ») | Ajoute une personne ([Ajouter un employé](#people-new)) |
| **Import** (« Importer ») | Ajoute ou met à jour plusieurs personnes à partir d'un fichier Excel ([Importer des employés](#people-import)) |
| L'engrenage | **Required Documents** (« Documents requis ») : les documents que chacun doit avoir dans son dossier ([Choisir les documents exigés](#people-papers-required)) |
| **Sort by** (« Trier par ») | L'ordre de la liste : par nom, ou par jour de la dernière modification de la fiche, qui figure sous le nom |
| Un point à côté d'un nom | Cette personne n'a pas encore d'accès |

Des filtres sont au-dessus de la liste. Les trois sur les documents n'apparaissent que quand quelqu'un est
concerné :

| Filtre | Qui il garde |
|---|---|
| **All** (« Tous ») | Tout le monde |
| Awaiting a login (« En attente d'un accès ») | Les personnes sans compte Praxis |
| **Not started** (« Pas encore démarré ») | Les personnes dont le premier jour n'est pas arrivé |
| Papers Missing (« Pièces manquantes ») | Un document exigé manque au dossier |
| Papers to Check (« Pièces à vérifier ») | Quelqu'un a envoyé un document que personne n'a vérifié |
| Papers Expiring (« Pièces bientôt expirées ») | Un document a expiré ou expire bientôt |

Le statut d'une personne est à côté de son nom :

| Statut | Ce qu'il signifie |
|---|---|
| **Pending** (« En attente ») | Embauchée, pas encore en poste. Ni paie, ni congés acquis, ni pointage pour l'instant |
| **Active** (« Actif ») | En poste. Payée, acquiert des congés, attendue au travail |
| **Suspended** (« Suspendu ») | Écartée par votre décision. À partir de ce jour : pas de paie, pas de congés acquis, pas de pointage. Son accès fonctionne toujours |
| **Has Left** (« Parti ») | Son dernier jour de travail est passé. Sa fiche et son historique restent |

[Vidéo : la liste du personnel](video:emp1-your-people@00:31)

### Qui est informé, et ce qui peut être annulé {#people-told}

La plupart des changements sur une fiche n'envoient aucun message, pas même à la personne. Dites-le-lui
vous-même.

| Quand vous | Qui est informé | Peut-on revenir en arrière ? |
|---|---|---|
| Changez un salaire de base ou une indemnité | Personne. Il n'y a pas non plus d'approbation : la paie suivante le verse | Changez-le de nouveau. Une paie déjà validée ne change pas |
| Suspendez quelqu'un, ou le réactivez | Personne | Oui, dans l'autre sens. Les jours de suspension restent non payés |
| Mettez fin à l'emploi de quelqu'un | Pas la personne. Si son contrat prend fin aussi, les autres personnes qui peuvent ouvrir les contrats | Jusqu'au dernier jour, avec **They Are Staying** (« La personne reste »). Après, avec **Bring Back** (« Réintégrer ») |
| Demandez un document | La personne, par e-mail et dans Mon dossier RH. Un rappel part tous les 3 jours, 3 fois au plus | Oui, avec **Stop Asking** (« Ne plus demander »). La personne n'est pas prévenue |
| Acceptez un document | Personne | Corrigez-le ou retirez-le |
| Refusez un document | La personne, avec le motif | Elle l'envoie de nouveau |

Le [Journal d'audit](#ctl-audit) garde qui a changé quoi, et quand.

### Les mots du personnel {#people-words}

| Mot | Ce que c'est |
|---|---|
| Matricule | Le numéro que Praxis donne à chaque employé |
| CDI, CDD | Un contrat sans date de fin, et un contrat qui se termine à une date écrite dedans |
| Période d'essai | La période du début, pour essayer le poste |
| Numéro CNPS | Le numéro de la personne à la caisse de prévoyance sociale |
| Taux CNPS accidents du travail | Le pourcentage que la société paie pour les accidents au travail. Praxis propose 1,75 % pour le travail de bureau et 2,5 % pour les chauffeurs et l'entrepôt |
| NIU | Le numéro de contribuable de la personne. Il s'imprime sur le bulletin |
| Salaire de base, indemnité | La paie mensuelle convenue, et un montant qui s'y ajoute, par exemple pour le transport. La suite est dans [Les mots de la paie](#pay-words) |
| Avenant | Un papier qui change certaines conditions d'un contrat en cours |
| Clause | Une partie numérotée d'un contrat |
| Convention collective | L'accord de votre métier. Le contrat le nomme |
| Classification | Le niveau de la personne dans cet accord |
| Préavis | Les jours entre l'annonce d'un départ et le départ |
| Lettre d'offre | Une lettre qui propose le poste avant qu'il y ait un contrat |
| Certificat de travail | Une lettre qui dit que la personne travaille, ou a travaillé, dans votre société |
| Cachet de la société | L'image du tampon de votre société, imprimée à côté de la signature |
| Accès | Le compte qui permet de se connecter à Praxis. On peut être dans le personnel sans en avoir un |
| LIVE et TEST | Votre vraie société, et une copie pour s'exercer ([LIVE et TEST](#gs-live-test)) |

### La fiche d'une personne {#people-record}

![La fiche d'une personne qui n'a pas encore commencé](shot:people-record)

En haut figurent son nom, son matricule et son statut, si elle a un accès, l'état de ses documents, son
poste, son département et sa société. Tant qu'il manque à la fiche un élément nécessaire au contrat, une
ligne en dessous indique **Not contract-ready yet** (« Pas encore prêt pour un contrat ») et nomme ce qui
manque. **Fill Them In** (« Les compléter ») ouvre le formulaire. Quand il ne manque plus rien, **Profile**
(« Profil ») affiche **Ready for a contract** (« Prêt pour un contrat »).

| Onglet | Ce qu'il contient |
|---|---|
| **Profile** | Son identité, sa pièce d'identité, ses coordonnées, son emploi et son mode de paiement |
| **Documents** | Ses documents ([Les documents du personnel](#people-papers)) |
| **Pay** (« Rémunération ») | Son salaire de base, ses indemnités et le total du mois ([Fixer la rémunération d'une personne](#people-pay)). Seulement pour ceux qui ont le droit de voir les salaires |
| **Contracts** | Tous les contrats qu'elle a eus |
| **Payroll** (« Paie ») | Chaque mois où elle a été payée, avec **View** (« Voir ») pour le bulletin |
| **Advances** (« Avances ») | Ses avances sur salaire : combien a été prêté, combien est remboursé, ce qui reste |
| **Leave** (« Congés ») | Ses demandes. Le nombre de jours qui lui restent n'est pas ici : [voyez-le dans une demande de congé](#time-leave-left) |
| **Attendance** (« Présences ») | Ses journées de travail |
| **Sanctions** | Ses demandes d'explication et ses sanctions, et si on l'interroge sur ses retards ([Ne plus interroger quelqu'un sur ses retards](#people-lateness)) |
| **Appraisals** (« Évaluations ») | Ses notes et ses primes |

{needs="MOD-02 approve"} À la fin de **Profile**, **Record Details** (« Détails de la fiche ») dit qui a créé la fiche, qui l'a modifiée en dernier, et quand.

> **Tip:** Dans TEST, un collègue copié de votre vraie entreprise l'indique sur sa fiche : **A real
> employee, copied from Live**. Ce que vous modifiez reste dans TEST, et la prochaine modification de cette
> personne dans LIVE le remplace.

[Vidéo : la fiche d'une personne, onglet par onglet](video:emp1-your-people@01:10)

### Ajouter un employé {#people-new needs="MOD-02 create"}

1. Ouvrez [People & HR · Employees](/hr/employees) et appuyez sur **New Employee** (« Nouvel employé »).
   ![La première étape du nouvel employé](shot:people-new)
2. **Who They Are** (« Identité ») : saisissez le **Full Name** (« Nom complet »), le seul champ
   obligatoire. Puis la civilité, la date et le lieu de naissance, le nom des parents et la nationalité ;
   la pièce d'identité ; l'adresse et les coordonnées ; et un contact d'urgence. Appuyez sur **Continue**
   (« Continuer »).
3. Si Praxis trouve quelqu'un avec le même numéro de carte d'identité ou de CNPS, il affiche **This person
   may already be on file**. Appuyez sur **Open Their Record** pour vérifier avant de continuer.
4. **The Engagement** (« L'emploi ») : les champs principaux sont ci-dessous. Appuyez sur **Continue**.

   | Champ | Ce qu'il faut saisir |
   |---|---|
   | **Employer Entity** (« Société employeur ») | La société qui l'emploie |
   | **Department** (« Département ») | Pris dans votre [organigramme](#people-organisation) |
   | **Job Title** (« Intitulé du poste ») | Son poste, `Customs Declarant`. Les indicateurs de son évaluation en dépendent |
   | **Contract Type** (« Type de contrat ») | **Permanent (CDI)** (« Durée indéterminée (CDI) »), **Fixed Term (CDD)** (« Durée déterminée (CDD) »), **Internship** (« Stage »), **Agency Worker** (« Intérimaire »), **Consultant** ou **Temporary** (« Temporaire ») |
   | **Reports To** (« Rend compte à ») | Son responsable, qui décide en premier de ses congés |
   | **Start Date** (« Date de début ») | Son premier jour, `04/01/2027`. S'il est à venir, la personne reste **Pending** jusque-là |
   | **Probation (Months)** (« Période d'essai (mois) ») | La durée de la période d'essai |
   | **Working Hours** (« Horaires de travail ») | Les jours et les heures où elle est attendue. La grille s'ouvre du lundi au vendredi, de `09:00` à `17:00` : saisissez les siennes. Le rappel de pointage arrive au début de chaque journée, et les retards se comptent à partir de là. Un jour non coché n'est jamais en retard ni absent |
   | **This person drives** (« Cette personne conduit ») | Son permis de conduire devient obligatoire, avec son numéro et ses dates |
   | **Base Salary (Monthly)** (« Salaire de base (mensuel) ») | Avant les indemnités |
   | **Paid By** (« Payé par ») | Virement, Mobile Money, espèces ou chèque, puis le compte ou le numéro |

5. **Papers & Access** (« Documents et accès ») : ajoutez les copies que vous avez. Une copie manquante ne
   vous empêche jamais d'enregistrer. Si vous pouvez ouvrir des accès, cochez **Provision a login for this
   person after saving** (« Créer un accès pour cette personne après l'enregistrement ») pour lui donner son
   compte tout de suite.
6. Appuyez sur **Save Employee** (« Enregistrer l'employé ») ou sur **Save and Provision** (« Enregistrer
   et créer l'accès »). Praxis lui attribue son matricule.

Une personne dont la date de début est à venir devient **Active** d'elle-même ce jour-là : sa paie, ses
congés et son pointage commencent. D'ici là, vous pouvez préparer son contrat, l'envoyer et le faire signer
([Préparer un contrat](#people-contract-new)). Une personne sans date de début reste **Pending** tant que
vous n'en donnez pas une.

Quelqu'un commence plus tôt que prévu ? Sur sa fiche, appuyez sur **Edit** (« Modifier ») et corrigez la date de
début : la personne passe toute seule à **Active**. N'appuyez pas seulement sur **Activate** (« Activer ») : ses
congés, ses présences et sa paie compteraient toujours à partir de l'ancienne date.

Ajouter une personne n'est que la première étape. Voici la suite, et où la faire :

1. Son contrat : [préparez-le](#people-contract-new), puis [émettez-le et faites-le signer](#people-contract-sign).
2. Ses documents : [demandez-lui ce qui manque](#people-papers-request).
3. Son accès, si elle en a besoin : [donnez-le-lui](#people-login).
4. Ses indemnités : [ajoutez-les](#people-pay).
5. Ses premiers jours : [lancez son intégration](#hiring-onboarding).

[Vidéo : ajouter une employée](video:emp1-your-people@01:48)

### Modifier les informations d'une personne {#people-edit needs="MOD-02 edit"}

1. Ouvrez [People & HR · Employees](/hr/employees) et choisissez la personne.
2. Appuyez sur **Edit**. Vous y trouvez tous les champs du nouvel employé, plus **CNPS Work
   Injury Rate (%)** (« Taux CNPS accidents du travail (%) »).
3. Modifiez ce qu'il faut et enregistrez.

De nouvelles **Working Hours** (« Horaires de travail ») comptent dès aujourd'hui : les jours déjà arrêtés ne
changent pas. Une personne sans heures enregistrées est attendue à l'ouverture de votre société.

Le nom change aussi dans Users (« Utilisateurs ») et dans la messagerie. Un nouvel **Work Email** (« E-mail
professionnel ») ne change pas la connexion tant qu'un administrateur ne l'a pas confirmé
([Changer le nom ou l'e-mail d'une personne](#ctl-user-email)) : d'ici là, la fiche indique l'adresse avec
laquelle la connexion se fait encore.

Si votre rôle ne voit pas les salaires, le formulaire le dit et laisse la rémunération telle quelle. Le
statut se change avec les boutons de la fiche, pas ici.

### Fixer la rémunération d'une personne {#people-pay needs="MOD-02 edit"}

1. Ouvrez la fiche et appuyez sur **Pay** (« Rémunération »). Cet onglet liste le salaire de base, chaque
   indemnité et le **Total monthly gross** (« Brut mensuel total »).
2. Pour changer le salaire de base, appuyez sur **Edit**.
3. Pour ajouter une indemnité, appuyez sur **Add an Allowance** (« Ajouter une indemnité ») et remplissez :

   | Champ | Ce qu'il faut saisir |
   |---|---|
   | **Label** (« Libellé ») | Ce qui s'imprime sur le bulletin, `Transport` |
   | **Kind** (« Type ») | Une prime, une indemnité, une gratification régulière, un avantage en nature ou une retenue régulière |
   | **Amount** (« Montant ») | En francs |
   | **Paid** (« Payé ») | **Every Month** (« Tous les mois ») ou **One Month Only** (« Un seul mois ») : choisissez alors le **Month** (« Mois ») dont la paie la verse |
   | **Taxable** (« Imposable ») | Compte pour l'impôt sur le revenu |
   | **In CNPS base** (« Dans l'assiette CNPS ») | Compte pour les cotisations CNPS |
   | **Paid in cash** (« Versé en espèces ») | Décochez-la pour un avantage en nature, par exemple une voiture : il est imposé mais pas versé |

4. Appuyez sur **Add Allowance** (« Ajouter une indemnité »). Une indemnité de tous les mois compte dès la
   prochaine paie. Celle d'un seul mois indique par exemple `décembre 2026 seulement`, et n'est pas dans le
   **Total monthly gross**.
5. Pour en arrêter une, appuyez sur **Remove** (« Retirer ») sur sa ligne, puis sur **Remove Allowance**
   (« Retirer l'indemnité »). Les bulletins passés ne changent pas.

> **Important:** La paie verse ce que dit cet onglet, pas ce que dit un contrat. Quand un avenant signé
> change la rémunération de quelqu'un, son contrat propose **Update the Salary** (« Mettre à jour le
> salaire »), qui la recopie ici.

Une indemnité ne se modifie pas : retirez-la et ajoutez-la de nouveau. Personne ne doit approuver un changement de
rémunération, et personne n'en est informé : dites-le vous-même à la personne. La paie suivante l'utilise. Si
cette paie est déjà calculée, ouvrez-la et appuyez sur **Recompute** (« Recalculer ») ([Préparer le mois](#pay-run)).

[Vidéo : la paie d'une personne](video:emp1-your-people@01:34)

### Suspendre ou faire revenir une personne {#people-suspend needs="MOD-02 edit"}

1. Ouvrez la fiche.
2. Appuyez sur **Suspend** (« Suspendre ») et confirmez. À partir d'aujourd'hui, la personne n'est plus
   payée, n'acquiert plus de congés et n'est plus pointée. Les jours déjà travaillés restent payés, et son
   accès fonctionne toujours.
3. À son retour, appuyez sur **Reactivate** (« Réactiver »). Les jours de suspension restent non payés.

Personne n'est informé, pas même la personne : dites-le-lui vous-même. Suspendue par erreur ? Appuyez sur
**Reactivate** le même jour, et c'est comme si rien ne s'était passé.

> **Tip:** Une suspension donnée comme sanction, dans Discipline, apparaît dans les présences et se termine
> d'elle-même à son dernier jour. Elle ne touche pas à la paie. Seul **Suspend**, ici, arrête la paie.

### Mettre fin à l'emploi de quelqu'un {#people-end needs="MOD-02 edit"}

1. Ouvrez la fiche et appuyez sur **End Employment** (« Mettre fin à l'emploi »). ![La fin de l'emploi d'une personne](shot:people-end)
2. Indiquez le **Last Working Day** (« Dernier jour de travail ») et la **Reason** (« Motif »). Une **Note**
   est réservée aux RH : la personne ne la voit jamais.
3. Laissez les deux cases cochées, sauf si vous avez une raison de faire autrement :
   - **Close their login** (« Fermer son accès ») : la personne ne peut plus se connecter une fois partie.
     Cette case n'apparaît que pour quelqu'un qui a un accès, et seulement dans LIVE.
   - **End their contract** (« Mettre fin à son contrat ») : le contrat en cours se termine le même jour. Cette case
     n'apparaît que pour quelqu'un qui en a un.
4. Si des collègues lui rendent compte, ou si elle dirige un département, la fenêtre le dit. Appuyez sur
   **Open Organisation** (« Ouvrir l'organisation ») pour nommer qui prend la suite.
5. Appuyez sur **Record Last Day** (« Enregistrer le dernier jour ») quand le jour est à venir, ou sur
   **End Employment** quand c'est aujourd'hui ou un jour passé.

La personne est payée jusqu'à son dernier jour de travail inclus. Quand ce jour est à venir, elle continue
de travailler ; le lendemain matin, Praxis la passe à **Has Left** (« Parti ») et fait ce que vous avez
coché. Une sanction de licenciement dans Discipline ouvre cette même fenêtre.

D'ici là, la fiche indique la date du départ. Appuyez sur **Change** (« Modifier ») pour corriger la date
ou le motif. La personne a démissionné, puis a changé d'avis ? Appuyez sur **They Are Staying** (« La personne reste ») :
c'est comme si rien n'avait été enregistré. Personne ne peut mettre fin à son propre emploi : demandez à un collègue des RH.

Ce qui s'arrête, et ce qui reste, une fois la personne partie :

| Quoi | Ce qui se passe |
|---|---|
| La paie | Elle s'arrête après le dernier jour. La personne est sur la paie de ce mois pour les jours travaillés |
| Les congés, les présences et les demandes pour retard | Ils s'arrêtent |
| Les congés non pris | Les jours qui lui restent ne bougent pas. Avant son départ, [voyez combien](#time-leave-left). Praxis ne les paie pas : s'ils sont dus, ajoutez l'argent comme une indemnité pour **One Month Only** avant la dernière paie ([Fixer la rémunération d'une personne](#people-pay)) |
| Une avance pas entièrement reprise | La dernière paie prend la part habituelle. Le reste est toujours dû, et aucune paie ne le prend ensuite. Pour prendre plus, [modifiez la retenue](#pay-deduction-change) avant la dernière paie. Une retenue **On Hold** (« En pause ») ne prend rien : appuyez d'abord sur **Resume** (« Reprendre ») |
| Son accès, si vous l'avez coché | Il se ferme : la personne ne peut plus ouvrir Mon dossier RH ni ses bulletins. Téléchargez d'abord ce dont elle a besoin. Les RH retrouvent chaque bulletin sur sa fiche, sous **Payroll** (« Paie ») |
| Les demandes qui attendent sa réponse | Les nouvelles vont à la personne suivante. Celle déjà envoyée reste à son nom : le directeur général peut y répondre |
| Les congés qu'elle a demandés et qui attendent une réponse | Ils restent. Demandez à la personne qui doit répondre de les rejeter |
| Les personnes qui lui rendent compte | Elles gardent cette personne comme responsable tant que vous n'en nommez pas une autre |
| Sa fiche, ses documents et son historique | Ils restent |

Praxis ne prévient personne : ni la personne, ni son responsable, ni celui qui prépare la paie. Prévenez-les
vous-même.

[Vidéo : quand quelqu'un s'en va](video:emp1-your-people@03:29)

### Remettre la lettre qui met fin à l'emploi {#people-end-letter needs="MOD-12 create"}

Pour un licenciement, ou chaque fois que l'entreprise met fin à l'emploi. Pour un certificat de travail, choisissez
**Certificate of Employment** (« Certificat de travail ») à l'étape 2 et laissez de côté l'étape 4.

1. Ouvrez [Contrats](/hr/employees?view=contracts) et appuyez sur **New Contract** (« Nouveau contrat »).
2. Choisissez la personne dans **Employee** (« Employé »). Dans **Kind** (« Type »), choisissez **Termination Letter**
   (« Lettre de rupture »). Vérifiez la **Language** (« Langue »).
3. Dans **End Date** (« Date de fin »), donnez son dernier jour de travail : il n'est pas rempli pour vous. Appuyez sur
   **Create Draft** (« Créer le brouillon »).
4. Écrivez pourquoi. Dans **Clauses**, appuyez sur **Add Clause** (« Ajouter une clause ») et donnez le motif avec vos
   mots, comme dans le dossier. N'utilisez pas la clause **Reason** (« Motif ») qui est déjà là : elle indique **Does
   Not Apply** (« Ne s'applique pas »), et ce que vous y écrivez n'est pas imprimé.
5. Lisez toute la lettre à droite. Elle dit que le salaire dû et les congés non pris seront payés. Le motif y est-il ?
6. [Émettez-la et faites-la signer](#people-contract-sign), comme un contrat. Une fois émise, elle ne se modifie plus.

Vous avez fini quand la lettre signée est entre ses mains. Imprimez-la pour quelqu'un qui n'a pas d'accès.

### Faire revenir quelqu'un qui est parti {#people-return needs="MOD-02 edit"}

1. Ouvrez la fiche. Si la personne n'est pas dans la liste, cherchez son nom.
2. Appuyez sur **Bring Back** et confirmez. Elle est de nouveau **Active**, avec son
   historique.
3. Son accès reste fermé et son contrat reste terminé. Rouvrez l'accès dans
   [Control · Users](/control/users) et préparez un nouveau contrat.

> **Important:** Praxis ne garde pas les jours entre le départ et le retour. La paie suivante verse ce mois comme
> si la personne n'était jamais partie. Si elle a été absente quelques jours, lisez son bulletin avant de soumettre
> la paie.

### Ne plus interroger quelqu'un sur ses retards {#people-lateness needs="MOD-71 edit"}

Chaque semaine, Praxis envoie une demande d'explication à toute personne en retard 3 jours ou plus, ou de
plus de 4 heures au total. Pour quelqu'un dont le travail ne suit pas des heures fixes, vous pouvez l'arrêter.

1. Ouvrez la fiche et appuyez sur **Sanctions**.
2. Appuyez sur **Stop Lateness Queries** (« Arrêter les demandes pour retard ») et dites pourquoi. Une
   demande encore ouverte est fermée avec votre motif.
3. Pour recommencer, appuyez sur **Ask Again About Lateness** (« Reprendre les demandes pour retard »).

La personne à la tête de l'entreprise, qui ne rend compte à personne, n'est jamais interrogée. Sa fiche
l'indique.

### Donner un accès à quelqu'un {#people-login needs="MOD-67 create"}

1. Ouvrez une fiche qui indique **No login** (« Aucun accès »).
2. Appuyez sur **Provision Account** (« Créer le compte ») et choisissez ce que la personne peut faire.
   Tout est expliqué dans [Utilisateurs](#ctl-users).

Une fois l'accès créé, le bouton devient **Open Their Account** (« Ouvrir son compte »).

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| This person may already be on file | Quelqu'un a le même numéro de carte d'identité ou de CNPS | Ouvrez cette fiche. Ne continuez que s'il s'agit bien de deux personnes |
| This record cannot produce a contract yet. | Il manque des éléments nécessaires au contrat. Ils sont listés en dessous | Enregistrez quand même, puis **Fill Them In** quand vous les aurez |
| Without it they stay Pending: no pay, leave or attendance. | Il n'y a pas de date de début | Donnez la date de début dès qu'elle est convenue |
| Somebody can't report to themselves | Vous avez choisi la personne comme son propre responsable | Choisissez son responsable |
| *Name* already reports to this employee, directly or through someone else, so the line would loop | Le responsable choisi travaille sous cette personne | Choisissez quelqu'un d'autre, ou déplacez d'abord cette personne |
| Your role does not show pay, so it cannot be changed here. | Votre rôle ne voit pas les salaires | Demandez aux RH ou au directeur général |
| They started on *date*, so the last working day cannot be earlier | Le dernier jour est avant le premier | Corrigez le dernier jour, ou la date de début |
| You cannot end your own employment. Ask a colleague in HR | Quelqu'un d'autre doit l'enregistrer | Demandez à un collègue des RH |
| They have already left. Bring them back first, then record a later last day | Son dernier jour est passé | Appuyez sur **Bring Back**, puis sur **End Employment** |
| Only a CEO can close a CEO's login | Vous n'êtes pas directeur général | Décochez **Close their login**, ou demandez au directeur général |
| This is the last CEO who can sign in. Give the CEO role to somebody else first, or untick the login | Plus personne ne pourrait diriger la société dans Praxis | Donnez le rôle à quelqu'un d'autre, ou décochez **Close their login** |
| A driver needs a driving licence on file: its number, and the dates it is valid from and until. | **This person drives** est coché | Saisissez les trois, ou décochez la case |
| The payroll of that month is already validated, so it cannot pay this. Choose a later month. (« La paie de ce mois est déjà validée et ne peut plus la payer. Choisissez un mois plus tard. ») | Le mois de l'indemnité est passé | Choisissez le mois suivant |
| Logins are always live. Switch out of Test mode to provision one. | Un accès ne se crée jamais depuis TEST | Passez à LIVE, puis créez l'accès |

## Les documents du personnel {#people-papers screen=/hr/employees}

L'onglet **Documents** d'une fiche contient les documents de la personne. **Papers Checklist** (« Liste des
pièces ») liste chaque document que votre entreprise exige ou recommande, et où il en est. Chaque document
classé se trouve en dessous, avec sa copie.

![Les documents d'un chauffeur : un à vérifier, un demandé](shot:people-papers)

| Statut | Ce qu'il signifie |
|---|---|
| **On File** (« Enregistré ») | Il est là et valable |
| **Expiring** (« Expire bientôt ») | Il est là et expire bientôt |
| **To Check** (« À vérifier ») | La personne l'a envoyé. Les RH ne l'ont pas vérifié |
| **Requested** (« Demandé ») | Les RH l'ont demandé. Il n'est pas arrivé |
| **Sent Back** (« Renvoyé ») | Les RH ont refusé ce qui a été envoyé, et l'ont redemandé |
| **Expired** (« Expiré ») | Sa date est passée |
| **Missing** (« Manquant ») | Il est exigé et n'est pas là |
| **Not Required** (« Non requis ») | Il ne concerne pas cette personne |

[Vidéo : les papiers d'un chauffeur](video:emp1-your-people@02:38)

### Choisir les documents exigés {#people-papers-required needs="MOD-02 edit"}

1. Ouvrez [People & HR · Employees](/hr/employees) et appuyez sur l'engrenage, **Required Documents**
   (« Documents requis »).
2. Pour chaque document, choisissez **Not Required**, **Everyone** (« Tout le monde »), **Drivers Only**
   (« Chauffeurs uniquement ») ou **Foreign Staff Only** (« Personnel étranger uniquement »).
3. Appuyez sur **Save** (« Enregistrer »). Chaque dossier est aussitôt vérifié de nouveau, et un message dit
   combien de personnes cela concerne.

### Demander un document à quelqu'un {#people-papers-request needs="MOD-02 edit"}

1. Ouvrez la fiche, appuyez sur **Documents**, puis sur **Request Documents** (« Demander les documents »).
2. Cochez chaque document et choisissez le jour sous **Send By** (« À envoyer avant le »).
3. Vérifiez l'e-mail : **From** (« De »), **To** (« À ») et **Subject** (« Objet ») sont déjà remplis. Une
   personne mise en **Cc** ouvre le même lien et peut aussi envoyer des documents. Écrivez un **Message** si
   vous voulez dire pourquoi.
4. Appuyez sur **Request Document** (« Demander le document »), ou sur le bouton qui les compte si vous en
   demandez plusieurs. La personne reçoit un e-mail avec un lien qui s'ouvre sans compte, et la demande
   figure aussi dans **My HR** (« Mon dossier RH »).
5. **Link Ready** (« Lien prêt ») montre le même lien. Appuyez sur **Copy** (« Copier ») pour l'envoyer par
   messagerie à quelqu'un qui n'a pas d'e-mail.

Le lien cesse de fonctionner 30 jours après la date que vous avez donnée. Tant qu'un document est attendu,
**Copy Link** (« Copier le lien ») le redonne. Pour ne plus demander un document, appuyez sur **Stop
Asking** (« Ne plus demander ») sur sa ligne.

[Vidéo : demander un papier](video:emp1-your-people@03:09)

### Vérifier un document reçu {#people-papers-check needs="MOD-02 edit"}

1. Filtrez la liste par Papers to Check, et ouvrez la fiche. Dans **Documents**, le document indique **To
   Check**.
2. Appuyez sur **View** (« Voir ») pour le lire.
3. Appuyez sur **Accept** (« Accepter »). **View the File** (« Voir le fichier ») le montre encore. Saisissez son **Document Number** (« Numéro du document »), et
   **Expires On** (« Expire le ») s'il a une date d'expiration, puis appuyez de nouveau sur **Accept**. Il passe à **On File**.
4. S'il ne convient pas, appuyez sur **Reject** (« Rejeter »), écrivez **What Is Wrong** (« Ce qui ne va
   pas »), puis **Send Back** (« Renvoyer »). La personne sait pourquoi et le document lui est redemandé.

Si vous aviez déjà enregistré ce document sans son fichier, l'accepter le complète : une seule ligne, avec la
copie, le numéro et les dates. Les documents enregistrés auparavant sur deux lignes sont signalés sous
**Listed Twice** (« Enregistré en double ») : appuyez sur **Merge** (« Fusionner ») pour n'en faire qu'un.

[Vidéo : contrôler un papier reçu](video:emp1-your-people@02:51)

### Ajouter un document vous-même {#people-papers-add needs="MOD-02 edit"}

1. Dans **Documents**, appuyez sur **Add Document** (« Ajouter un document »), ou sur **Add** (« Ajouter »)
   sur une ligne de la liste.
2. Choisissez le type de document. **Find a Document** (« Trouver un document ») permet de le chercher.
3. Choisissez le fichier : une photo, une copie numérisée ou un PDF, jusqu'à 6 Mo. Pour un document gardé
   seulement au bureau, laissez le fichier vide : il est classé **Paper only** (« Papier uniquement »).
4. Remplissez **Number** (« Numéro »), **Issued On** (« Date de délivrance ») et **Expires On**, puis appuyez sur
   **Add to File** (« Ajouter au dossier »).

Pour corriger un document, appuyez sur **Edit** sur sa ligne. Pour l'ôter de la fiche, appuyez sur
**Remove** (« Retirer »), puis sur **Remove Document** (« Retirer le document ») : il ne s'affiche plus ici. Sa
copie va dans la [Corbeille](#lib-trash) de la Bibliothèque, où elle peut être restaurée pendant 30 jours. Ensuite
elle est supprimée définitivement.

### Utiliser une photo d'identité comme image {#people-papers-avatar needs="MOD-02 edit"}

1. Ajoutez sa **Passport photograph** (« Photo d'identité ») dans **Documents**.
2. Appuyez sur **Use as Avatar** (« Utiliser comme avatar »), quand Praxis le propose ou plus tard sur sa
   ligne.

Une image que la personne a choisie elle-même passe toujours en premier à l'intérieur de Praxis.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| No email address on file. You will get a link to send them by chat. | Il n'y a pas d'adresse où envoyer la demande | Envoyez la demande, puis **Copy** le lien |
| Enter a valid email address. « Saisissez une adresse e-mail valide. » | L'adresse sous **To** manque ou est mal saisie | Corrigez-la |
| *Paper* has already been requested from this person | Il est déjà demandé | Attendez, ou appuyez sur **Copy Link** et relancez la personne |
| They have sent it. Accept or reject it instead | Il est arrivé avant que vous arrêtiez la demande | Vérifiez-le |
| That file is *x* MB and the limit is 6 MB. | Le fichier est trop lourd | Photographiez-le dans une résolution plus basse, ou joignez un PDF |
| Accept this Passport photograph first, then use it as the avatar. | La personne l'a envoyée et personne ne l'a vérifiée | Appuyez d'abord sur **Accept** |
| This person has left; papers are not asked of them | La personne ne travaille plus ici | Rien |

## Importer des employés {#people-import screen=/hr/employees/import needs="MOD-02 create, MOD-02 edit"}

Pour ajouter beaucoup de personnes à la fois, ou mettre à jour beaucoup de fiches, remplissez le modèle
Excel et chargez-le. C'est le plus simple quand votre entreprise commence avec Praxis.

![L'import des employés à partir du modèle](shot:people-import)

[Vidéo : importer tout le personnel](video:emp1-your-people@06:10)

### Importer une liste {#people-import-run needs="MOD-02 create, MOD-02 edit"}

1. Ouvrez [People & HR · Employees](/hr/employees) et appuyez sur **Import** (« Importer »).
2. Appuyez sur **Download Template** (« Télécharger le modèle »). Il contient les colonnes à remplir et les
   listes de choix : vos sociétés, vos départements et les types de contrat.
3. Remplissez une personne par ligne. Donnez le **Matricule** de quelqu'un qui est déjà enregistré ;
   laissez-le vide pour une nouvelle personne. Une cellule vide ne change rien. Saisissez `#CLEAR` pour
   effacer ce qui est enregistré.
4. Déposez le fichier sur la page. Rien n'est encore enregistré : lisez ce que chaque ligne va faire.

   | Résultat | Ce qui va se passer |
   |---|---|
   | **New** (« Nouveau ») | La personne est ajoutée |
   | **Update** (« Mettre à jour ») | Les champs différents changent. Ils sont listés sous **What Changes** (« Ce qui change ») |
   | **Unchanged** (« Inchangées ») | La fiche dit déjà la même chose |
   | **Pick Who** (« Choisir la personne ») | Le nom ressemble à celui de quelqu'un d'enregistré. Choisissez la personne, ou **A different person: create them** (« Une autre personne : la créer ») |
   | **Not Loaded** (« Non chargé ») | La ligne a une erreur, écrite à côté |

5. Décochez une ligne pour la laisser de côté.
6. Appuyez sur le bouton de chargement, qui indique combien de personnes il va charger, et confirmez avec
   **Load Employees** (« Charger les employés »). **Import Finished** (« Import terminé ») compte ce qui a
   été fait, et **Rows to look at** (« Lignes à vérifier ») liste ce qui ne l'a pas été.

Un fichier contient au plus 2 000 personnes et pèse au plus 1,5 Mo. Les soldes de congés peuvent être
apportés dans la même feuille, en jours.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| Loaded as not contract-ready. Missing: *facts* | La personne est ajoutée, et un contrat aurait des trous | Complétez ces éléments plus tard, sur sa fiche |
| Pending until the start date, *date*, then Active by itself | Son premier jour est à venir | Rien |
| *Name* left on *date*. Loading this row changes their record and does not bring them back | Une ligne correspond à quelqu'un qui est parti | Appuyez sur **Bring Back** sur sa fiche si la personne revient |
| Department "*name*" is not set up in Praxis yet. It is recorded as text | Personne n'a ajouté ce département | Ajoutez-le dans [Organisation](/hr/organisation), puis choisissez-le sur la fiche |
| Same ID card number as *name*, already on file | C'est peut-être la même personne | Choisissez-la, ou **A different person: create them** |

## Contrats {#people-contracts screen=/hr/employees?view=contracts}

Cette vue contient tous les contrats que votre entreprise a établis : contrats de travail, conventions de
stage et de prestation, avenants, lettres d'offre, certificats de travail et lettres de licenciement. Praxis
rédige le document à partir de la fiche de la personne et de vos propres textes.

![Les contrats, ceux à surveiller en premier](shot:people-contracts)

La bande du haut liste les contrats à regarder dans les 60 prochains jours : les périodes d'essai et les
durées déterminées qui se terminent, et ceux dont l'échéance est passée, **Past Its End** (« Terme
dépassé »), que personne n'a renouvelés ni clos. **Open** (« Ouvrir ») en ouvre un. En dessous se trouvent les
totaux, **Contracts** (« Contrats »), **Drafts** (« Brouillons »), **Issued** (« Émis »), **Signed**
(« Signés ») et **Ended** (« Terminés ») : appuyez sur l'un d'eux pour ne voir que ceux-là. Puis une recherche par
nom, titre ou numéro, et tous les contrats, le plus récent en premier. Un avenant a sa propre ligne. Les
anciennes périodes d'un contrat renouvelé, et un brouillon inachevé, sont repliés dessous : appuyez sur la
ligne qui les compte.

Praxis n'envoie aucun rappel quand une période d'essai ou une durée déterminée va se terminer : regardez la bande
chaque semaine.

Appuyez sur un contrat pour l'ouvrir. Tout se fait sur sa page : un bouton principal, qui est votre prochaine
étape, **View** (« Voir ») pour le document imprimé, et les trois points pour le reste. En haut, **Draft**
(« Brouillon »), **Issued** et **Signed** montrent où il en est.

Qui est informé, et ce qui peut être annulé :

| Quand vous | Qui est informé | Peut-on revenir en arrière ? |
|---|---|---|
| Préparez un brouillon | Personne | Oui : **Delete Draft** (« Supprimer le brouillon ») |
| L'émettez | Les autres personnes qui peuvent ouvrir les contrats. Pas l'employé | Non : mettez-y fin et préparez-en un autre |
| Signez pour la société | Personne, tant que les deux n'ont pas signé | Non |
| L'envoyez pour signature | La personne, par e-mail | Un nouvel envoi remplace le premier lien |
| Recevez la dernière signature | Les autres personnes qui peuvent ouvrir les contrats, et la personne, qui reçoit sa copie par e-mail | Non |
| Y mettez fin | Les autres personnes qui peuvent ouvrir les contrats. Pas l'employé | Non |

| Colonne | Ce qu'elle montre |
|---|---|
| **Employee** (« Employé ») | La personne concernée, et le jour de la dernière modification |
| **Contract** (« Contrat ») | Son type et son numéro, et les anciennes périodes repliées dessous |
| **Effective** (« En vigueur ») | Le jour où il commence |
| **Ends** (« Fin ») | Le jour où il se termine ou s'est terminé, quand il en a un |
| **Status** (« Statut ») | Où il en est. **Signed on file** (« Signé, au dossier ») : la copie signée est jointe |

| Statut | Ce qu'il signifie |
|---|---|
| **Draft** (« Brouillon ») | En préparation. L'employé ne le voit pas. Toute personne qui peut ouvrir les contrats le voit. Il peut être modifié ou supprimé |
| **Issued** (« Émis ») | Son texte est fixé et il a son numéro. Il attend les signatures |
| **Signed** (« Signé ») | Les deux parties ont signé dans Praxis, ou les RH ont dit qu'il a été signé sur papier |
| **Past Its End** | Sa date de fin est passée et il n'a été ni renouvelé ni terminé |
| **Ended** (« Terminé ») | Il a pris fin |

[Vidéo : les contrats à regarder](video:emp1-your-people@04:01)

### Préparer un contrat {#people-contract-new needs="MOD-12 create"}

Un contrat peut être préparé, envoyé et signé avant le premier jour de la personne. Elle reste tout de même
**Pending** (« En attente ») jusqu'à ce jour.

Le contrat est écrit à partir de la fiche de la personne. Commencez donc par [compléter la fiche](#people-edit) :
naissance, pièce d'identité, responsable, lieu et horaires de travail, puis [sa rémunération](#people-pay). Vérifiez
aussi l'**Employer Entity** (« Société employeur ») : c'est la société qui signe, et le cachet doit être le sien.

1. Ouvrez [People & HR · Contracts](/hr/employees?view=contracts) et appuyez sur **New Contract**
   (« Nouveau contrat »).
2. Choisissez l'employé sous **Employee** (« Employé »), le type sous **Kind** (« Type ») et la langue sous
   **Language** (« Langue ») : l'anglais, le français ou celle de votre entreprise par défaut.
   La langue n'est pas demandée quand les documents du personnel de votre entreprise sont dans une seule langue.
3. Vérifiez la **Start Date** (« Date de début »). Pour un premier contrat, elle vient de la fiche. Pour un deuxième,
   saisissez-la. Donnez une **End Date** (« Date de fin ») pour une durée déterminée.
4. Pour un avenant, **Contract Amendment** (« Avenant au contrat »), choisissez le **Contract to Amend**
   (« Contrat à modifier »). Ses conditions sont recopiées : vous ne changez que ce qui change.
5. Appuyez sur **Create Draft** (« Créer le brouillon »). Le contrat s'ouvre, déjà rédigé.

Une personne partie peut encore recevoir une lettre de licenciement ou un certificat de travail.

[Vidéo : préparer un contrat](video:emp1-your-people@04:20)

### Compléter et vérifier un brouillon {#people-contract-write needs="MOD-12 edit"}

1. Ouvrez le contrat. Ce que vous saisissez s'enregistre tout seul : **All changes saved** (« Toutes les
   modifications sont enregistrées ») le dit.
   ![Un brouillon de contrat et ce qui reste à compléter](shot:people-contract-draft)
2. La ligne du haut compte ce qui reste à compléter, puis ce qui est à vérifier. Appuyez sur un élément pour
   y aller.
3. Dans **Details** (« Détails »), complétez chaque champ. La petite étiquette à côté d'un champ dit d'où
   vient sa valeur : **Employee File** (« Dossier de l'employé »), **Company** (« Société »), **Contract
   Defaults** (« Valeurs des contrats »), **Standard** ou **Typed Here** (« Saisi ici »). **Draft with AI**
   rédige les fonctions, que vous corrigez. Quand vous complétez la fiche de la personne, le brouillon ouvert suit.
   - **Classification** est la catégorie et l'échelon de la personne dans votre convention collective,
     `Category 4, step A`. Demandez à votre comptable si vous ne les connaissez pas.
   - **Signing For the Company** (« Signataire pour la société ») est le nom de la personne qui signe. La case est
     vide quand la fiche de votre société ne nomme aucun représentant légal : saisissez le nom.
4. Dans **Clauses**, lisez le texte. Décochez **Include in the Document** (« Inclure dans le document ») pour
   laisser une clause de côté, appuyez sur **Add Clause** (« Ajouter une clause ») pour en écrire une, ou sur
   **Restore Standard** (« Rétablir le standard ») pour annuler vos changements.
5. Le document à droite est celui qui sera imprimé. **View** l'ouvre seul. Sur un téléphone, **Edit**
   (« Modifier ») et **Preview** (« Aperçu ») passent des champs au document.

Une clause marquée **Statutory** (« Prévue par la loi ») suit le Code du travail. Praxis vous avertit quand vous en
modifiez une, et elle ne peut pas être laissée de côté. Choisissez la **Contract Language** (« Langue du contrat »)
avant de modifier une clause : une autre langue ramène les textes d'origine.

[Vidéo : compléter un brouillon](video:emp1-your-people@04:32)

### L'émettre, le signer et le classer {#people-contract-sign needs="MOD-12 edit"}

1. Quand la ligne indique **Ready to issue** (« Prêt à émettre »), appuyez sur **Issue Contract** (« Émettre
   le contrat ») et confirmez. Le texte est fixé à partir de là, et le contrat prend son numéro. Si
   vous appuyez trop tôt, chaque case vide est nommée et la première s'ouvre. L'employé n'est pas informé.
2. {needs="MOD-12 approve"} Appuyez sur **Sign for the Company** (« Signer pour la société »). Praxis vous
   demande de prouver que c'est bien vous, comme pour toute signature. Faites-le en premier : le contrat ne peut
   pas partir par e-mail avant. Il porte votre signature et le cachet de la société : s'il vous manque l'un
   ou l'autre, une note dit lequel, et vous ne pouvez pas signer avant d'avoir les deux. **Open My Signature**
   (« Ouvrir Ma signature ») est l'endroit où préparer la vôtre. Si vous n'avez pas le cachet, demandez à un
   collègue qui l'a d'ouvrir ce contrat et de le signer : Praxis ne le prévient pas, et ne vous prévient pas quand il a
   signé. Ouvrez de nouveau le contrat pour le voir. Le cachet est celui de l'**Employer Entity** (« Société
   employeur ») inscrite sur la fiche. Ce n'est pas la bonne société ? Un contrat émis ne se modifie pas :
   [mettez-y fin](#people-contract-end), corrigez la fiche et préparez-en un autre.
   ![L'onglet Signing d'un contrat émis](shot:people-contract-signing)
3. La personne signe de l'une de ces trois façons :
   - Dans **My HR** (« Mon dossier RH »), quand elle a un accès ([Contrats](#ws-my-hr-contracts)). Praxis ne lui dit
     pas qu'il est là : dites-lui d'ouvrir **My HR**, puis **Contracts** (« Contrats »).
   - Par e-mail : appuyez sur **Send for Signature** (« Envoyer pour signature »), qui devient le bouton
     principal une fois que l'entreprise a signé. Choisissez l'adresse sous **Send To** (« Envoyer à »), vérifiez
     l'e-mail et appuyez sur **Send** (« Envoyer »).
     Elle lit et signe à partir d'un lien, avec un code envoyé à la même adresse. Le lien s'ouvre dans
     n'importe quel navigateur et ne demande jamais de se connecter. Il dure 7 jours, et un nouvel envoi le
     remplace.
   - Sur papier : dans l'onglet **Signing** (« Signature »), appuyez sur **Print** (« Imprimer ») et faites signer.
4. Vous avez fini quand le contrat indique **Signed**. Quand les deux ont signé dans Praxis, cela se fait tout
   seul : l'exemplaire signé va dans la [Bibliothèque](/library/documents) et dans les **Documents** de la personne,
   et lui est envoyé par e-mail.

{needs="MOD-12 approve"} Pour un contrat signé sur papier, appuyez sur **Upload Signed Copy** (« Joindre l'exemplaire
signé »), puis sur **Mark Signed** (« Marquer comme signé »). Si vous n'avez pas encore la copie, appuyez seulement
sur **Mark Signed** et joignez la copie plus tard. Rien n'est envoyé par e-mail : donnez son exemplaire à la
personne.

[Vidéo : signer un contrat](video:emp1-your-people@04:54)

### Renouveler ou modifier un contrat {#people-contract-renew needs="MOD-12 create"}

1. Ouvrez le contrat, depuis la liste ou la bande du haut.
2. Pour prolonger une durée déterminée, appuyez sur les trois points, puis sur **Renew** (« Renouveler »), et
   confirmez avec **Create the Renewal** (« Créer le renouvellement »). Une fois l'échéance passée, **Renew**
   est le bouton principal. Un nouveau brouillon s'ouvre :
   il commence le lendemain de la fin de l'ancien, pour la même durée et les mêmes conditions. Modifiez ce
   qui a été convenu, puis émettez-le et faites-le signer. L'ancien contrat se termine quand le nouveau est
   signé.
3. Pour changer une condition d'un contrat en cours, par exemple le poste ou la rémunération, appuyez sur les
   trois points, puis sur **Amend** (« Modifier par avenant »).

> **Important:** Une fois signé un avenant qui change la rémunération, appuyez dessus sur **Update the
> Salary** (« Mettre à jour le salaire »). La paie lit la fiche de la personne, pas le contrat.

### Mettre fin à un contrat {#people-contract-end needs="MOD-12 approve"}

1. Quand quelqu'un part, utilisez [la fin de l'emploi](#people-end) : elle termine le contrat le même jour.
2. Pour terminer un contrat et garder la personne, ouvrez-le, appuyez sur les trois points, puis sur **End
   Contract** (« Mettre fin au contrat »), et confirmez. Il se termine aujourd'hui, et cela ne s'annule pas.
   L'employé n'est pas informé.

{needs="MOD-12 delete"} Un brouillon créé par erreur se supprime de la même façon, avec **Delete Draft**. Il quitte la
liste aussitôt. Un contrat émis n'est jamais supprimé : on y met fin.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| The start date *date* is more than two years from now. Check the year. | L'année est sans doute mal saisie | Corrigez la date de début |
| *Name* is suspended. Reactivate them on their staff file before preparing a contract | On ne prépare pas de contrat pour une personne suspendue | Appuyez sur **Reactivate** sur sa fiche |
| *Name* left on *date*. Bring them back on their staff file before preparing a contract | La personne ne travaille plus ici. Une lettre de licenciement et un certificat de travail restent possibles | Appuyez sur **Bring Back** (« Réintégrer ») sur sa fiche |
| This contract cannot be issued yet | Une case obligatoire est vide. Le message nomme chacune | Appuyez sur **Go to the Box** (« Aller à la case ») à côté, remplissez-la et émettez à nouveau |
| Only a draft can be deleted. This contract was issued: end it instead. | Il a été remis à quelqu'un | Mettez-y fin |
| Sign for the company first, then send it to the person. | L'entreprise signe en premier | Appuyez sur **Sign for the Company** |
| Ask an administrator to give you the company seal: this contract carries it. « Demandez à un administrateur de vous confier le cachet de la société : ce contrat le porte. » | Vous pouvez signer, mais vous n'avez pas le cachet de cette société | Demandez le cachet, ou faites signer un collègue qui l'a |
| Signing by emailed link is switched off for your company | Votre entreprise ne l'utilise pas | Faites signer dans **My HR**, ou sur papier |
| Add an email address on the employee's file, then send it. | Il n'y a pas d'adresse où l'envoyer | Ajoutez-la sur la fiche |
| This contract already has a renewal. It is open now. | Quelqu'un l'a déjà préparé | Complétez celui-là |
| This contract states the person's pay, which your role does not see. Ask HR to open it for you. | Votre rôle ne voit pas les salaires | Demandez aux RH |

## Configurer les contrats {#people-contract-configure screen=/hr/contracts/configure}

Chaque nouveau contrat part du texte de votre entreprise. **Configure** (« Configurer »), dans la vue
[Contrats](/hr/employees?view=contracts), est l'endroit où il est tenu : un texte pour chaque type de
contrat, en anglais et en français.

![Le texte dont partent les nouveaux contrats](shot:people-contract-configure)

### Rédiger les textes de votre entreprise {#people-contract-wording needs="MOD-12 approve"}

1. Dans [Contrats](/hr/employees?view=contracts), appuyez sur **Configure**.
2. Dans **Wording** (« Textes »), choisissez le type de contrat et la langue. La langue n'est pas demandée quand
   les documents du personnel de votre entreprise sont dans une seule langue. Modifiez les clauses, leur ordre
   et leurs mots, puis appuyez sur **Save Wording** (« Enregistrer le texte »). Les nouveaux contrats
   l'utilisent. Les contrats déjà faits gardent le leur.
3. Pour revenir au texte livré avec Praxis, appuyez sur **Restore Standard** (« Rétablir le standard »).
4. Dans **Company Defaults** (« Valeurs de la société »), donnez les heures par semaine, les jours de congé
   par mois et votre convention collective dans les deux langues. Appuyez sur **Save Defaults**
   (« Enregistrer les valeurs par défaut »).

## Organisation {#people-organisation screen=/hr/organisation}

Cette page dessine votre entreprise : ses départements, qui dirige chacun, qui y travaille et qui rend
compte à qui. Deux choses en dépendent. Une demande de congé va d'abord au responsable de la personne, et
une étape d'approbation peut être confiée à un département.

![L'organigramme par département](shot:people-organisation)

| Élément | Ce qu'il fait |
|---|---|
| **Departments** (« Départements »), **Reporting Lines** (« Liens hiérarchiques ») | L'organigramme par département, ou selon qui rend compte à qui |
| Le champ de recherche | Trouve une personne, un poste ou un département, et y va |
| **Expand All** (« Tout déplier »), **Collapse All** (« Tout replier ») | Ouvre ou ferme toutes les branches |
| **Download PDF** (« Télécharger le PDF ») | L'organigramme sur une page, à imprimer ou à envoyer. Un directeur général dont les sociétés sont tenues séparées choisit la société à imprimer |
| **Add Department** (« Ajouter un département ») | En ajoute un. Seulement pour ceux qui peuvent modifier les départements |
| La case d'un département | Son nom, son responsable et les personnes qui s'y trouvent |
| **No Department** (« Sans département ») | Les personnes dont la fiche ne nomme aucun département |

Appuyez sur une personne pour voir son statut, son responsable, ceux qui lui rendent compte et si elle a un
accès. Appuyez sur un département pour voir son code, son responsable, ce à quoi il est rattaché et ses
membres.

Quand votre groupe tient ses sociétés séparées, un directeur général les voit toutes. Les autres ne voient que la leur, avec le
directeur général de l'autre société en haut de l'organigramme et le nom de cette société.

[Vidéo : l'organigramme](video:emp1-your-people@05:34)

### Changer le responsable ou le département de quelqu'un {#people-org-move needs="MOD-02 edit"}

1. Ouvrez [People & HR · Organisation](/hr/organisation).
2. Faites glisser la personne sur son nouveau responsable ou département. Ou appuyez dessus, puis sur
   **Manage** (« Gérer »), et utilisez **Change Manager** (« Changer de responsable ») ou **Change
   Department** (« Changer de département »).
3. Lisez ce qui va changer et confirmez. Quand vous placez quelqu'un dans un département, une case propose
   qu'il rende aussi compte à son responsable. Décochez-la si son responsable ne change pas.

Sa prochaine demande de congé va au nouveau responsable. Une demande déjà envoyée reste chez le
responsable qui l'a reçue.

[Vidéo : changer un responsable ou un département](video:emp1-your-people@05:45)

### Ajouter ou modifier un département {#people-org-department needs="MOD-67 edit"}

1. {needs="MOD-67 create"} Appuyez sur **Add Department**. Donnez son nom ; le code est proposé. **Sits
   Under** (« Rattaché à ») est le département au-dessus. Un directeur général dont les sociétés sont tenues séparées choisit
   aussi la sienne sous **Company** (« Société »), ou **Every Company** (« Toutes les entreprises »).
2. Pour en modifier un, appuyez dessus, puis sur **Rename** (« Renommer »), **Set Head** (« Définir le
   responsable ») ou **Move Department** (« Déplacer le département »). La fenêtre dit ce qui suit : qui peut
   voir les dossiers du département, et qui approuve pour lui.
3. {needs="MOD-67 delete"} Pour en ôter un, appuyez sur **Remove Department** (« Supprimer le département »). Il
   doit d'abord être vide.

Dans TEST, seul l'organigramme change. Ce que chacun peut voir et approuver se décide toujours dans LIVE.

#### Messages que vous pouvez voir

| Message | Ce qu'il signifie | Que faire |
|---|---|---|
| This department still has *3 people*. Move them first, then remove it. | Il n'est pas vide | Déplacez les personnes, les départements rattachés et ses postes ouverts |
| *Name* already reports to this employee, directly or through someone else, so the line would loop | Le nouveau responsable travaille sous cette personne | Déplacez d'abord cette personne |
| Nobody is in HR records yet | Il n'y a personne à dessiner | Ajoutez votre personnel dans [Employés](/hr/employees) |

#### Voir aussi

- [My HR](#ws-my-hr) : ce que vos employés voient et font eux-mêmes.
- [Utilisateurs](#ctl-users) : les accès, et ce que chacun peut faire.
- [Évaluations](#hr-appraisals) : les indicateurs et les évaluations, qui suivent l'intitulé du poste.

```legend people-employees
1: Ajoute une personne
2: Ajoute ou met à jour plusieurs personnes à partir d'Excel
3: Les documents que chacun doit avoir
4: Trouve une personne
```

```legend people-record
1: Modifie ses informations
2: La fait commencer avant son premier jour
3: Tout ce que Praxis tient à son sujet
```

```legend people-new
1: Le seul champ obligatoire
2: Passe à l'emploi, puis aux documents
```

```legend people-end
1: La personne est payée jusqu'à ce jour inclus
2: Pourquoi elle part
3: Se terminent le même jour
4: Nomme qui prend la suite
```

```legend people-papers
1: Demande un document, par e-mail et par lien
2: En classe un vous-même
3: Il convient : il est enregistré
4: Il ne convient pas : il est renvoyé avec le motif
```

```legend people-import
1: Le modèle Excel
```

```legend people-contracts
1: Prépare un contrat
2: Les textes de votre entreprise
```

```legend people-contract-draft
1: Fixe le texte, une fois tout complété
2: Le document imprimé seul
3: Tout le reste
```

```legend people-contract-signing
1: Ce qui manque avant que l'entreprise puisse signer
2: Signer pour l'entreprise, envoyer à la personne, et tout le reste
3: Ou sur papier : imprime le contrat à signer
```

```legend people-contract-configure
1: Les nouveaux contrats l'utilisent
2: Un texte pour chaque type de contrat
```

```legend people-organisation
1: En ajoute un
2: L'organigramme sur une page
```
