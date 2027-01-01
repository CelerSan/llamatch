<h2>Llamatch 🦙</h2>

<p>Llamatch es una interfaz de chat con modelos de lenguaje <strong>autoalojada y local-first</strong>: todo funciona en tu máquina, tus datos se quedan en casa, sin telemetría. Funciona sin conexión una vez instalada y se conecta a modelos locales (llama.cpp, Ollama, LM Studio, vLLM…) o a API en la nube (compatibles con OpenAI, Anthropic, Google Gemini).</p>

[English](README.md) |
[Français](README.fr.md) |
[Español](README.es.md) |
[Deutsch](README.de.md)

<!-- Demo: pon aquí una captura o un GIF, p. ej. ![Llamatch](docs-public/demo.gif) -->

![GitHub stars](https://img.shields.io/github/stars/CelerSan/llamatch?style=social)
![GitHub forks](https://img.shields.io/github/forks/CelerSan/llamatch?style=social)
![GitHub watchers](https://img.shields.io/github/watchers/CelerSan/llamatch?style=social)
![GitHub repo size](https://img.shields.io/github/repo-size/CelerSan/llamatch)
![GitHub language count](https://img.shields.io/github/languages/count/CelerSan/llamatch)
![GitHub top language](https://img.shields.io/github/languages/top/CelerSan/llamatch)
![GitHub last commit](https://img.shields.io/github/last-commit/CelerSan/llamatch?color=red)
![License](https://img.shields.io/github/license/CelerSan/llamatch)

### Funciones

- **Cualquier modelo**: servidores compatibles con OpenAI (llama.cpp, Ollama, LM Studio, vLLM, OpenRouter, Groq, Mistral…), Anthropic y Google Gemini; cambio de modelo en mitad de una conversación.
- **Conversaciones en árbol**: regenerar, editar una pregunta, recorrer las variantes, ver todo el árbol, duplicar una rama.
- **Respuestas ricas**: Markdown, resaltado de código, fórmulas LaTeX, tablas, razonamiento plegable, respuesta en directo con botón de parada.
- **Archivos**: imágenes, texto y código, PDF, Word, PowerPoint, audio (transcrito en local con Whisper) y vídeo.
- **Artefactos**: páginas web, componentes React, miniaplicaciones, diagramas Mermaid, gráficos (Chart.js, Vega-Lite), imágenes SVG, tablas y documentos en un panel junto a la conversación, con sus versiones; se ejecutan en un marco aislado, sin acceso a la red ni a la aplicación; los puedes modificar tú o el modelo (cambios precisos), se corrigen solos cuando no son válidos; se pueden descargar (fuente, página independiente, ZIP, PNG, SVG, CSV).
- **Visuales**: esquemas y pequeñas herramientas interactivas dibujados directamente en la respuesta.
- **Tarjetas interactivas**: cuestionario con puntuación, receta con raciones ajustables y temporizadores, gráfico, comparativa, correo (variantes, copiar, abrir en tu correo) y pasos para marcar; el modelo las elige solo cuando encajan.
- **Espacios de trabajo**: espacios separados, con sus conversaciones, instrucciones compartidas, modelo predeterminado, interruptores y autorizaciones de herramientas.
- **Personas**: personajes reutilizables (nombre, imagen, modelo, prompt, ajustes) que se eligen junto a los modelos, o por defecto en un espacio de trabajo. Las instrucciones se envían en este orden: modelo, espacio de trabajo, persona. Los workspaces y las personas pueden permitir solo algunas herramientas y elegir cuáles piden confirmación.
- **Comandos «/»**: instrucciones guardadas que se usan escribiendo `/nombre` al principio de un mensaje; solo valen para ese mensaje y no dan ningún permiso adicional.
- **Dictado por voz**: haz clic en el micrófono, habla, y el texto aparece en el campo de mensaje (Whisper en local, o un servidor compatible con OpenAI); 10 minutos como máximo, y la grabación nunca se conserva. Los navegadores solo dan el micrófono a páginas abiertas con HTTPS o en `localhost`.
- **Documentos**: cada espacio de trabajo tiene los suyos (PDF, Word, PowerPoint, texto, CSV, carpetas enteras, páginas web), leídos en segundo plano y luego indexados en tu máquina (o por un servidor de embeddings) para buscarlos por el sentido y por las palabras. En una conversación, la respuesta se apoya en los pasajes encontrados y los cita con números en los que se puede hacer clic; el interruptor «Documentos» permite prescindir de ellos. Un administrador también puede descargar otros modelos (Administración > Embeddings: un clic obtiene uno de Hugging Face, nunca por sí solo) o añadir un servidor de embeddings.
- **Herramientas**: herramientas integradas y servidores MCP (Streamable HTTP y SSE), cada una con un modo de aprobación (preguntar, automático, prohibido).
- **Lectura en voz alta** mediante un servidor de síntesis de voz compatible con OpenAI (Piper, Kokoro…).
- **Multiusuario**: cuentas, administradores, validación de cuentas nuevas, acceso por modelo, claves API cifradas.
- **Cuatro idiomas**: español, inglés, francés y alemán (y es fácil añadir más, ver [Idiomas](#idiomas-y-traducción)).
- **Búsqueda** (`Ctrl` + `K`) en los títulos y mensajes de todos los espacios, sin tener en cuenta los acentos: el extracto aparece resaltado y la conversación se abre en el mensaje; las conversaciones **fijadas** quedan al principio de la lista.
- **Exportación** de conversaciones como página web autónoma (lista para imprimir o guardar en PDF), en JSON (todas las ramas) o Markdown; **exportación e importación** de espacios completos (ZIP, sin claves API); tema claro y oscuro; atajos de teclado; vista móvil.

### Hoja de ruta

- [x] Base mínima: chat, modelos, archivos, cuentas
- [x] Herramientas y MCP
- [x] Artefactos, visuales y tarjetas interactivas
- [x] Espacios de trabajo
- [x] Documentos (RAG)
- [x] Personas, comandos « / », dictado, búsqueda, exportación e importación

Consulta el [registro de cambios](CHANGELOG.md) (en francés).

### Instalación

Solo necesitas **git**, **make** y **Docker** (con Compose). Python, Node y todas las bibliotecas están en las imágenes Docker.

```bash
git clone https://github.com/CelerSan/llamatch.git && cd llamatch
make doctor     # comprueba que tu máquina está lista
make prod-up    # construye la imagen (unos minutos la primera vez) y arranca Llamatch
```

Después abre [https://localhost:3000](https://localhost:3000).

- La primera vez, el navegador avisa por el **certificado autofirmado** que crea Llamatch («Configuración avanzada» → «Continuar»). Ver [HTTPS](#https) para evitarlo.
- Crear la cuenta de administrador pide un **código de instalación** escrito en el registro: ejecuta `make prod-logs` y busca la línea «Aucun compte : pour créer l'administrateur, saisis le code d'installation …». Así solo alguien con acceso a la máquina puede crear esta cuenta.
- Después añade tus proveedores en **Administración > Modelos > Proveedores**, p. ej. `http://localhost:8080/v1` para un `llama-server` que funcione en esta máquina.

| Comando          | Función                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `make prod-up`   | Construye la imagen si hace falta y arranca Llamatch en segundo plano (se reinicia con Docker) |
| `make prod-down` | Lo detiene (los datos se quedan en `data-prod/`)                                               |
| `make prod-backup` | Guarda los datos en `backups/prod/`, incluso con Llamatch en marcha                          |
| `make prod-restore` | Restaura una copia (elección y confirmación; los datos actuales se guardan antes)          |
| `make prod-logs` | Muestra su registro (Ctrl + C para salir)                                                      |
| `make smoke`     | Comprueba la imagen: la construye, la arranca en HTTPS con datos temporales, la consulta, la detiene |

Los ajustes van en un archivo `.env` (copia `.env.example`). Los principales:

| Ajuste                             | Función                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `LLAMATCH_PROD_PORT=3000`          | Puerto de Llamatch                                                                                         |
| `LLAMATCH_PROD_HOST=127.0.0.1`     | `127.0.0.1`: solo esta máquina (por defecto); `0.0.0.0`: también la red local (abre el puerto en el cortafuegos) |
| `WHISPER_MODEL=small`              | Modelo Whisper incluido en la imagen para la transcripción local: `tiny`, `base`, `small`, `medium`, `large-v3`… o `none` |
| `EMBEDDING_MODEL=multilingual-e5-small` | Modelo de embeddings incluido en la imagen para buscar en los documentos: `multilingual-e5-small`, `multilingual-e5-base`, `multilingual-e5-large` o `none` |
| `LLAMATCH_PROD_TLS_HOSTS=`         | Otros nombres o direcciones que debe cubrir el certificado autofirmado, p. ej. `llamatch.casa,192.168.1.50` |
| `LLAMATCH_PROD_BLOCK_PRIVATE_URLS=false` | `true`: las direcciones de proveedores, servidores MCP, de síntesis de voz y de transcripción no pueden apuntar a esta máquina ni a la red local (recomendado para una instancia abierta a Internet) |
| `LLAMATCH_PROD_SETUP_CODE=`        | Impone el código de instalación en lugar de uno aleatorio (instalaciones automatizadas)                     |
| `LLAMATCH_MAX_UPLOAD_MB=10`        | Archivo más grande aceptado                                                                                 |
| `LLAMATCH_MAX_IMPORT_MB=500`       | Exportación más grande (conversación o espacio) que se puede importar                                       |

**Actualizar**: `git pull` y luego `make prod-up` (la imagen se reconstruye y la base de datos se actualiza sola, con una copia de seguridad en `data-prod/backups/`).

**Copia de seguridad**: `make prod-backup` guarda todo (base de datos, archivos adjuntos, certificado y `secret.key`, sin la cual las claves API guardadas no se pueden leer) en un solo archivo de `backups/prod/`. Mantenlo privado y cópialo en otro disco. `make prod-restore` restaura una copia y `make prod-up` vuelve a arrancar Llamatch. Tu archivo `.env` no está incluido. En desarrollo: `make backup` y `make restore` (`backups/dev/`).

**Red**: el contenedor usa la red de la máquina (`network_mode: host`), así que tus servidores locales siguen en `localhost`. En `compose.yml` se describe una variante «bridge» (red aislada, puerto publicado).

### HTTPS

Llamatch sirve sus páginas en HTTPS por defecto, y su cookie de sesión solo viaja por HTTPS. Tres opciones:

1. **Certificado autofirmado (por defecto)**, creado en el primer arranque en `data-prod/tls/` para `localhost`, el nombre de la máquina y los nombres de `LLAMATCH_PROD_TLS_HOSTS`. Para que no vuelva a avisar, importa `data-prod/tls/cert.pem` como certificado de confianza.
2. **Tu propio certificado** (Let's Encrypt, la autoridad de tu red…): pon los archivos en `data-prod/certs/` y ajusta `LLAMATCH_PROD_TLS_CERT_FILE=/data/certs/fullchain.pem` y `LLAMATCH_PROD_TLS_KEY_FILE=/data/certs/privkey.pem` (rutas dentro del contenedor).
3. **Detrás de un proxy inverso** que hace el HTTPS: ajusta `LLAMATCH_PROD_HTTPS=false`; Llamatch habla entonces HTTP solo en esta máquina, y solo cree las cabeceras `X-Forwarded-*` que vienen de `LLAMATCH_PROD_TRUSTED_PROXIES` (esta máquina por defecto).

<details>
<summary>Ejemplos de proxy inverso (Caddy, Nginx, Traefik)</summary>

**Caddy** (`Caddyfile`):

```
llamatch.example.org {
    reverse_proxy 127.0.0.1:3000
}
```

**Nginx**, en el bloque `server` en HTTPS:

```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;   # respuestas del modelo en directo
}
```

**Traefik** (configuración dinámica, archivo):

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

### Idiomas y traducción

Cada usuario elige su idioma en **Ajustes > Mi cuenta > Idioma**. **Automático** (por defecto) sigue al navegador; un idioma que Llamatch no conoce da el inglés. Los mensajes del servidor siguen el mismo idioma.

Los textos están en `locales/`, una carpeta por idioma, en formato JSON [i18next](https://www.i18next.com/) (legible en cualquier editor y compatible con plataformas de traducción como Weblate, Crowdin o Tolgee). El francés es el idioma de referencia.

- **Corregir una traducción**: cambia el texto en el archivo correcto, sin tocar las claves, las `{{variables}}` ni las etiquetas como `<code>…</code>`.
- **Añadir un idioma**: copia `locales/en` con el código del idioma (`it`, `pt`, `nl`…), pon su nombre en `meta.json` (`"Italiano"`) y traduce. Se detecta solo: no hay código que cambiar, basta con reconstruir (`make prod-up`).
- **Plurales**: claves que terminan en `_one` / `_other` (y `_few`, `_many`… según el idioma); `{{count}}` es el número.
- **Frases de bienvenida** (`splash.json`): listas de cualquier longitud; las fechas especiales (`"mes-día"`) son propias de cada idioma.
- **Comprobar**: `make test` verifica que cada idioma tiene todas las claves, variables y etiquetas del idioma de referencia.

Las correcciones de hablantes nativos son muy bienvenidas.

### Desarrollo

`make help` muestra todos los comandos. Los principales:

| Comando                  | Función                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `make dev`               | Arranca Llamatch en desarrollo: [https://localhost:5173](https://localhost:5173)          |
| `make fake-llm`          | Un LLM falso (`http://localhost:9999/v1`) y dos pequeños servidores MCP de prueba, ver `fake_llm/README.md` |
| `make test` / `make lint`| Todas las pruebas automáticas / calidad del código                                       |
| `make e2e`               | Pruebas de extremo a extremo en un navegador real (Playwright) sobre la imagen de producción |
| `make reset-password`    | Cambia la contraseña de una cuenta (si olvidas la del administrador)                     |
| `make down`              | Detiene los contenedores de desarrollo                                                   |

Puertos de desarrollo: 8100 (backend), 5173 (frontend), 9999 (LLM falso), 9997 y 9996 (servidores MCP de prueba); producción: 3000. Los datos de desarrollo están en `data/` (`make reset-data` los borra, tras confirmación).

<details>
<summary>Abrir el servidor de desarrollo a la red local</summary>

La página de desarrollo se sirve en HTTPS y es accesible desde otros dispositivos de tu red en `https://<dirección de la máquina>:5173` (`make doctor` muestra la dirección exacta y el comando del cortafuegos). Solo la página queda abierta: el backend y tus servidores LLM siguen accesibles únicamente desde esta máquina. `make certs` crea una autoridad de certificación local en `certs/` (nunca se guarda en git): acepta una vez el aviso del navegador, o instala `certs/llamatch-ca.crt` como autoridad de confianza en el dispositivo. No compartas nunca `certs/llamatch-ca.key`. Para quedarte solo en esta máquina, pon `LLAMATCH_DEV_HOST=127.0.0.1` en `.env`.

</details>

### Limitaciones conocidas

- Las API de Anthropic y Google solo se prueban contra imitaciones.
- Los PDF escaneados (imágenes de páginas) no dan texto: no hay reconocimiento de caracteres.
- El audio y el vídeo se transcriben mientras se envía el archivo: un archivo largo hace esperar (10 MB por archivo por defecto).
- El vídeo nativo solo se envía en MP4; los demás formatos pasan por imágenes extraídas.
- Los tokens se estiman de forma aproximada (≈ 4 caracteres por token).
- Un `llama-server` con un solo hueco responde a los usuarios uno tras otro.

### Ayuda

[Abre una incidencia](https://github.com/CelerSan/llamatch/issues) o [inicia una discusión](https://github.com/CelerSan/llamatch/discussions).

### Seguridad

Informa de las vulnerabilidades en privado mediante los [avisos de seguridad de GitHub](https://github.com/CelerSan/llamatch/security), nunca en una incidencia pública.

### Acerca de

Llamatch es una alternativa personal: una interfaz de chat para IA hecha para reunir lo que me gusta de cada una de las herramientas que la inspiraron — Claude (web), llama-ui, Open WebUI y AnythingLLM — en una sola interfaz minimalista.

#### Licencia

Publicado bajo la [licencia MIT](./LICENSE).

Creado por [CelerSan](https://github.com/CelerSan).
