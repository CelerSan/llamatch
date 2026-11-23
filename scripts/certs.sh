#!/usr/bin/env bash
# Creates the HTTPS certificates used by the development server, in ./certs (never committed):
#   certs/llamatch-ca.crt / .key  local certificate authority (created once, valid 10 years)
#   certs/server.crt / .key       certificate for this machine, signed by that authority
# The server certificate covers localhost, the machine name and its local network addresses.
# Run again (make certs) when the machine's network address changes.
# openssl runs in a container: nothing to install on the machine.

set -eu

cd "$(dirname "$0")/.."

image="alpine/openssl:3.5.4"
dir="certs"
mkdir -p "$dir"
chmod 700 "$dir"

# Local network IPv4 addresses (Docker, VMware and VPN bridges excluded).
lan_ips() {
	ip -4 -o addr show scope global 2>/dev/null |
		awk '$2 !~ /^(docker|br-|veth|vmnet|virbr|lxc|cni|flannel)/ {split($4, a, "/"); print a[1]}'
}

host=$(hostname)
san="DNS:localhost,DNS:${host},DNS:${host}.local,IP:127.0.0.1,IP:::1"
for ip in $(lan_ips); do
	san="${san},IP:${ip}"
done

# The inline script is expanded by the container shell ($1 = host name, $2 = SAN list).
# shellcheck disable=SC2016
docker run --rm --network none --user "$(id -u):$(id -g)" \
	-v "$PWD/$dir:/certs" -w /certs --entrypoint sh "$image" -c '
set -eu
umask 077
if [ ! -f llamatch-ca.key ] || [ ! -f llamatch-ca.crt ]; then
	openssl req -x509 -new -nodes -newkey rsa:3072 -sha256 -days 3650 \
		-keyout llamatch-ca.key -out llamatch-ca.crt \
		-subj "/CN=Llamatch local CA ($1)" \
		-addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
		-addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
	echo "Autorité de certification locale créée."
fi
openssl req -new -nodes -newkey rsa:2048 -sha256 \
	-keyout server.key -out server.csr -subj "/CN=$1" 2>/dev/null
printf "basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n" "$2" > server.ext
openssl x509 -req -in server.csr -CA llamatch-ca.crt -CAkey llamatch-ca.key -CAcreateserial \
	-out server.crt -days 825 -sha256 -extfile server.ext 2>/dev/null
rm -f server.csr server.ext llamatch-ca.srl
chmod 644 llamatch-ca.crt server.crt
' sh "$host" "$san"

printf '%s\n' "$san" >"$dir/server.san"
echo "✅ Certificat HTTPS créé pour : ${san//DNS:/}" | sed 's/IP://g'
