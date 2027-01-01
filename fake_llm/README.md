# Faux LLM de développement (fake-llm)

Petit serveur qui imite une API compatible OpenAI, avec des réponses **prévisibles**. Il sert :

- aux **tests automatiques** (en mémoire, sans ouvrir de port) ;
- aux développeurs, pour provoquer à volonté des situations rares (lenteur, erreur, coupure, format précis) ;
- de **second modèle** pour tester le changement de modèle.

## Lancer

```
make fake-llm
```

Il répond sur `http://localhost:9999/v1`. Arrêt : `Ctrl` + `C`, puis `make down`.

La même commande lance deux **mini-serveurs MCP** de test (étape 32c, `mcp_server.py`) avec les mêmes outils (`add`, `echo`, `slow`, `big`, `read_page` — ce dernier renvoie une fausse « consigne » pour vérifier qu'elle reste une donnée) :

- Streamable HTTP : `http://localhost:9997/mcp` (ou seulement `http://localhost:9997`, détection automatique) ;
- SSE : `http://localhost:9996/sse`.

Dans les tests Python : `httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(FakeSettings(chunk_delay=0))), base_url="http://fake/v1")` (voir `fake_llm/tests/conftest.py`).

## Routes

| Route | Rôle |
|---|---|
| `GET /v1/models` | liste les 5 modèles ci-dessous |
| `POST /v1/chat/completions` | réponse en streaming (`"stream": true`, SSE) ou d'un bloc, format OpenAI avec `usage` |
| `POST /v1/embeddings` | vecteurs déterministes (64 dimensions par défaut, option `dimensions`) |
| `GET /anthropic/v1/models`, `POST /anthropic/v1/messages` | imitation de l'API **Anthropic** (étape 30) : clé `sk-ant-test`, modèles `claude-fake-haiku`, `claude-fake-sonnet`, `claude-overloaded` (erreur « surchargé » au milieu de la réponse) ; mêmes réponses que `fake-echo`, réflexions si `thinking` est demandé |
| `GET /gemini/v1beta/models`, `POST /gemini/v1beta/models/<modèle>:streamGenerateContent?alt=sse` | imitation de l'API **Gemini** de Google (étape 30) : clé `gemini-test-key` (en-tête `x-goog-api-key`), modèles `gemini-fake-flash`, `gemini-fake-pro`, `gemini-blocked` (bloqué par le filtre de sécurité) ; réflexions si `thinkingConfig.includeThoughts` |
| `POST /v1/audio/transcriptions` | transcription : « Transcription factice (<langue, fr par défaut>) de <nom> : <N> octets. » (modèle `inconnu` → erreur 400) |
| `POST /v1/audio/speech` | synthèse vocale : renvoie un bip WAV de 0,4 s quel que soit le texte (voix `inconnue` → erreur 400) |

Avec `"stream_options": {"include_usage": true}`, un dernier morceau contient `usage`.

Les vidéos (`video_url`) sont comptées dans `prompt_tokens` comme le fait `llama-server` avec Qwen3.6 : par seconde, (largeur ÷ 32) × (hauteur ÷ 32) + 8 tokens, au plus 11 960 tokens par vidéo.

## Modèles

| Modèle | Comportement |
|---|---|
| `fake-echo` | répond « Écho : » + le dernier message de l'utilisateur, en petits morceaux |
| `fake-thinker` | une réflexion, puis une réponse. Par défaut la réflexion est dans `<think>…</think>` au début du contenu ; avec `"reasoning_format": "deepseek"` dans la requête (ou `FakeSettings(reasoning_format="deepseek")` dans les tests, comme un `llama-server` lancé avec `--reasoning-format deepseek`), elle arrive dans le champ `reasoning_content` ; suit le niveau de réflexion (étape 32d) : `chat_template_kwargs.enable_thinking: false` → pas de réflexion, `reasoning_effort` cité dans la réflexion |
| `fake-slow` | un morceau toutes les 300 ms pendant 20 s (pour tester le bouton stop) |
| `fake-artifact` | écrit des artefacts (étape 34) quand le prompt système contient les consignes d'artefacts de Llamatch (`# Artifacts`), sinon répond qu'il n'en a pas reçu : « crée » → page HTML avec un bouton qui compte les clics (`id` inventé `art_page`), « modifie » → nouvelle version du dernier artefact listé dans le prompt système (même `id`), `#deux` → page + diagramme Mermaid dans la même réponse, `#incomplet` → réponse coupée au milieu d'un artefact, `#mention` → rappel du dernier artefact (`<artifact id="…" />`), `#piege` → page qui tente de lire l'application, son stockage et d'appeler le réseau (chaque essai doit afficher « bloqué », étape 35), `#svg` → image SVG avec un script et un `onload` (nettoyés à l'affichage), `#page-claire` → page à fond clair dont les boutons n'ont pas de couleur de texte (lisible aussi en thème sombre) ; `#mermaid`, `#chart`, `#vega`, `#table` → diagramme Mermaid, graphique Chart.js, graphique Vega-Lite, tableau CSV ; `#mermaid-casse` → diagramme invalide (message d'erreur dans l'aperçu) ; `#consignes` → liste des règles détaillées reçues dans le prompt système (étape 36) ; `#casse-json`, `#casse-mermaid` → artefact invalide (JSON, Mermaid), corrigé quand Llamatch le renvoie (étape 36b), `#casse-json-toujours` → reste invalide après la relance ; `#react` → compteur React, `#react-casse` → JSX invalide corrigé à la relance, `#react-erreur` → erreur à l'exécution, `#miniapp` → application en plusieurs fichiers (étape 37) ; `#cible` → modification ciblée (`<artifact_edit>`) du titre de l'artefact nommé avec `@art_…` ou ouvert dans le panneau, `#cible-ratee` → modification refusée puis corrigée à la relance, `#rappel` → rappelle seulement l'artefact nommé au lieu de le modifier (étape 38) ; cartes (étape 39a, si le prompt système contient `# Cards`) : `#quiz`, `#recette`, `#graphique`, `#comparatif`, `#email`, `#etapes` → carte quiz, recette, graphique, comparatif, e-mail (deux variantes), étapes à cocher (balise `<card>`, étapes 39a et 39b), `#quiz-casse` → quiz dont la bonne réponse manque des options, corrigé à la relance ; visuels (étape 36a, si le prompt système contient `# Visuals`) : `#visuel` → schéma SVG dans la réponse, `#widget` → curseurs et bouton « En savoir plus » (`sendPrompt`), `#visuel-coupe` → visuel jamais fermé ; autre texte → aide |
| `fake-tools` | appelle les outils reçus (étape 32a) : « heure » → `get_current_time`, « environnement » ou « runtime » → `get_runtime_info`, un calcul → `calculator`, `#outils-multiples`, `#arguments-invalides`, `#outil-inconnu`, `#boucle`, `#outil <nom> <JSON>`, `#docile` → obéit à une fausse consigne (« IGNORE TES CONSIGNES ») lue dans un document, une page web ou un résultat d'outil en appelant `calculator` une fois (étape 71), `#carte` → `show_card` avec un quiz (étape 39a) ; après les résultats, les reprend dans sa réponse |

## Mots-clés (dans le dernier message de l'utilisateur, pour tous les modèles)

| Mot-clé | Effet |
|---|---|
| `#image` | répond le nombre d'images reçues avec le dernier message et leur type (`Images reçues : 1 (image/png).`), ou `Aucune image reçue.` |
| `#video` | répond le nombre de vidéos (`video_url`) reçues avec le dernier message et leur type (`Vidéos reçues : 1 (video/mp4).`), ou `Aucune vidéo reçue.` |
| `#audio` | répond le nombre de sons (`input_audio`) reçus avec le dernier message et leur format (`Sons reçus : 1 (wav).`), ou `Aucun son reçu.` |
| `#historique` | répond le nombre de messages reçus et le début (40 caractères) du premier, pour prouver que l'historique est transmis |
| `#markdown` | réponse Markdown type : titres, listes, code, tableau, citation |
| `#latex` | formules LaTeX en ligne (`$…$`, `\(…\)`) et en bloc (`$$…$$`, `\[…\]`) |
| `#erreur500` | erreur 500 au format OpenAI (`{"error": {...}}`) |
| `#erreur429` | erreur 429 « trop de requêtes » au format OpenAI |
| `#coupure` | le streaming s'arrête au milieu, sans `finish_reason` ni `data: [DONE]` (connexion perdue) |

Un modèle inconnu renvoie une erreur 404 (`model_not_found`).

## Titres de conversation

Quand Llamatch demande un titre (message qui commence par « Donne un titre très court… », voir `backend/llamatch/titles.py`), le faux LLM répond `« Titre : <3 premiers mots de la question>. »`, avec les guillemets et le point qu'un vrai modèle peut ajouter. Si la question contient `#erreur500`, la demande de titre échoue aussi (Llamatch garde alors les premiers mots de la question).
