#!/usr/bin/env bash
# Logs into the local Llamatch backend and stores the session cookie in ~/.llamatch-cookie,
# so that curl commands can use it: curl -b ~/.llamatch-cookie http://localhost:8100/api/auth/me
# It goes through the HTTPS address (the session cookie is HTTPS-only) and trusts the local
# certificate authority created by `make certs`.

set -u

root="$(cd "$(dirname "$0")/.." && pwd)"
url="${LLAMATCH_URL:-https://localhost:5173}"
ca_file="$root/certs/llamatch-ca.crt"
cookie_file="${LLAMATCH_COOKIE:-$HOME/.llamatch-cookie}"

if ! command -v curl >/dev/null 2>&1; then
	echo "❌ curl est absent : sudo apt install curl"
	exit 1
fi

# Escapes a string for use inside a JSON string literal.
json_escape() {
	local s=$1
	s=${s//\\/\\\\}
	s=${s//\"/\\\"}
	s=${s//$'\t'/\\t}
	printf '%s' "$s"
}

read -r -p "Identifiant : " username
read -r -s -p "Mot de passe : " password
echo

body=$(printf '{"username":"%s","password":"%s"}' "$(json_escape "$username")" "$(json_escape "$password")")

umask 077
tmp=$(mktemp)
tls_args=()
if [ -f "$ca_file" ]; then
	tls_args=(--cacert "$ca_file")
fi

status=$(curl -s "${tls_args[@]}" -o "$tmp" -w '%{http_code}' -c "$cookie_file" \
	-H 'Content-Type: application/json' --data-binary @- "$url/api/auth/login" <<<"$body")
curl_exit=$?
response=$(cat "$tmp")
rm -f "$tmp"

if [ "$curl_exit" -ne 0 ]; then
	echo "❌ Impossible de joindre Llamatch sur $url. Est-il lancé (make dev) ?"
	exit 1
fi
if [ "$status" != "200" ]; then
	echo "❌ Connexion refusée ($status) : $response"
	exit 1
fi

chmod 600 "$cookie_file"
echo "✅ Connecté. Cookie enregistré dans $cookie_file"
echo "   Exemple : curl -b $cookie_file http://localhost:8100/api/auth/me"
