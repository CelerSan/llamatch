#!/usr/bin/env bash
# Smoke test of the production image (step 31): build it, start it on a free port with an
# empty temporary data folder and its default settings (HTTPS with a self-signed certificate
# created at first start), check it really works, then stop and clean up.
# Never touches ./data or ./data-prod. Usage: make smoke  (WHISPER_MODEL=none by default here,
# to build faster; `WHISPER_MODEL=small make smoke` checks the full image).
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="llamatch:smoke"
NAME="llamatch-smoke-$$"
PORT="${SMOKE_PORT:-3999}"
WHISPER_MODEL="${WHISPER_MODEL:-none}"
EMBEDDING_MODEL="${EMBEDDING_MODEL:-none}"
DATA="$(mktemp -d)"

cleanup() {
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    # Files written by the container belong to this user (same UID): plain removal.
    rm -rf "$DATA"
}
trap cleanup EXIT

if ss -ltn 2>/dev/null | grep -q ":$PORT "; then
    echo "❌ Le port $PORT est déjà utilisé (SMOKE_PORT=… pour en choisir un autre)." >&2
    exit 1
fi

echo "▶ Construction de l'image de production (WHISPER_MODEL=$WHISPER_MODEL)…"
docker build --network host --target prod \
    --build-arg "UID=$(id -u)" --build-arg "GID=$(id -g)" \
    --build-arg "WHISPER_MODEL=$WHISPER_MODEL" \
    --build-arg "EMBEDDING_MODEL=$EMBEDDING_MODEL" \
    -t "$IMAGE" . >/dev/null

echo "▶ Démarrage sur https://localhost:$PORT (réglages par défaut, données temporaires)…"
docker run -d --name "$NAME" --network host --user "$(id -u):$(id -g)" \
    -e LLAMATCH_PORT="$PORT" -v "$DATA:/data" "$IMAGE" >/dev/null

# The certificate is self-signed: --cacert with the one Llamatch created checks it for real.
CERT="$DATA/tls/cert.pem"
for _ in $(seq 1 60); do
    if [ -f "$CERT" ] && health="$(curl -fsS --cacert "$CERT" "https://localhost:$PORT/api/health" 2>/dev/null)"; then
        break
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != "true" ]; then
        echo "❌ Le conteneur s'est arrêté :" >&2
        docker logs "$NAME" >&2 || true
        exit 1
    fi
    sleep 1
done

if [ -z "${health:-}" ]; then
    echo "❌ /api/health ne répond pas après 60 s." >&2
    docker logs "$NAME" >&2 || true
    exit 1
fi
echo "✔ /api/health : $health"
case "$health" in
    *'"status":"ok"'*'"db":"ok"'*) ;;
    *) echo "❌ Réponse inattendue." >&2; exit 1 ;;
esac

echo "✔ HTTPS, vérifié avec le certificat auto-signé créé au premier démarrage (data/tls/)."
if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "❌ Le port répond aussi en HTTP non chiffré." >&2
    exit 1
fi
echo "✔ Pas de HTTP non chiffré."
key_mode="$(stat -c %a "$DATA/tls/key.pem")"
[ "$key_mode" = "600" ] || { echo "❌ Clé privée en $key_mode au lieu de 600." >&2; exit 1; }
echo "✔ Clé privée lisible par toi seul (600)."

home="$(curl -fsS --cacert "$CERT" "https://localhost:$PORT/")"
case "$home" in
    *"<div id=\"root\">"*) echo "✔ La page d'accueil (interface compilée) est servie." ;;
    *) echo "❌ La page d'accueil n'est pas l'interface compilée." >&2; exit 1 ;;
esac
curl -fsS --cacert "$CERT" "https://localhost:$PORT/admin/models" | grep -q '<div id="root">' \
    && echo "✔ Les adresses de l'application renvoient l'interface."
redirect="$(curl -sS -k -o /dev/null -w '%{http_code} %{redirect_url}' "https://127.0.0.1:$PORT/admin/models")"
[ "$redirect" = "307 https://localhost:$PORT/admin/models" ] \
    || { echo "❌ 127.0.0.1 → localhost : $redirect" >&2; exit 1; }
echo "✔ Les pages demandées à 127.0.0.1 vont vers localhost (une seule adresse)."
headers="$(curl -fsS --cacert "$CERT" -o /dev/null -D - "https://localhost:$PORT/")"
for header in "content-security-policy: default-src 'self'" "strict-transport-security: max-age" \
    "x-frame-options: DENY" "x-content-type-options: nosniff"; do
    printf '%s' "$headers" | grep -qi "^$header" \
        || { echo "❌ En-tête de sécurité absent : $header" >&2; exit 1; }
done
echo "✔ En-têtes de sécurité présents (CSP, HSTS, anti-cadre, nosniff)."
# The first administrator needs the setup code written in the log (step 33b).
setup_body='{"username":"recette","display_name":"Recette","password":"smoke-test-2026"'
refused="$(curl -sS --cacert "$CERT" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    -d "$setup_body}" "https://localhost:$PORT/api/setup")"
[ "$refused" = "403" ] || { echo "❌ Installation sans code : $refused au lieu de 403." >&2; exit 1; }
code="$(docker logs "$NAME" 2>&1 | sed -n "s/.*code d'installation \([a-z0-9-]*\).*/\1/p" | tail -n 1)"
[ -n "$code" ] || { echo "❌ Pas de code d'installation dans le journal." >&2; exit 1; }
echo "✔ Code d'installation exigé, et écrit dans le journal du conteneur."
cookie="$(curl -sS --cacert "$CERT" -o /dev/null -D - -H 'Content-Type: application/json' \
    -d "$setup_body,\"setup_code\":\"$code\"}" \
    "https://localhost:$PORT/api/setup" | grep -i '^set-cookie: llamatch_session' || true)"
case "$cookie" in
    *[Ss]ecure*[Hh]ttp[Oo]nly*|*[Hh]ttp[Oo]nly*[Ss]ecure*) echo "✔ Cookie de session Secure et HttpOnly." ;;
    *) echo "❌ Cookie de session : ${cookie:-absent}" >&2; exit 1 ;;
esac
# Without the API documentation, /openapi.json and /docs are ordinary addresses: the
# interface answers them (index.html), never a description of the API.
for address in openapi.json docs; do
    if curl -fsS --cacert "$CERT" "https://localhost:$PORT/$address" | grep -q '"openapi"\|swagger-ui'; then
        echo "❌ /$address donne la documentation de l'API en production." >&2
        exit 1
    fi
done
echo "✔ Pas de documentation de l'API en production (/docs, /openapi.json)."
[ -f "$DATA/llamatch.db" ] && echo "✔ La base est créée dans le dossier de données monté."
owner="$(stat -c %u "$DATA/llamatch.db")"
if [ "$owner" != "$(id -u)" ]; then
    echo "❌ La base appartient à l'UID $owner au lieu de $(id -u)." >&2
    exit 1
fi
echo "✔ Les fichiers de données t'appartiennent."

sleep 31  # first HEALTHCHECK after the 30 s start period
status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$NAME")"
echo "✔ État Docker (HEALTHCHECK) : ${status:-inconnu}"
[ "$status" = "healthy" ] || { echo "❌ HEALTHCHECK : $status" >&2; exit 1; }

echo "✅ Image de production OK."
