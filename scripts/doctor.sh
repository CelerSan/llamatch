#!/usr/bin/env bash
# Checks that the developer machine has everything Llamatch needs.
# Prints ✅ (ok), ⚠️ (optional / warning) or ❌ (required, with the fix command).
# Exit code: 0 if no ❌, 1 otherwise.

set -u

cd "$(dirname "$0")/.." || exit 1

errors=0
warnings=0

ok()   { printf '✅ %s\n' "$1"; }
warn() { printf '⚠️  %s\n' "$1"; [ $# -gt 1 ] && printf '    → %s\n' "$2"; warnings=$((warnings + 1)); }
fail() { printf '❌ %s\n' "$1"; [ $# -gt 1 ] && printf '    → %s\n' "$2"; errors=$((errors + 1)); }

# Returns 0 if something listens on 127.0.0.1:$1 (uses bash's /dev/tcp, no extra tool needed).
port_in_use() {
	(exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

echo "=== Outils de base ==="

if command -v git >/dev/null 2>&1; then
	ok "git ($(git --version | awk '{print $3}'))"
else
	fail "git est absent" "sudo apt install git"
fi

if command -v make >/dev/null 2>&1; then
	ok "make ($(make --version | head -n1 | awk '{print $3}'))"
else
	fail "make est absent" "sudo apt install make"
fi

docker_ok=0
if command -v docker >/dev/null 2>&1; then
	ok "Docker ($(docker --version | awk '{print $3}' | tr -d ','))"

	if docker compose version >/dev/null 2>&1; then
		ok "module Docker Compose ($(docker compose version --short 2>/dev/null))"
	else
		fail "le module Docker Compose est absent" "installe le paquet docker-compose-plugin : https://docs.docker.com/compose/install/linux/"
	fi

	if docker info >/dev/null 2>&1; then
		ok "Docker fonctionne sans sudo"
		docker_ok=1
	else
		fail "impossible d'utiliser Docker sans sudo (ou le service Docker est arrêté)" \
			"sudo systemctl start docker && sudo usermod -aG docker \$USER, puis ferme ta session et reconnecte-toi"
	fi
else
	fail "Docker est absent" "suis le guide : https://docs.docker.com/engine/install/"
fi

echo
echo "=== Ports utilisés par Llamatch (doivent être libres) ==="

for entry in "8100:backend de développement" "5173:frontend de développement" "9999:faux LLM"; do
	port=${entry%%:*}
	label=${entry#*:}
	if port_in_use "$port"; then
		fail "le port $port ($label) est déjà occupé" "trouve le programme avec : ss -ltnp | grep :$port, puis arrête-le (si c'est Llamatch : make down)"
	else
		ok "port $port libre ($label)"
	fi
done

echo
echo "=== Accès HTTPS depuis le réseau local ==="

# Local network interfaces (Docker, VMware and VPN bridges excluded).
lan_ips=$(ip -4 -o addr show scope global 2>/dev/null | awk '$2 !~ /^(docker|br-|veth|vmnet|virbr|lxc|cni|flannel)/ {split($4, a, "/"); print a[1]}')
lan_nets=$(ip -4 -o route show scope link 2>/dev/null | awk '$3 !~ /^(docker|br-|veth|vmnet|virbr|lxc|cni|flannel)/ {print $1}')

if [ ! -f certs/server.crt ] || [ ! -f certs/server.san ]; then
	warn "pas encore de certificat HTTPS (il sera créé au premier « make dev »)" "make certs"
else
	missing_ips=""
	for ip in $lan_ips; do
		grep -q "IP:${ip}\(,\|\$\)" certs/server.san || missing_ips="$missing_ips $ip"
	done
	if [ -n "$missing_ips" ]; then
		warn "le certificat HTTPS ne couvre pas l'adresse actuelle de la machine :$missing_ips" "make certs"
	else
		ok "certificat HTTPS à jour (adresses : $(echo "$lan_ips" | tr '\n' ' '))"
	fi
fi

for ip in $lan_ips; do
	echo "    → depuis un autre appareil : https://$ip:5173"
done

if command -v ufw >/dev/null 2>&1 && systemctl is-active --quiet ufw 2>/dev/null; then
	for net in $lan_nets; do
		warn "le pare-feu ufw est actif : le port 5173 doit être ouvert pour $net (une seule fois)" \
			"sudo ufw allow from $net to any port 5173 proto tcp"
	done
fi

echo
echo "=== Dossier des données ==="

if [ ! -e data ]; then
	ok "data/ n'existe pas encore (il sera créé au premier lancement)"
else
	not_mine=$(find data -not -user "$(id -u)" 2>/dev/null | head -n 5)
	if [ -z "$not_mine" ]; then
		ok "les fichiers de data/ t'appartiennent"
	else
		fail "des fichiers de data/ ne t'appartiennent pas (par ex. : $(echo "$not_mine" | head -n 1))" \
			"sudo chown -R \$(id -u):\$(id -g) data"
	fi
fi

echo
echo "=== Services LLM de la machine (facultatif) ==="

# Usual ports of local LLM servers; others can be checked with, for example,
# `make doctor LLAMATCH_DOCTOR_PORTS=10000,8000`.
ports=${LLAMATCH_DOCTOR_PORTS:-8080,11434,1234}

if [ "$docker_ok" -eq 1 ]; then
	found=0
	IFS=',' read -ra port_list <<<"$ports"
	for port in "${port_list[@]}"; do
		port=${port// /}
		[ -n "$port" ] || continue
		port_in_use "$port" || continue
		found=1
		if docker compose -f compose.dev.yml --profile tools run --rm --no-deps probe \
			"(exec 3<>/dev/tcp/127.0.0.1/$port)" >/dev/null 2>&1; then
			ok "service local joignable depuis un conteneur (localhost:$port)"
		else
			fail "un service répond sur la machine mais pas depuis un conteneur (localhost:$port)" \
				"vérifie que Docker autorise le réseau « host » (network_mode: host)"
		fi
	done
	if [ "$found" -eq 0 ]; then
		warn "aucun serveur LLM local trouvé (ports $ports) : pas grave si tu utilises un fournisseur en ligne" \
			"lance ton serveur (llama-server, Ollama, LM Studio…) si tu veux l'utiliser avec Llamatch"
	fi
else
	warn "vérification depuis un conteneur ignorée (Docker indisponible)"
fi

echo
if [ "$errors" -gt 0 ]; then
	echo "Résultat : $errors problème(s) à corriger (❌), $warnings avertissement(s) (⚠️)."
	exit 1
fi
echo "Résultat : tout est prêt ($warnings avertissement(s) facultatif(s))."
exit 0
