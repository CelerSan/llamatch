<h2>Llamatch 🦙</h2>

<p>Llamatch ist eine <strong>selbst gehostete, local-first</strong> Chat-Oberfläche für Sprachmodelle: Alles läuft auf deinem Rechner, deine Daten bleiben zu Hause, ohne Telemetrie. Einmal installiert funktioniert sie offline und verbindet sich mit lokalen Modellen (llama.cpp, Ollama, LM Studio, vLLM…) oder mit Cloud-APIs (OpenAI-kompatibel, Anthropic, Google Gemini).</p>

[English](README.md) |
[Français](README.fr.md) |
[Español](README.es.md) |
[Deutsch](README.de.md)

<!-- Demo: hier einen Screenshot oder ein GIF einfügen, z. B. ![Llamatch](docs-public/demo.gif) -->

![GitHub stars](https://img.shields.io/github/stars/CelerSan/llamatch?style=social)
![GitHub forks](https://img.shields.io/github/forks/CelerSan/llamatch?style=social)
![GitHub watchers](https://img.shields.io/github/watchers/CelerSan/llamatch?style=social)
![GitHub repo size](https://img.shields.io/github/repo-size/CelerSan/llamatch)
![GitHub language count](https://img.shields.io/github/languages/count/CelerSan/llamatch)
![GitHub top language](https://img.shields.io/github/languages/top/CelerSan/llamatch)
![GitHub last commit](https://img.shields.io/github/last-commit/CelerSan/llamatch?color=red)
![License](https://img.shields.io/github/license/CelerSan/llamatch)

### Funktionen

- **Jedes Modell**: OpenAI-kompatible Server (llama.cpp, Ollama, LM Studio, vLLM, OpenRouter, Groq, Mistral…), Anthropic und Google Gemini; Modellwechsel mitten in einer Unterhaltung.
- **Unterhaltungen als Baum**: neu erzeugen, eine Frage bearbeiten, zwischen Varianten wechseln, den ganzen Baum sehen, einen Zweig duplizieren.
- **Reichhaltige Antworten**: Markdown, Syntaxhervorhebung, LaTeX-Formeln, Tabellen, einklappbare Überlegungen, Live-Ausgabe mit Stopp-Taste.
- **Dateien**: Bilder, Text und Code, PDF, Word, PowerPoint, Audio (lokal mit Whisper transkribiert) und Video.
- **Artefakte**: Webseiten, React-Komponenten, Mini-Apps, Mermaid-Diagramme, Diagramme (Chart.js, Vega-Lite), SVG-Bilder, Tabellen und Dokumente in einem Bereich neben der Unterhaltung, mit ihren Versionen; laufen in einem isolierten Rahmen, ohne Zugriff auf das Netzwerk oder die App; von dir oder vom Modell änderbar (gezielte Änderungen), bei Fehlern automatisch korrigiert; herunterladbar (Quelle, eigenständige Seite, ZIP, PNG, SVG, CSV).
- **Visuals**: Schemata und kleine interaktive Werkzeuge direkt in der Antwort.
- **Interaktive Karten**: Quiz mit Punktestand, Rezept mit einstellbaren Portionen und Timern, Diagramm, Vergleich, E-Mail (Varianten, kopieren, im Mailprogramm öffnen) und abhakbare Schritte; das Modell wählt sie selbst, wenn sie passen.
- **Arbeitsbereiche**: getrennte Bereiche mit eigenen Unterhaltungen, gemeinsamen Anweisungen, Standardmodell, Schaltern und Werkzeugfreigaben.
- **Personas**: wiederverwendbare Figuren (Name, Bild, Modell, Prompt, Einstellungen), neben den Modellen wählbar oder als Standard eines Arbeitsbereichs. Die Anweisungen werden in dieser Reihenfolge gesendet: Modell, Arbeitsbereich, Persona. Workspaces und Personas können nur bestimmte Werkzeuge erlauben und festlegen, welche eine Bestätigung verlangen.
- **„/“-Befehle**: gespeicherte Anweisungen, die mit `/name` am Anfang einer Nachricht aufgerufen werden; sie gelten nur für diese Nachricht und geben keine weiteren Rechte.
- **Diktat**: Mikrofon anklicken, sprechen, und der Text erscheint im Nachrichtenfeld (Whisper lokal oder ein OpenAI-kompatibler Server); höchstens 10 Minuten, die Aufnahme wird nie gespeichert. Browser geben das Mikrofon nur Seiten frei, die über HTTPS oder auf `localhost` geöffnet sind.
- **Dokumente**: jeder Arbeitsbereich hat eigene (PDF, Word, PowerPoint, Text, CSV, ganze Ordner, Webseiten), im Hintergrund gelesen und dann auf deinem Rechner (oder von einem Embedding-Server) indexiert, um sie nach Bedeutung und Wörtern zu durchsuchen. In einer Unterhaltung stützt sich die Antwort auf die gefundenen Abschnitte und nennt sie mit anklickbaren Nummern; der Schalter „Dokumente“ stellt das ab. Ein Administrator kann auch weitere Modelle herunterladen (Verwaltung > Embeddings: ein Klick holt eines von Hugging Face, nie von selbst) oder einen Embeddings-Server hinzufügen.
- **Werkzeuge**: eingebaute Werkzeuge und MCP-Server (Streamable HTTP und SSE), jeweils mit einem Freigabemodus (fragen, automatisch, verboten).
- **Vorlesen** über einen OpenAI-kompatiblen Sprachsynthese-Server (Piper, Kokoro…).
- **Mehrbenutzerfähig**: Konten, Administratoren, Freigabe neuer Konten, Zugriff pro Modell, verschlüsselte API-Schlüssel.
- **Vier Sprachen**: Deutsch, Englisch, Französisch und Spanisch (weitere lassen sich leicht hinzufügen, siehe [Sprachen](#sprachen-und-übersetzung)).
- **Suche** (`Strg` + `K`) in den Titeln und Nachrichten aller Arbeitsbereiche, ohne Rücksicht auf Akzente: Der Auszug wird hervorgehoben und die Unterhaltung öffnet sich bei der Nachricht; **angeheftete** Unterhaltungen bleiben oben in der Liste.
- **Export** von Unterhaltungen als eigenständige Webseite (zum Drucken oder Speichern als PDF), JSON (alle Zweige) oder Markdown; **Export und Import** ganzer Arbeitsbereiche (ZIP, ohne API-Schlüssel); helles und dunkles Design; Tastenkürzel; Mobilansicht.

### Fahrplan

- [x] Minimale Basis: Chat, Modelle, Dateien, Konten
- [x] Werkzeuge und MCP
- [x] Artefakte, Visuals und interaktive Karten
- [x] Arbeitsbereiche
- [x] Dokumente (RAG)
- [x] Personas, „/“-Befehle, Diktat, Suche, Export und Import

Siehe das [Änderungsprotokoll](CHANGELOG.md) (auf Französisch).

### Installation

Du brauchst nur **git**, **make** und **Docker** (mit Compose). Python, Node und alle Bibliotheken stecken in den Docker-Images.

```bash
git clone https://github.com/CelerSan/llamatch.git && cd llamatch
make doctor     # prüft, ob dein Rechner bereit ist
make prod-up    # baut das Image (beim ersten Mal einige Minuten) und startet Llamatch
```

Öffne dann [https://localhost:3000](https://localhost:3000).

- Beim ersten Mal warnt der Browser wegen des **selbstsignierten Zertifikats**, das Llamatch erstellt („Erweitert“ → „Weiter“). Siehe [HTTPS](#https), um das zu vermeiden.
- Das Erstellen des Administratorkontos verlangt einen **Installationscode** aus dem Protokoll: Führe `make prod-logs` aus und suche die Zeile „Aucun compte : pour créer l'administrateur, saisis le code d'installation …“. So kann nur jemand mit Zugang zum Rechner dieses Konto erstellen.
- Füge dann deine Anbieter unter **Verwaltung > Modelle > Anbieter** hinzu, z. B. `http://localhost:8080/v1` für einen `llama-server` auf diesem Rechner.

| Befehl           | Zweck                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `make prod-up`   | Baut das Image bei Bedarf und startet Llamatch im Hintergrund (startet mit Docker neu)          |
| `make prod-down` | Stoppt es (die Daten bleiben in `data-prod/`)                                                    |
| `make prod-backup` | Sichert die Daten in `backups/prod/`, auch während Llamatch läuft                            |
| `make prod-restore` | Spielt eine Sicherung zurück (Auswahl, Bestätigung; die aktuellen Daten werden vorher gesichert) |
| `make prod-logs` | Zeigt sein Protokoll (Strg + C zum Beenden)                                                      |
| `make smoke`     | Prüft das Image: baut es, startet es per HTTPS mit temporären Daten, fragt es ab, stoppt es     |

Einstellungen kommen in eine `.env`-Datei (kopiere `.env.example`). Die wichtigsten:

| Einstellung                        | Zweck                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `LLAMATCH_PROD_PORT=3000`          | Port von Llamatch                                                                                          |
| `LLAMATCH_PROD_HOST=127.0.0.1`     | `127.0.0.1`: nur dieser Rechner (Standard); `0.0.0.0`: auch das lokale Netzwerk (Port in der Firewall öffnen) |
| `WHISPER_MODEL=small`              | Whisper-Modell im Image für die lokale Transkription: `tiny`, `base`, `small`, `medium`, `large-v3`… oder `none` |
| `EMBEDDING_MODEL=multilingual-e5-small` | Embedding-Modell im Image zum Durchsuchen der Dokumente: `multilingual-e5-small`, `multilingual-e5-base`, `multilingual-e5-large` oder `none` |
| `LLAMATCH_PROD_TLS_HOSTS=`         | Weitere Namen oder Adressen für das selbstsignierte Zertifikat, z. B. `llamatch.home,192.168.1.50`           |
| `LLAMATCH_PROD_BLOCK_PRIVATE_URLS=false` | `true`: Adressen von Anbietern, MCP-, Sprachsynthese- und Transkriptionsservern dürfen nicht auf diesen Rechner oder das lokale Netzwerk zeigen (empfohlen für eine im Internet erreichbare Instanz) |
| `LLAMATCH_PROD_SETUP_CODE=`        | Legt den Installationscode fest statt eines zufälligen (automatisierte Installationen)                      |
| `LLAMATCH_MAX_UPLOAD_MB=10`        | Größte akzeptierte Datei                                                                                    |
| `LLAMATCH_MAX_IMPORT_MB=500`       | Größter Export (Unterhaltung oder Arbeitsbereich), der importiert werden kann                               |

**Aktualisieren**: `git pull`, dann `make prod-up` (das Image wird neu gebaut, die Datenbank aktualisiert sich selbst, mit einer Sicherung in `data-prod/backups/`).

**Sichern**: `make prod-backup` legt alles (Datenbank, angehängte Dateien, Zertifikat und `secret.key`, ohne die die gespeicherten API-Schlüssel nicht lesbar sind) in eine einzige Datei in `backups/prod/`. Halte sie privat und kopiere sie auf ein anderes Laufwerk. `make prod-restore` spielt eine zurück, danach startet `make prod-up` Llamatch wieder. Deine `.env`-Datei ist nicht enthalten. In der Entwicklung: `make backup` und `make restore` (`backups/dev/`).

**Netzwerk**: Der Container nutzt das Netzwerk des Rechners (`network_mode: host`), deine lokalen Server bleiben also unter `localhost`. Eine „Bridge“-Variante (isoliertes Netzwerk, veröffentlichter Port) ist in `compose.yml` beschrieben.

### HTTPS

Llamatch liefert seine Seiten standardmäßig per HTTPS aus, und sein Sitzungscookie reist nur über HTTPS. Drei Möglichkeiten:

1. **Selbstsigniertes Zertifikat (Standard)**, beim ersten Start in `data-prod/tls/` erstellt für `localhost`, den Rechnernamen und die Namen aus `LLAMATCH_PROD_TLS_HOSTS`. Damit die Warnung verschwindet, importiere `data-prod/tls/cert.pem` als vertrauenswürdiges Zertifikat.
2. **Dein eigenes Zertifikat** (Let's Encrypt, die Zertifizierungsstelle deines Netzwerks…): Lege die Dateien in `data-prod/certs/` und setze `LLAMATCH_PROD_TLS_CERT_FILE=/data/certs/fullchain.pem` und `LLAMATCH_PROD_TLS_KEY_FILE=/data/certs/privkey.pem` (Pfade im Container).
3. **Hinter einem Reverse Proxy**, der HTTPS übernimmt: Setze `LLAMATCH_PROD_HTTPS=false`; Llamatch spricht dann nur auf diesem Rechner HTTP und glaubt `X-Forwarded-*`-Headern nur von `LLAMATCH_PROD_TRUSTED_PROXIES` (standardmäßig dieser Rechner).

<details>
<summary>Beispiele für Reverse Proxys (Caddy, Nginx, Traefik)</summary>

**Caddy** (`Caddyfile`):

```
llamatch.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

**Nginx**, im HTTPS-`server`-Block:

```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;   # Antworten des Modells live
}
```

**Traefik** (dynamische Konfiguration, Datei):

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

### Sprachen und Übersetzung

Jeder wählt seine Sprache unter **Einstellungen > Mein Konto > Sprache**. **Automatisch** (Standard) folgt dem Browser; eine Sprache, die Llamatch nicht kennt, ergibt Englisch. Die Meldungen des Servers folgen derselben Sprache.

Die Texte liegen in `locales/`, ein Ordner pro Sprache, im JSON-Format von [i18next](https://www.i18next.com/) (in jedem Editor lesbar und von Übersetzungsplattformen wie Weblate, Crowdin oder Tolgee unterstützt). Französisch ist die Referenzsprache.

- **Eine Übersetzung korrigieren**: Ändere den Text in der richtigen Datei, ohne die Schlüssel, die `{{Variablen}}` oder Tags wie `<code>…</code>` anzufassen.
- **Eine Sprache hinzufügen**: Kopiere `locales/en` unter den Code der Sprache (`it`, `pt`, `nl`…), trage ihren Namen in `meta.json` ein (`"Italiano"`) und übersetze. Sie wird automatisch erkannt: kein Code zu ändern, nur neu bauen (`make prod-up`).
- **Pluralformen**: Schlüssel mit `_one` / `_other` (und `_few`, `_many`… je nach Sprache); `{{count}}` ist die Zahl.
- **Begrüßungssätze** (`splash.json`): Listen beliebiger Länge; besondere Daten (`"Monat-Tag"`) gehören zu jeder Sprache.
- **Prüfen**: `make test` stellt sicher, dass jede Sprache alle Schlüssel, Variablen und Tags der Referenzsprache hat.

Korrekturen von Muttersprachlern sind sehr willkommen.

### Entwicklung

`make help` listet alle Befehle. Die wichtigsten:

| Befehl                   | Zweck                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `make dev`               | Startet Llamatch in der Entwicklung: [https://localhost:5173](https://localhost:5173)     |
| `make fake-llm`          | Ein falsches LLM (`http://localhost:9999/v1`) und zwei kleine MCP-Testserver, siehe `fake_llm/README.md` |
| `make test` / `make lint`| Alle automatischen Tests / Codequalität                                                  |
| `make e2e`               | End-to-End-Tests in einem echten Browser (Playwright) auf dem Produktions-Image           |
| `make reset-password`    | Ändert das Passwort eines Kontos (falls du das des Administrators vergisst)              |
| `make down`              | Stoppt die Entwicklungscontainer                                                         |

Entwicklungsports: 8100 (Backend), 5173 (Frontend), 9999 (falsches LLM), 9997 und 9996 (MCP-Testserver); Produktion: 3000. Die Entwicklungsdaten liegen in `data/` (`make reset-data` löscht sie nach Bestätigung).

<details>
<summary>Den Entwicklungsserver für das lokale Netzwerk öffnen</summary>

Die Entwicklungsseite wird per HTTPS ausgeliefert und ist von anderen Geräten deines Netzwerks unter `https://<Adresse des Rechners>:5173` erreichbar (`make doctor` zeigt die genaue Adresse und den Firewall-Befehl). Nur die Seite ist offen: Das Backend und deine LLM-Server bleiben nur von diesem Rechner aus erreichbar. `make certs` erstellt eine lokale Zertifizierungsstelle in `certs/` (nie in git gespeichert): Akzeptiere die Browserwarnung einmal oder installiere `certs/llamatch-ca.crt` als vertrauenswürdige Stelle auf dem Gerät. Gib `certs/llamatch-ca.key` niemals weiter. Um nur auf diesem Rechner zu bleiben, setze `LLAMATCH_DEV_HOST=127.0.0.1` in `.env`.

</details>

### Bekannte Einschränkungen

- Die APIs von Anthropic und Google werden nur gegen Nachbildungen getestet.
- Gescannte PDFs (Bilder von Seiten) liefern keinen Text: Es gibt keine Texterkennung.
- Audio und Video werden beim Senden der Datei transkribiert: Eine lange Datei lässt dich warten (standardmäßig 10 MB pro Datei).
- Natives Video wird nur als MP4 gesendet; andere Formate gehen als entnommene Bilder.
- Tokens werden grob geschätzt (≈ 4 Zeichen pro Token).
- Ein `llama-server` mit nur einem Slot antwortet den Benutzern nacheinander.

### Hilfe

[Öffne ein Issue](https://github.com/CelerSan/llamatch/issues) oder [starte eine Diskussion](https://github.com/CelerSan/llamatch/discussions).

### Sicherheit

Melde Schwachstellen vertraulich über die [GitHub-Sicherheitshinweise](https://github.com/CelerSan/llamatch/security), niemals in einem öffentlichen Issue.

### Über das Projekt

Llamatch ist eine persönliche Alternative: eine Chat-Oberfläche für KI, die das zusammenbringt, was mir an jedem der Werkzeuge gefällt, die sie inspiriert haben — Claude (Web), llama-ui, Open WebUI und AnythingLLM — in einer einzigen, minimalen Oberfläche.

#### Lizenz

Veröffentlicht unter der [MIT-Lizenz](./LICENSE).

Erstellt von [CelerSan](https://github.com/CelerSan).
