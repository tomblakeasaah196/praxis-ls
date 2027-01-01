---
title: Données de base
summary: Le flux de travail Configure (« Configuration »), et les fiches que tous les autres écrans lisent : clients, fournisseurs, vos propres sociétés, trésorerie, devises, taux, catalogue des frais, fiscalité, types de service et les listes où puisent tous les formulaires.
---

Master Data contient les fiches que le reste de Praxis lit : qui sont vos clients et vos fournisseurs,
laquelle de vos propres sociétés facture et achète, les comptes bancaires et de caisse par lesquels passe
l'argent, les devises et les taux que vous utilisez, les mots dans lesquels vos coûts et vos factures sont
rédigés, les règles fiscales, les services que vous vendez et les listes où puisent tous les formulaires. Toute personne qui ouvre un dossier, établit
un devis ou facture utilise ces fiches. Un groupe plus restreint les tient à jour.

## Le flux de travail Configure {#md-configure}

**Configure** (« Configuration ») est un flux de travail du ruban. Il regroupe les domaines où votre
entreprise est paramétrée et gouvernée, plutôt que le travail quotidien d'un service. Master Data est le
premier d'entre eux.

![Le flux de travail Configure et ses domaines](shot:md-configure)

| Domaine | À quoi il sert |
|---|---|
| [Master Data](/master) (« Données de base ») | Les fiches que tous les autres écrans lisent : ce chapitre et ceux vers lesquels il renvoie |
| [Library](/library) (« Bibliothèque ») | Tous les documents classés dans Praxis, au même endroit, la corbeille où un fichier retiré attend 30 jours, et les vidéos de formation ([Bibliothèque](#lib-access)) |
| [Control](/control) (« Contrôle interne ») | Ce qui attend une décision, les circuits d'approbation qui la prennent, les alertes de conformité, les utilisateurs et les rôles, le journal d'audit et le contrôle de l'IA. Le chapitre : [Control](#ctl-access) |
| [Settings & Admin](/settings) (« Paramètres et administration ») | L'apparence et le comportement de Praxis pour votre entreprise : apparence, écran de connexion, application, pages du site web, numérotation, signatures et modèles des documents, appels et catalogue des modules. Le chapitre : [Settings & Admin](#set-access) |

La ligne sous le ruban commence par le domaine où vous êtes, **Master Data** (« Données de base »). Appuyez dessus pour passer à
un autre domaine de Configure. Un domaine que votre entreprise ne vous a pas ouvert n'est pas dans cette
liste. Sur un téléphone, appuyez sur **Configure** dans la barre en bas, puis sur le domaine voulu
([Sur un téléphone](#gs-find-your-way-phone)).

[Vidéo : Configure et Master Data](video:mdp1-clients-and-suppliers@00:36)

### Ouvrir Master Data {#md-open}

1. Appuyez sur **Configure** (« Configuration ») dans le ruban. Master Data s'ouvre sur sa vue d'ensemble de
   toutes les sections.
2. Appuyez sur une section dans la ligne sous le ruban, par exemple **Clients**.
3. Pour revenir à la vue d'ensemble, appuyez sur Master Data Overview à la fin de cette ligne. Sur un
   écran trop étroit pour lui, appuyez sur **Master Data** au début de la ligne, puis sur **Master Data** dans la
   liste.

## Les sections de Master Data {#md-sections screen=/master}

Master Data compte dix sections. Chacune s'ouvre depuis la ligne sous le ruban, depuis
[Master Data Overview](/master) ou avec Ctrl+K. Une section que vous ne pouvez pas ouvrir n'est pas dans la ligne.

| Section | Ce qu'elle contient | Chapitre |
|---|---|---|
| [Clients](/master/clients) | Les sociétés que vous facturez : leur raison sociale, leurs immatriculations, leurs documents, leurs contacts, leurs conditions et qui s'en occupe | [Clients](#mdp-clients) |
| [Suppliers](/master/suppliers) | Les sociétés auprès desquelles vous achetez : la même chose, plus la façon de les payer, la retenue à la source et leur fiche d'évaluation | [Fournisseurs](#mdp-suppliers) |
| [Corporate Entities](/master/corporate-entities) (« Entités juridiques ») | Vos propres sociétés : les entités juridiques qui facturent, achètent, emploient et rendent compte, avec leurs immatriculations, leurs actionnaires, leur fiscalité, leur papier à en-tête et leur calendrier | [Entités juridiques](#mdp-entities) |
| [Treasury](/master/treasury-accounts) (« Comptes de trésorerie ») | Vos comptes bancaires, de caisse et de mobile money, leurs signataires et leur rapprochement | [Comptes de trésorerie](#mdm-treasury) |
| [Currencies](/master/currencies) (« Devises ») | Les devises dans lesquelles vous travaillez et leurs taux de change | [Devises](#mdm-currencies) |
| [Expense Rates](/master/expense-rates) (« Tarifs ») | Les tarifs de vos prestataires, par exemple les tarifs du port, des compagnies maritimes et du transport | [Tarifs](#mds-rates) |
| [Financial Dictionary](/master/financial-dictionary) (« Catalogue des frais ») | Les lignes de coût et de revenu avec lesquelles sont rédigés les devis, les chiffrages et les factures | [Catalogue des frais](#mds-dictionary) |
| [Tax](/master/tax-jurisdictions) (« Taxes et taux ») | Les taux d'impôt par pays : TVA, retenues, impôt sur les sociétés et impôts sur les salaires, chacun daté du jour où il s'applique | [Taxes et taux](#mdm-tax), [Mettre à jour les taux après une nouvelle loi de finances](#rates-where) |
| [Service Types](/master/service-types) (« Types de service ») | Les services que vous vendez, leurs jalons, leurs documents et leurs conditions commerciales | [Types de service](#mds-service-types) |
| [Operating Standards](/master/operating-standards) (« Référentiels d'exploitation ») | Les listes où puisent tous les formulaires, par exemple les régimes douaniers, les Incoterms, les types de conteneur et les unités, ainsi que les transporteurs et les autorités | [Référentiels d'exploitation](#mds-standards) |

[Vidéo : les sections de Master Data](video:mdp1-clients-and-suppliers@00:48)

#### Voir aussi

- [Clients](#mdp-clients)
- [Entités juridiques](#mdp-entities)
- [Les modifications soumises à approbation](#mdp-approvals)

```legend md-configure
1: Le flux de travail Configure
2: Le domaine où vous êtes : appuyez dessus pour passer à un autre domaine de Configure
3: Les sections de Master Data
4: Toutes les sections sur une seule page
```
