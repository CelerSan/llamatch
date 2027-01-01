# Journal des versions

Les changements importants de Llamatch, du plus récent au plus ancien.

## À venir

### Changé

- **Interface réorganisée** : seul ce qui sert à chaque message reste affiché. Le modèle se choisit en haut à gauche, les fichiers et les outils sont dans le menu « + », les détails d'une réponse dans « ⋯ », et Paramètres et Administration partagent une même page. Aucune fonction n'est supprimée et les adresses restent les mêmes.
- Nouvelles couleurs, textes un peu plus grands, et zones tactiles d'au moins 44 px sur téléphone.
- Une confirmation, qui dit la conséquence, est demandée avant de changer les droits d'un compte, de le désactiver, de réinitialiser son mot de passe, de supprimer une clé API, de fermer une session ou d'effacer les réglages d'un modèle.
- Supprimer un workspace annonce tout ce qui part avec lui (conversations, documents, personas réservées), propose de l'exporter d'abord et demande d'écrire son nom.

### Corrigé

- Modifier une question ne retire plus ses fichiers joints.
- Un message en cours d'écriture est retrouvé après un changement de page ou un rechargement (le texte seulement, pas les fichiers).
- Fermer un artefact ou quitter les réglages d'un workspace avec des modifications non enregistrées demande d'abord quoi en faire.
- Tourner le téléphone ou changer la taille de la fenêtre ne perd plus la saisie en cours.
- Sur un écran tactile, le nom d'un bouton ne reste plus affiché par-dessus la page après un appui.
- Joindre plus de 8 fichiers dit combien n'ont pas été ajoutés, et un fichier refusé bloque l'envoi tant qu'il n'est pas retiré.
- La page d'inscription dit quand les inscriptions sont fermées, au lieu de montrer un formulaire inutile.
- Un journal d'administration illisible affiche l'erreur, avec « Réessayer ».
- Un document sans modèle d'embeddings est marqué « Non indexé » au lieu de « Traité », et l'import ne promet plus une indexation qui n'aura pas lieu.
- Un artefact ouvert ne serre plus la conversation : elle garde au moins 400 px. La barre latérale se replie le temps de l'artefact s'il le faut, et il s'ouvre par-dessus la conversation quand la fenêtre est trop étroite.
- Cliquer à côté du formulaire d'une persona ou d'une commande « / » ne perd plus ce qui était écrit : Llamatch demande d'abord quoi en faire.
- Sur téléphone, la page Utilisateurs montre une carte par compte avec un menu « … » : plus aucune action n'est hors de l'écran. Un mot de passe temporaire est toujours amené à l'écran.
- Sans aucun modèle, une carte remplace la zone de saisie et dit quoi faire : ajouter un fournisseur ou vérifier ceux qui existent (administrateur), ou demander à l'administrateur.
- Quand le serveur ne répond plus, un bandeau « Serveur injoignable, nouvelle tentative… » s'affiche. Il disparaît au retour du serveur, et ce qui n'avait pas pu être lu est relu. Une page ouverte pendant la panne ne déconnecte plus.
- Sans internet, un Llamatch installé sur la machine ou le réseau local reste lisible : les lectures ne sont plus mises en attente par le navigateur.
- Les boutons de la zone de saisie se raccourcissent selon la place qu'elle a, et non selon la taille de la fenêtre.

## 1.0.0 — 1er janvier 2027

Première version complète.

### Nouveau

- **Artefacts** dans un panneau à côté de la conversation (pages web, composants React, diagrammes, graphiques, SVG, tableaux, documents), avec versions, modification et téléchargement ; **visuels** et **cartes interactives** dans les réponses.
- **Workspaces** : conversations, instructions, modèle et autorisations par espace.
- **Personas** : un nom, une image, un modèle et une façon de répondre.
- **Documents** par workspace (fichiers, dossiers, pages web), cherchés par le sens et par les mots, et cités dans les réponses ; choix du modèle d'embeddings.
- **Commandes « / »** : des consignes enregistrées.
- **Outils autorisés** par workspace et par persona.
- **Dictée vocale**, en local ou par un serveur.
- **Recherche** dans tous les messages et **conversations épinglées**.
- **Export** en page web, **export et import** de workspaces entiers.
- **Sauvegarde et restauration** en une commande.
- Interface en français, anglais, espagnol et allemand.
- Documentation : guide, sauvegarde, sécurité.

### Sécurité

- Test « aucune télémétrie » : toute connexion vers une adresse non configurée fait échouer la recette.
- Tests d'isolation entre comptes sur chaque type de donnée, et tests de consignes piégées (document, page web, résultat MCP).
- Bibliothèques mises à jour : `pypdf`, `filelock`, `cross-spawn`, `minimatch`, `brace-expansion`, KaTeX.
- Le conteneur de production n'a plus aucun privilège système.

### À savoir

- Les serveurs MCP locaux (« stdio ») ne sont pas pris en charge : utilise un serveur HTTP ou SSE.
- Anthropic et Google fonctionnent sans outils.

## 0.9.0 — 23 novembre 2026

- Chat en direct avec tout serveur compatible OpenAI, Anthropic et Google Gemini ; conversations en arbre ; fichiers joints (images, PDF, Word, PowerPoint, audio, vidéo) ; outils et serveurs MCP avec approbation ; plusieurs comptes ; image de production en HTTPS.
