<h2>Llamatch 🦙</h2>

<p>Llamatch est une interface de chat avec des modèles de langage, <strong>auto-hébergée et local-first</strong> : tout tourne sur ta machine, tes données restent chez toi, sans télémétrie. Elle fonctionne hors ligne une fois installée et se connecte à des modèles locaux (llama.cpp, Ollama, LM Studio, vLLM…) ou à des API en ligne (compatibles OpenAI, Anthropic, Google Gemini).</p>

[English](README.md) |
[Français](README.fr.md) |
[Español](README.es.md) |
[Deutsch](README.de.md)

<!-- Démo : mettre ici une capture ou un GIF, par ex. ![Llamatch](docs-public/demo.gif) -->

![GitHub stars](https://img.shields.io/github/stars/CelerSan/llamatch?style=social)
![GitHub forks](https://img.shields.io/github/forks/CelerSan/llamatch?style=social)
![GitHub watchers](https://img.shields.io/github/watchers/CelerSan/llamatch?style=social)
![GitHub repo size](https://img.shields.io/github/repo-size/CelerSan/llamatch)
![GitHub language count](https://img.shields.io/github/languages/count/CelerSan/llamatch)
![GitHub top language](https://img.shields.io/github/languages/top/CelerSan/llamatch)
![GitHub last commit](https://img.shields.io/github/last-commit/CelerSan/llamatch?color=red)
![License](https://img.shields.io/github/license/CelerSan/llamatch)

### Fonctionnalités

- **Tous les modèles** : serveurs compatibles OpenAI (llama.cpp, Ollama, LM Studio, vLLM, OpenRouter, Groq, Mistral…), Anthropic et Google Gemini ; changement de modèle en pleine conversation.
- **Conversations en arbre** : régénérer, modifier une question, passer d'une variante à l'autre, voir tout l'arbre, dupliquer une branche.
- **Réponses riches** : Markdown, coloration du code, formules LaTeX, tableaux, réflexions repliables, affichage en direct avec bouton stop.
- **Fichiers** : images, texte et code, PDF, Word, PowerPoint, audio (transcrit en local avec Whisper) et vidéo.
- **Artefacts** : pages web, composants React, mini-applications, diagrammes Mermaid, graphiques (Chart.js, Vega-Lite), images SVG, tableaux et documents dans un panneau à côté de la conversation, avec leurs versions ; exécutés dans un cadre isolé, sans accès au réseau ni à l'application ; modifiables par toi ou par le modèle (modifications ciblées), corrigés automatiquement quand ils sont invalides ; téléchargeables (source, page autonome, ZIP, PNG, SVG, CSV).
- **Visuels** : schémas et petits outils interactifs dessinés directement dans la réponse.
- **Cartes interactives** : quiz avec score, recette aux portions réglables avec minuteurs, graphique, comparatif, e-mail (variantes, copie, ouverture dans ta messagerie) et étapes à cocher ; le modèle les choisit seul quand elles conviennent.
- **Workspaces** : des espaces séparés, avec leurs conversations, instructions partagées, modèle par défaut, interrupteurs et autorisations d'outils.
- **Personas** : des personnages réutilisables (nom, image, modèle, prompt, réglages) à choisir à côté des modèles, ou par défaut dans un workspace. Les instructions sont transmises dans cet ordre : modèle, workspace, persona. Workspaces et personas peuvent n'autoriser que certains outils, et choisir ceux qui demandent une confirmation.
- **Commandes « / »** : des consignes enregistrées, lancées en tapant `/nom` au début d'un message ; elles ne valent que pour ce message et ne donnent aucun droit de plus.
- **Dictée vocale** : un clic sur le micro, tu parles, et le texte s'écrit dans la zone de message (Whisper en local, ou un serveur compatible OpenAI) ; 10 minutes au plus, l'enregistrement n'est jamais conservé. Le navigateur ne donne le micro qu'aux pages ouvertes en HTTPS ou sur `localhost`.
- **Documents** : chaque workspace a les siens (PDF, Word, PowerPoint, texte, CSV, dossiers entiers, pages web), lus en arrière-plan, puis indexés sur ta machine (ou par un serveur d'embeddings) pour une recherche par le sens et par les mots. Dans une conversation, la réponse s'appuie sur les passages trouvés et les cite avec des numéros cliquables ; l'interrupteur « Documents » permet de s'en passer. Un administrateur peut aussi télécharger d'autres modèles (Administration > Embeddings : un clic en récupère un sur Hugging Face, jamais tout seul) ou ajouter un serveur d'embeddings.
- **Outils** : outils intégrés et serveurs MCP (Streamable HTTP et SSE), chacun avec un mode d'approbation (demander, automatique, interdit).
- **Lecture à voix haute** par un serveur de synthèse vocale compatible OpenAI (Piper, Kokoro…).
- **Multi-utilisateur** : comptes, administrateurs, validation des nouveaux comptes, accès par modèle, clés API chiffrées.
- **Quatre langues** : français, anglais, espagnol et allemand (et facile d'en ajouter, voir [Langues](#langues-et-traduction)).
- **Recherche** (`Ctrl` + `K`) dans les titres et les messages de tous les workspaces, sans tenir compte des accents : l'extrait est surligné et la conversation s'ouvre sur le message ; les conversations **épinglées** restent en haut de la liste.
- **Export** des conversations en page web autonome (prête à imprimer ou à enregistrer en PDF), en JSON (toutes les branches) ou en Markdown ; **export et import** de workspaces entiers (ZIP, sans clé API) ; thème clair et sombre ; raccourcis clavier ; affichage mobile.

### Feuille de route

- [x] Base minimale : chat, modèles, fichiers, comptes
- [x] Outils et MCP
- [x] Artefacts, visuels et cartes interactives
- [x] Workspaces (espaces de travail)
- [x] Documents (RAG)
- [x] Personas, commandes « / », dictée, recherche, export et import

Voir le [journal des versions](CHANGELOG.md).

### Installation

Il te faut seulement **git**, **make** et **Docker** (avec Compose). Python, Node et toutes les bibliothèques sont dans les images Docker.

```bash
git clone https://github.com/CelerSan/llamatch.git && cd llamatch
make doctor     # vérifie que ta machine est prête
make prod-up    # construit l'image (quelques minutes la première fois) et lance Llamatch
```

Puis ouvre [https://localhost:3000](https://localhost:3000).

- La première fois, le navigateur prévient à cause du **certificat auto-signé** créé par Llamatch (« Paramètres avancés » → « Continuer »). Voir [HTTPS](#https) pour l'éviter.
- La création du compte administrateur demande un **code d'installation** écrit dans le journal : lance `make prod-logs` et cherche la ligne « Aucun compte : pour créer l'administrateur, saisis le code d'installation … ». Seule une personne qui a accès à la machine peut ainsi créer ce compte.
- Ajoute ensuite tes fournisseurs dans **Administration > Modèles > Fournisseurs**, par exemple `http://localhost:8080/v1` pour un `llama-server` lancé sur cette machine.

| Commande         | Rôle                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `make prod-up`   | Construit l'image si besoin et lance Llamatch en arrière-plan (il redémarre avec Docker)       |
| `make prod-down` | L'arrête (les données restent dans `data-prod/`)                                               |
| `make prod-backup` | Sauvegarde les données dans `backups/prod/`, même pendant que Llamatch tourne                 |
| `make prod-restore` | Remet une sauvegarde en place (choix, confirmation ; les données actuelles sont d'abord sauvegardées) |
| `make prod-logs` | Affiche son journal (Ctrl + C pour quitter)                                                    |
| `make smoke`     | Vérifie l'image : la construit, la lance en HTTPS sur des données temporaires, l'interroge, l'arrête |

Les réglages se mettent dans un fichier `.env` (copie `.env.example`). Les principaux :

| Réglage                            | Rôle                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `LLAMATCH_PROD_PORT=3000`          | Port de Llamatch                                                                                           |
| `LLAMATCH_PROD_HOST=127.0.0.1`     | `127.0.0.1` : cette machine seulement (par défaut) ; `0.0.0.0` : aussi le réseau local (ouvre le port dans le pare-feu) |
| `WHISPER_MODEL=small`              | Modèle Whisper mis dans l'image pour la transcription locale : `tiny`, `base`, `small`, `medium`, `large-v3`… ou `none` |
| `EMBEDDING_MODEL=multilingual-e5-small` | Modèle d'embeddings mis dans l'image pour chercher dans les documents : `multilingual-e5-small`, `multilingual-e5-base`, `multilingual-e5-large` ou `none` |
| `LLAMATCH_PROD_TLS_HOSTS=`         | Autres noms ou adresses que le certificat auto-signé doit couvrir, par ex. `llamatch.maison,192.168.1.50`   |
| `LLAMATCH_PROD_BLOCK_PRIVATE_URLS=false` | `true` : les adresses des fournisseurs, serveurs MCP, de synthèse vocale et de transcription ne peuvent pas viser cette machine ni le réseau local (conseillé pour une instance ouverte sur Internet) |
| `LLAMATCH_PROD_SETUP_CODE=`        | Impose le code d'installation au lieu d'un code tiré au hasard (installation automatisée)                   |
| `LLAMATCH_MAX_UPLOAD_MB=10`        | Plus gros fichier accepté                                                                                   |
| `LLAMATCH_MAX_IMPORT_MB=500`       | Plus gros export (conversation ou workspace) qu'on peut importer                                            |

**Mettre à jour** : `git pull` puis `make prod-up` (l'image est reconstruite, la base est mise à jour toute seule, avec une sauvegarde dans `data-prod/backups/`).

**Sauvegarder** : `make prod-backup` met tout (base, fichiers joints, certificat, et `secret.key`, sans laquelle les clés API enregistrées sont illisibles) dans un seul fichier de `backups/prod/`. Garde-le privé, et copie-le sur un autre disque. `make prod-restore` en remet une en place, puis `make prod-up` relance Llamatch. Ton fichier `.env` n'est pas inclus. En développement : `make backup` et `make restore` (`backups/dev/`).

**Réseau** : le conteneur utilise le réseau de la machine (`network_mode: host`), tes serveurs locaux restent donc à `localhost`. Une variante « bridge » (réseau isolé, port publié) est décrite dans `compose.yml`.

### HTTPS

Llamatch sert ses pages en HTTPS par défaut, et son cookie de session ne voyage qu'en HTTPS. Trois façons :

1. **Certificat auto-signé (par défaut)**, créé au premier démarrage dans `data-prod/tls/` pour `localhost`, le nom de la machine et les noms de `LLAMATCH_PROD_TLS_HOSTS`. Pour ne plus être prévenu, importe `data-prod/tls/cert.pem` comme certificat de confiance.
2. **Ton propre certificat** (Let's Encrypt, autorité de ton réseau…) : place les fichiers dans `data-prod/certs/` et règle `LLAMATCH_PROD_TLS_CERT_FILE=/data/certs/fullchain.pem` et `LLAMATCH_PROD_TLS_KEY_FILE=/data/certs/privkey.pem` (chemins dans le conteneur).
3. **Derrière un reverse proxy** qui fait le HTTPS : règle `LLAMATCH_PROD_HTTPS=false` ; Llamatch parle alors en HTTP sur cette machine seulement, et ne croit les en-têtes `X-Forwarded-*` que venant de `LLAMATCH_PROD_TRUSTED_PROXIES` (cette machine par défaut).

<details>
<summary>Exemples de reverse proxy (Caddy, Nginx, Traefik)</summary>

**Caddy** (`Caddyfile`) :

```
llamatch.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

**Nginx**, dans le bloc `server` en HTTPS :

```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;   # réponses du modèle en direct
}
```

**Traefik** (configuration dynamique, fichier) :

```yaml
http:
  routers:
    llamatch:
      rule: "Host(`llamatch.example.org`)"
      tls: {}
      service: llamatch
  services:
    llamatch:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:3000"
```

</details>

### Langues et traduction

Chacun choisit sa langue dans **Paramètres > Mon compte > Langue**. **Automatique** (par défaut) suit le navigateur ; une langue que Llamatch ne connaît pas donne l'anglais. Les messages du serveur suivent la même langue.

Les textes sont dans `locales/`, un dossier par langue, au format JSON [i18next](https://www.i18next.com/) (lisible dans n'importe quel éditeur et reconnu par les plateformes de traduction comme Weblate, Crowdin ou Tolgee). Le français est la langue de référence.

- **Corriger une traduction** : modifie le texte dans le bon fichier, sans toucher aux clés, aux `{{variables}}` ni aux balises comme `<code>…</code>`.
- **Ajouter une langue** : copie `locales/en` sous le code de la langue (`it`, `pt`, `nl`…), mets son nom dans `meta.json` (`"Italiano"`) et traduis. Elle est détectée toute seule : aucun code à modifier, il suffit de reconstruire (`make prod-up`).
- **Pluriels** : clés terminées par `_one` / `_other` (et `_few`, `_many`… selon les langues) ; `{{count}}` est le nombre.
- **Phrases d'accueil** (`splash.json`) : des listes de longueur libre ; les dates spéciales (`"mois-jour"`) sont propres à chaque langue.
- **Vérifier** : `make test` contrôle que chaque langue a toutes les clés, variables et balises de la langue de référence.

Les corrections par des personnes dont c'est la langue maternelle sont les bienvenues.

### Développement

`make help` liste toutes les commandes. Les principales :

| Commande                 | Rôle                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `make dev`               | Lance Llamatch en développement : [https://localhost:5173](https://localhost:5173)        |
| `make fake-llm`          | Un faux LLM (`http://localhost:9999/v1`) et deux petits serveurs MCP de test, voir `fake_llm/README.md` |
| `make test` / `make lint`| Tous les tests automatiques / qualité du code                                            |
| `make e2e`               | Tests de bout en bout dans un vrai navigateur (Playwright) sur l'image de production      |
| `make reset-password`    | Change le mot de passe d'un compte (si tu oublies celui de l'administrateur)             |
| `make down`              | Arrête les conteneurs de développement                                                   |

Ports de développement : 8100 (backend), 5173 (frontend), 9999 (faux LLM), 9997 et 9996 (serveurs MCP de test) ; production : 3000. Les données de développement sont dans `data/` (`make reset-data` les efface, après confirmation).

<details>
<summary>Ouvrir le serveur de développement au réseau local</summary>

La page de développement est servie en HTTPS et accessible depuis les autres appareils de ton réseau à `https://<adresse de la machine>:5173` (`make doctor` affiche l'adresse exacte et la commande du pare-feu). Seule la page est ouverte : le backend et tes serveurs LLM restent accessibles depuis cette machine seulement. `make certs` crée une autorité de certification locale dans `certs/` (jamais enregistrée dans git) : accepte l'avertissement du navigateur une fois, ou installe `certs/llamatch-ca.crt` comme autorité de confiance sur l'appareil. Ne partage jamais `certs/llamatch-ca.key`. Pour rester sur cette machine seulement, mets `LLAMATCH_DEV_HOST=127.0.0.1` dans `.env`.

</details>

### Limites connues

- Les API d'Anthropic et de Google ne sont testées que contre des imitations.
- Les PDF scannés (images de pages) ne donnent pas de texte : pas de reconnaissance de caractères.
- L'audio et la vidéo sont transcrits pendant l'envoi du fichier : un long fichier fait attendre (10 Mo par fichier par défaut).
- La vidéo native n'est envoyée qu'en MP4 ; les autres formats passent par des images extraites.
- Les tokens sont estimés grossièrement (≈ 4 caractères par token).
- Un `llama-server` à un seul emplacement répond aux utilisateurs l'un après l'autre.

### Aide

[Ouvre un ticket](https://github.com/CelerSan/llamatch/issues) ou [lance une discussion](https://github.com/CelerSan/llamatch/discussions).

### Sécurité

Signale les failles en privé par les [avis de sécurité GitHub](https://github.com/CelerSan/llamatch/security), jamais dans un ticket public.

### À propos

Llamatch est une alternative personnelle : un ChatUI pour l'IA, fait pour réunir ce qui me plaît dans chacun des outils qui l'ont inspiré — Claude (web), llama-ui, Open WebUI et AnythingLLM — en une seule interface minimale.

#### Licence

Publié sous [licence MIT](./LICENSE).

Créé par [CelerSan](https://github.com/CelerSan).
