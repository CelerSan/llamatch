<h2>Llamatch 🦙</h2>

<p>Llamatch is a <strong>self-hosted, local-first</strong> chat interface for language models: everything runs on your machine, your data stays at home, with no telemetry. It works offline once installed and connects to local models (llama.cpp, Ollama, LM Studio, vLLM…) or to cloud APIs (OpenAI-compatible, Anthropic, Google Gemini).</p>

[English](README.md) |
[Français](README.fr.md) |
[Español](README.es.md) |
[Deutsch](README.de.md)

<!-- Demo: put a screenshot or a GIF here, e.g. ![Llamatch](docs-public/demo.gif) -->

![GitHub stars](https://img.shields.io/github/stars/CelerSan/llamatch?style=social)
![GitHub forks](https://img.shields.io/github/forks/CelerSan/llamatch?style=social)
![GitHub watchers](https://img.shields.io/github/watchers/CelerSan/llamatch?style=social)
![GitHub repo size](https://img.shields.io/github/repo-size/CelerSan/llamatch)
![GitHub language count](https://img.shields.io/github/languages/count/CelerSan/llamatch)
![GitHub top language](https://img.shields.io/github/languages/top/CelerSan/llamatch)
![GitHub last commit](https://img.shields.io/github/last-commit/CelerSan/llamatch?color=red)
![License](https://img.shields.io/github/license/CelerSan/llamatch)

### Features

- **Any model**: OpenAI-compatible servers (llama.cpp, Ollama, LM Studio, vLLM, OpenRouter, Groq, Mistral…), Anthropic and Google Gemini; switch model in the middle of a conversation.
- **Conversations as trees**: regenerate, edit a question, browse the variants, see the whole tree, duplicate a branch.
- **Rich answers**: Markdown, code highlighting, LaTeX formulas, tables, foldable reasoning, live streaming with a stop button.
- **Files**: images, text and code, PDF, Word, PowerPoint, audio (transcribed locally with Whisper) and video.
- **Artifacts**: web pages, React components, mini-apps, Mermaid diagrams, charts (Chart.js, Vega-Lite), SVG images, tables and documents in a panel beside the conversation, with their versions; run in an isolated frame, with no access to the network or to the app; editable by you or by the model (targeted edits), fixed automatically when invalid; downloadable (source, standalone page, ZIP, PNG, SVG, CSV).
- **Visuals**: diagrams and small interactive tools drawn right in the answer.
- **Interactive cards**: quiz with a score, recipe with adjustable servings and timers, chart, comparison, e-mail (variants, copy, open in your mail app) and steps to tick; the model picks them by itself when they fit.
- **Workspaces**: separate spaces with their own conversations, shared instructions, default model, switches and tool approvals.
- **Personas**: reusable characters (name, picture, model, prompt, settings) chosen beside the models, or by default in a workspace. Instructions are sent in this order: model, workspace, persona. Workspaces and personas can allow only some tools, and choose which ones ask for a confirmation.
- **“/” commands**: saved instructions, called by typing `/name` at the start of a message; they only apply to that message and give no additional rights.
- **Dictation**: click the microphone, speak, and the text appears in the message field (local Whisper, or an OpenAI-compatible server); 10 minutes at most, and the recording is never kept. Browsers only give the microphone to pages opened over HTTPS or on `localhost`.
- **Documents**: each workspace has its own (PDF, Word, PowerPoint, text, CSV, whole folders, web pages), read in the background, then indexed on your machine (or by an embedding server) to be searched by meaning and by words. In a conversation, the answer relies on the passages found and cites them with clickable numbers; the “Documents” switch turns this off. An administrator can also download other models (Administration > Embeddings: a click fetches one from Hugging Face, never by itself) or add an embeddings server.
- **Tools**: built-in tools and MCP servers (Streamable HTTP and SSE), each with an approval mode (ask, automatic, forbidden).
- **Reading aloud** through an OpenAI-compatible speech server (Piper, Kokoro…).
- **Multi-user**: accounts, administrators, approval of new accounts, per-model access, encrypted API keys.
- **Four languages**: English, French, Spanish and German (and easy to add more, see [Languages](#languages-and-translation)).
- **Search** (`Ctrl` + `K`) in the titles and messages of every workspace, accents ignored: the excerpt is highlighted and the conversation opens on the message; **pinned** conversations stay at the top of the list.
- **Export** of conversations as a stand-alone web page (ready to print or save as PDF), JSON (every branch) or Markdown; **export and import** of whole workspaces (ZIP, without any API key); light and dark themes; keyboard shortcuts; mobile layout.

### Roadmap

- [x] Minimal base: chat, models, files, accounts
- [x] Tools and MCP
- [x] Artifacts, visuals and interactive cards
- [x] Workspaces
- [x] Documents (RAG)
- [x] Personas, “/” commands, dictation, search, export and import

See the [changelog](CHANGELOG.md) (in French).

### Installation

You only need **git**, **make** and **Docker** (with Compose). Python, Node and every library live in the Docker images.

```bash
git clone https://github.com/CelerSan/llamatch.git && cd llamatch
make doctor     # checks that your machine is ready
make prod-up    # builds the image (a few minutes the first time) and starts Llamatch
```

Then open [https://localhost:3000](https://localhost:3000).

- The first time, the browser warns about the **self-signed certificate** Llamatch creates (“Advanced” → “Continue”). See [HTTPS](#https) to avoid it.
- Creating the administrator account asks for a **setup code** written in the log: run `make prod-logs` and look for the line “Aucun compte : pour créer l'administrateur, saisis le code d'installation …”. Only someone with access to the machine can create this account.
- Then add your providers in **Administration > Models > Providers**, e.g. `http://localhost:8080/v1` for a `llama-server` running on this machine.

| Command          | Purpose                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `make prod-up`   | Builds the image if needed and starts Llamatch in the background (restarts with Docker)      |
| `make prod-down` | Stops it (data stays in `data-prod/`)                                                        |
| `make prod-backup` | Saves the data in `backups/prod/`, even while Llamatch is running                               |
| `make prod-restore` | Puts a backup back (choice, confirmation; the current data is saved first)                 |
| `make prod-logs` | Shows its log (Ctrl + C to quit)                                                             |
| `make smoke`     | Checks the image: builds it, starts it over HTTPS on temporary data, queries it, stops it    |

Settings go in a `.env` file (copy `.env.example`). The main ones:

| Setting                            | Purpose                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `LLAMATCH_PROD_PORT=3000`          | Port of Llamatch                                                                                           |
| `LLAMATCH_PROD_HOST=127.0.0.1`     | `127.0.0.1`: this machine only (default); `0.0.0.0`: also the local network (open the port in the firewall) |
| `WHISPER_MODEL=small`              | Whisper model put in the image for local transcription: `tiny`, `base`, `small`, `medium`, `large-v3`… or `none` |
| `EMBEDDING_MODEL=multilingual-e5-small` | Embedding model put in the image to search the documents: `multilingual-e5-small`, `multilingual-e5-base`, `multilingual-e5-large` or `none` |
| `LLAMATCH_PROD_TLS_HOSTS=`         | Other names or addresses the self-signed certificate must cover, e.g. `llamatch.home,192.168.1.50`          |
| `LLAMATCH_PROD_BLOCK_PRIVATE_URLS=false` | `true`: provider, MCP, speech and transcription addresses may not aim at this machine or the local network (advised for an instance open to the Internet) |
| `LLAMATCH_PROD_SETUP_CODE=`        | Imposes the setup code instead of a random one (automated installs)                                         |
| `LLAMATCH_MAX_UPLOAD_MB=10`        | Largest file accepted                                                                                       |
| `LLAMATCH_MAX_IMPORT_MB=500`       | Largest exported conversation or workspace that can be imported                                             |

**Update**: `git pull` then `make prod-up` (the image is rebuilt, the database is upgraded by itself, with a backup in `data-prod/backups/`).

**Backup**: `make prod-backup` puts everything (database, attached files, certificate, and `secret.key`, without which the saved API keys cannot be read) in one file of `backups/prod/`. Keep it private, and copy it to another disk. `make prod-restore` puts one back, then `make prod-up` starts Llamatch again. Your `.env` file is not included. In development: `make backup` and `make restore` (`backups/dev/`).

**Network**: the container uses the machine's network (`network_mode: host`), so your local servers stay at `localhost`. A “bridge” variant (isolated network, published port) is described in `compose.yml`.

### HTTPS

Llamatch serves its pages over HTTPS by default, and its session cookie only travels over HTTPS. Three ways:

1. **Self-signed certificate (default)**, created at first start in `data-prod/tls/` for `localhost`, the machine's name and the names of `LLAMATCH_PROD_TLS_HOSTS`. To stop the warning, import `data-prod/tls/cert.pem` as a trusted certificate.
2. **Your own certificate** (Let's Encrypt, your network's authority…): put the files in `data-prod/certs/` and set `LLAMATCH_PROD_TLS_CERT_FILE=/data/certs/fullchain.pem` and `LLAMATCH_PROD_TLS_KEY_FILE=/data/certs/privkey.pem` (paths inside the container).
3. **Behind a reverse proxy** doing HTTPS: set `LLAMATCH_PROD_HTTPS=false`; Llamatch then speaks plain HTTP on this machine only, and trusts `X-Forwarded-*` only from `LLAMATCH_PROD_TRUSTED_PROXIES` (this machine by default).

<details>
<summary>Reverse proxy examples (Caddy, Nginx, Traefik)</summary>

**Caddy** (`Caddyfile`):

```
llamatch.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

**Nginx**, in the HTTPS `server` block:

```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;   # answers of the model, live
}
```

**Traefik** (dynamic configuration, file provider):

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

### Languages and translation

Each user chooses a language in **Settings > My account > Language**. **Automatic** (the default) follows the browser; a language Llamatch does not know gives English. The server's messages follow the same language.

The texts live in `locales/`, one folder per language, in [i18next](https://www.i18next.com/) JSON (readable in any editor and supported by translation platforms such as Weblate, Crowdin or Tolgee). French is the reference language.

- **Fix a translation**: change the text in the right file, without touching the keys, the `{{variables}}` or the tags such as `<code>…</code>`.
- **Add a language**: copy `locales/en` under the language's code (`it`, `pt`, `nl`…), put its name in `meta.json` (`"Italiano"`) and translate. It is found by itself: no code to change, just rebuild (`make prod-up`).
- **Plurals**: keys ending in `_one` / `_other` (and `_few`, `_many`… depending on the language); `{{count}}` is the number.
- **Welcome lines** (`splash.json`): lists of any length; special dates (`"month-day"`) belong to each language.
- **Check**: `make test` verifies that every language has every key, variable and tag of the reference language.

Corrections by native speakers are very welcome.

### Development

`make help` lists every command. The main ones:

| Command                  | Purpose                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `make dev`               | Starts Llamatch in development: [https://localhost:5173](https://localhost:5173)          |
| `make fake-llm`          | A fake LLM (`http://localhost:9999/v1`) and two small MCP test servers, see `fake_llm/README.md` |
| `make test` / `make lint`| Every automatic test / code quality                                                      |
| `make e2e`               | End-to-end tests in a real browser (Playwright) on the production image                   |
| `make reset-password`    | Changes an account's password (if you forget the administrator's)                       |
| `make down`              | Stops the development containers                                                         |

Development ports: 8100 (backend), 5173 (frontend), 9999 (fake LLM), 9997 and 9996 (test MCP servers); production: 3000. Development data lives in `data/` (`make reset-data` erases it after confirmation).

<details>
<summary>Opening the development server to your local network</summary>

The development page is served over HTTPS and reachable from other devices of your network at `https://<machine address>:5173` (`make doctor` shows the exact address and the firewall command). Only the page is open: the backend and your LLM servers stay reachable from this machine only. `make certs` creates a local certificate authority in `certs/` (never committed): accept the browser's warning once, or install `certs/llamatch-ca.crt` as a trusted authority on the device. Never share `certs/llamatch-ca.key`. To keep it on this machine only, set `LLAMATCH_DEV_HOST=127.0.0.1` in `.env`.

</details>

### Known limitations

- The Anthropic and Google APIs are only tested against imitations.
- Scanned PDFs (images of pages) give no text: there is no character recognition.
- Audio and video are transcribed while the file is sent: a long file makes you wait (10 MB per file by default).
- Native video is only sent as MP4; other formats go as extracted images.
- Tokens are estimated roughly (≈ 4 characters per token).
- A `llama-server` with a single slot answers users one after the other.

### Support

[Open an issue](https://github.com/CelerSan/llamatch/issues) or [start a discussion](https://github.com/CelerSan/llamatch/discussions).

### Security

Report vulnerabilities privately through [GitHub security advisories](https://github.com/CelerSan/llamatch/security), never in a public issue.

### About

Llamatch is a personal alternative, a chat UI for AI built to gather what I like in each of the tools that inspired it — Claude (web), llama-ui, Open WebUI and AnythingLLM — into one minimal interface.

#### License

Released under the [MIT License](./LICENSE).

Created by [CelerSan](https://github.com/CelerSan).
