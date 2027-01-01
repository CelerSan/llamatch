# Llamatch — every useful command. All of them go through docker compose.
# Type `make help` to list them.

SHELL := /bin/bash

export UID := $(shell id -u)
export GID := $(shell id -g)

# Whisper model put in the backend image at build time (local speech-to-text, step 29d):
# tiny, base, small (default, see compose.dev.yml), medium, large-v3… or none.
# Example: make build WHISPER_MODEL=base — or WHISPER_MODEL=base in .env (read by docker
# compose). Nothing is ever downloaded while Llamatch runs.
ifdef WHISPER_MODEL
export WHISPER_MODEL
endif

# Embedding model put in the image the same way (to search the documents, step 45):
# multilingual-e5-small (default), multilingual-e5-base, multilingual-e5-large, or none.
ifdef EMBEDDING_MODEL
export EMBEDDING_MODEL
endif

COMPOSE_DEV := docker compose -f compose.dev.yml
TOOLS := $(COMPOSE_DEV) --profile tools run --rm --no-deps

.DEFAULT_GOAL := help

BACKEND := $(COMPOSE_DEV) run --rm --no-deps backend
FRONTEND := $(COMPOSE_DEV) run --rm --no-deps frontend

.PHONY: help doctor build dev dev-back dev-front down shell logs test test-shell test-back test-front test-slow lint fake-llm reset-data backup restore reset-password login certs e2e prod-up prod-down prod-logs prod-backup prod-restore audit smoke e2e-report

# Folders mounted into containers: created by the user so Docker does not create them as root.
MOUNT_POINTS := frontend/node_modules data certs/server.crt

data:
	mkdir -p $@

data-prod:
	mkdir -p $@

frontend/node_modules:
	mkdir -p $@

# HTTPS certificates (created on first use, see scripts/certs.sh).
certs/server.crt:
	bash scripts/certs.sh

# Prints a "not available yet" notice for targets of later steps.
define later
	@echo "ℹ️  « make $@ » sera disponible à l'étape $(1)."
endef

help: ## Liste les commandes disponibles
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  make %-14s %s\n", $$1, $$2}'

doctor: ## Vérifie que la machine a tout ce qu'il faut
	@bash scripts/doctor.sh

# Stops the containers and empties the node_modules volume so it is refilled from the new image.
build: | $(MOUNT_POINTS) ## Construit les images Docker
	$(COMPOSE_DEV) --profile "*" down --remove-orphans
	docker volume rm -f llamatch_frontend_node_modules >/dev/null
	$(COMPOSE_DEV) build

dev: | $(MOUNT_POINTS) ## Lance Llamatch en mode développement (https://localhost:5173)
	$(COMPOSE_DEV) up backend frontend

dev-back: | $(MOUNT_POINTS) ## Lance le backend seul (http://localhost:8100)
	$(COMPOSE_DEV) up backend

dev-front: | $(MOUNT_POINTS) ## Lance le frontend seul (https://localhost:5173)
	$(COMPOSE_DEV) up frontend

down: ## Arrête les conteneurs de développement
	$(COMPOSE_DEV) --profile "*" down --remove-orphans

shell: | $(MOUNT_POINTS) ## Ouvre un terminal dans le conteneur du backend
	$(BACKEND) bash

logs: ## Affiche les journaux des conteneurs
	$(COMPOSE_DEV) logs -f

test: test-shell test-back test-front ## Lance tous les tests automatiques
	@echo "✅ Tous les tests sont passés."

test-shell: ## Tests des scripts shell
	$(TOOLS) shell-tests

test-back: | $(MOUNT_POINTS) ## Tests du backend (et du faux LLM)
	$(BACKEND) pytest tests /opt/fake_llm/fake_llm/tests

test-slow: | $(MOUNT_POINTS) ## Tests lents, avec le vrai modèle Whisper de l'image (à part de make test)
	$(BACKEND) pytest tests -m slow

test-front: | frontend/node_modules ## Tests du frontend
	$(FRONTEND) npm test

lint: | $(MOUNT_POINTS) ## Vérifie la qualité du code
	$(TOOLS) shellcheck
	$(BACKEND) ruff check --config pyproject.toml . /opt/fake_llm/fake_llm
	$(BACKEND) ruff format --config pyproject.toml --check . /opt/fake_llm/fake_llm
	$(FRONTEND) npm run lint
	@echo "✅ Aucun problème de lint."

fake-llm: | $(MOUNT_POINTS) ## Lance le faux LLM (http://localhost:9999/v1) et les mini-serveurs MCP (ports 9997 et 9996)
	$(COMPOSE_DEV) --profile fake up fake-llm fake-mcp-http fake-mcp-sse

certs: ## Recrée le certificat HTTPS (à faire si l'adresse réseau de la machine change)
	bash scripts/certs.sh

login: ## Se connecte et enregistre le cookie dans ~/.llamatch-cookie (pour curl)
	@bash scripts/login.sh

reset-password: | $(MOUNT_POINTS) ## Change le mot de passe d'un compte (secours, sur cette machine)
	$(BACKEND) python -m llamatch.cli reset-password

reset-data: ## Efface toutes les données locales (demande confirmation)
	@read -r -p "Effacer tout le dossier data/ (base de données comprise) ? Tape « oui » pour confirmer : " answer; \
	if [ "$$answer" != "oui" ]; then echo "Annulé."; exit 0; fi; \
	$(COMPOSE_DEV) --profile "*" down --remove-orphans && \
	rm -rf data && echo "✅ Dossier data/ supprimé. Il sera recréé au prochain lancement."

# Backups of the whole data folder (llamatch/backup.py), kept outside of it, in backups/.
backups/dev backups/prod:
	mkdir -p $@

BACKUP_DEV := $(COMPOSE_DEV) run --rm --no-deps -v "$(CURDIR)/backups/dev:/backups" backend python -m llamatch.backup

backup: | $(MOUNT_POINTS) backups/dev ## Sauvegarde les données de développement dans backups/dev/
	@$(BACKUP_DEV) create

restore: | $(MOUNT_POINTS) backups/dev ## Restaure une sauvegarde de développement (choix et confirmation)
	@file="$$(bash scripts/choose_backup.sh backups/dev data)"; \
	if [ -z "$$file" ]; then exit 0; fi; \
	$(COMPOSE_DEV) --profile "*" down --remove-orphans && \
	$(BACKUP_DEV) restore --file "$$file" && echo "   Relance Llamatch avec : make dev"

# End-to-end tests (compose.e2e.yml): the production image with a database in memory, the
# fake LLM, and Playwright's Chromium, on their own network and ports (3100, 9998); every
# address they try to reach is written down (no telemetry, step 71). Everything is stopped
# afterwards, whatever the result; screenshots and traces of failures stay in e2e/results/.
E2E := docker compose -f compose.e2e.yml

e2e: ## Tests de bout en bout dans un vrai navigateur (Playwright)
	$(E2E) build app
	$(E2E) down --remove-orphans >/dev/null 2>&1 || true
	mkdir -p e2e/results
	$(E2E) up -d network app fake-llm fake-mcp
	@status=0; $(E2E) run --rm e2e || status=$$?; \
		$(E2E) down --remove-orphans >/dev/null 2>&1; \
		if [ $$status -eq 0 ]; then echo "✅ Recette de bout en bout réussie."; \
		else echo "❌ Recette en échec : captures et traces dans e2e/results/ (make e2e-report)."; fi; \
		exit $$status

e2e-report: ## Sert le rapport de la dernière recette (adresse affichée)
	@test -f e2e/results/report/index.html || { echo "Pas encore de rapport : lance d'abord make e2e."; exit 1; }
	@port=9323; while ss -ltn 2>/dev/null | grep -q ":$$port "; do port=$$((port + 1)); done; \
		echo "▶ Rapport sur http://localhost:$$port (Ctrl + C pour arrêter)"; \
		$(E2E) run --rm e2e npx playwright show-report results/report --host 127.0.0.1 --port $$port

# --- production (compose.yml) -------------------------------------------------------------

COMPOSE_PROD := docker compose -f compose.yml

prod-up: | data-prod ## Construit et lance Llamatch en production (https://localhost:3000)
	$(COMPOSE_PROD) up -d --build
	@echo "✅ Llamatch démarre sur https://localhost:$${LLAMATCH_PROD_PORT:-3000} (données : ./data-prod)."
	@echo "   Certificat auto-signé au premier démarrage : le navigateur prévient une fois (voir le README, « HTTPS »)."

prod-down: ## Arrête Llamatch de production (les données restent dans ./data-prod)
	$(COMPOSE_PROD) down

# The current code is mounted, so that an image built before this command existed can still be
# backed up (llamatch/backup.py only needs Python itself).
BACKUP_PROD := $(COMPOSE_PROD) run --rm --no-deps -v "$(CURDIR)/backups/prod:/backups" \
	-v "$(CURDIR)/backend/llamatch:/app/llamatch:ro" -v "$(CURDIR)/backend/alembic:/app/alembic:ro" \
	llamatch python -m llamatch.backup

prod-backup: | data-prod backups/prod ## Sauvegarde les données de production dans backups/prod/
	@$(BACKUP_PROD) create

prod-restore: | data-prod backups/prod ## Restaure une sauvegarde de production (choix et confirmation)
	@file="$$(bash scripts/choose_backup.sh backups/prod data-prod)"; \
	if [ -z "$$file" ]; then exit 0; fi; \
	$(COMPOSE_PROD) down && \
	$(BACKUP_PROD) restore --file "$$file" && echo "   Relance Llamatch avec : make prod-up"

prod-logs: ## Affiche le journal de Llamatch de production (Ctrl + C pour quitter)
	$(COMPOSE_PROD) logs -f

# Asks the internet which libraries have known flaws: never part of `make test`.
audit: ## Cherche les failles connues des bibliothèques (interroge internet)
	docker run --rm --network host -v "$(CURDIR)/backend:/src:ro" -e HOME=/tmp \
		ghcr.io/astral-sh/uv:0.13.8-python3.12-trixie-slim sh -c 'mkdir /tmp/w && \
		cp /src/pyproject.toml /src/uv.lock /tmp/w && cd /tmp/w && uv export -q --frozen \
		--all-extras --no-emit-project --format requirements-txt -o /tmp/r.txt && \
		uvx -q pip-audit --disable-pip --require-hashes -r /tmp/r.txt' ; python=$$? ; \
	docker run --rm --network host -v "$(CURDIR)/frontend:/src:ro" node:22-trixie-slim \
		sh -c 'mkdir /tmp/w && cp /src/package*.json /tmp/w && cd /tmp/w && npm audit' && \
	exit $$python

smoke: ## Construit l'image de production, la lance en HTTPS, vérifie /api/health, l'arrête
	bash scripts/smoke_docker.sh
