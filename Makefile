include .env

MAKEFLAGS += --no-print-directory

COMPOSE := docker compose -f ${DOCKER_COMPOSE_FILE}
PHP := $(COMPOSE) exec php-fpm

define-environment:
	@echo "Using ${DOCKER_COMPOSE_FILE} file"

build: ## Executa o build de todos os containers listados no docker-compose
	@make define-environment
	@$(COMPOSE) build --no-cache

build-cache: ## Build aproveitando o cache do Docker
	@$(COMPOSE) build

up: ## Sobe todos os containers
	@$(COMPOSE) up -d

down: ## Encerra todos os containers
	@make define-environment
	@$(COMPOSE) down

logs: ## Acompanha os logs (arquivo local; em produção, com LOG_STACK=stderr, use `make logs-docker`)
	@$(PHP) tail -f storage/logs/laravel.log

logs-docker: ## Acompanha os logs dos containers (stdout/stderr: php-fpm, nginx, scheduler, neo4j)
	@$(COMPOSE) logs -f --tail=200 php-fpm nginx scheduler neo4j

key-generate: ## Gera a APP_KEY
	@$(PHP) php artisan key:generate

refresh:
	@make composer-dump
	@make clear

lib ?=
composer-require: ## Instala uma nova lib utilizando o composer. Ex.: make composer-require lib=vendor/pacote
ifdef lib
	@$(PHP) composer require $(lib)
else
	@echo "Informe o nome da lib a ser instalada"
endif

composer-install: ## Executa o composer install
	@$(PHP) composer install --no-interaction

composer-install-production: ## composer install sem dependências de desenvolvimento
	@$(PHP) composer install --no-interaction --no-dev --optimize-autoloader

composer-update: ## Executa o composer update
	@$(PHP) composer update --no-interaction

composer-dump: ## Executa o composer dump
	@$(PHP) composer dump --no-interaction

delete-vendor: ## Remove a pasta vendor
	@$(PHP) rm -Rf vendor

migrate: ## Executa as migrations do Postgres e garante as constraints/índices do Neo4j
	@$(PHP) php artisan migrate --force
	@$(PHP) php artisan ducktail:graph-migrate

migrate-fresh: ## Recria o banco do zero (apaga todos os dados)
	@$(PHP) php artisan migrate:fresh

clear: ## Limpa todos os caches do Laravel
	@$(PHP) php artisan optimize:clear

db-seed: ## Executa os seeders: admin (SEED_ADMIN_*), grafo de exemplo e, se SEED_DEMO_USERS=true, usuários de demonstração
	@$(PHP) php artisan db:seed --force

area ?= BR-MG
radius ?= 3000
graph-import: ## Importa lugares de uma subdivisão (ISO 3166-2) do Wikidata e recalcula NEAR/RELATED_TO. Ex.: make graph-import area=BR-MG radius=3000
	@$(PHP) php artisan ducktail:import --area=$(area)
	@$(PHP) php artisan ducktail:proximity --radius=$(radius)
	@$(PHP) php artisan ducktail:relate

graph-sync-users: ## Reconcilia os nós User do grafo com os usuários do Postgres
	@$(PHP) php artisan ducktail:sync-users

graphql-schema: ## Valida o schema GraphQL (graphql/schema.graphql) contra os resolvers
	@$(PHP) php artisan lighthouse:validate-schema

recreate-testing-database: ## Recria o banco usado pelos testes
	@$(COMPOSE) exec pgsql psql -U "${DB_USERNAME}" -d "${DB_DATABASE}" -c "DROP DATABASE IF EXISTS ${DB_DATABASE}_testing;"
	@$(COMPOSE) exec pgsql psql -U "${DB_USERNAME}" -d "${DB_DATABASE}" -c "CREATE DATABASE ${DB_DATABASE}_testing;"

cypher-shell: ## Abre o cypher-shell no Neo4j de desenvolvimento
	@$(COMPOSE) exec -it neo4j cypher-shell -u "${NEO4J_USERNAME}" -p "${NEO4J_PASSWORD}"

in: ## Lista todos os containers levantados para o usuário escolher um e entrar
	@bash scripts/in.sh

shell: ## Abre um shell no container do PHP
	@$(COMPOSE) exec -it php-fpm bash

tinker: ## Abre o Tinker (REPL do Laravel) no container do PHP
	@$(COMPOSE) exec -it php-fpm php artisan tinker

TEST ?=
test: ## Roda os testes (Pest: Unit, Feature e Concurrency). Ex.: make test TEST="--filter=places"
	@$(PHP) php artisan config:clear --ansi
	@$(PHP) ./vendor/bin/pest $(TEST)

test-coverage: ## Testes com cobertura de linhas (mínimo 95%, como no CI). Precisa da imagem local com pcov: make build-cache
	@$(PHP) composer test-coverage

lint: ## Confere o estilo (Pint, regras em pint.json)
	@$(PHP) ./vendor/bin/pint --test

lint-scripts: ## Confere os scripts de operação (shellcheck, numa imagem fixa)
	@docker run --rm -v "$(CURDIR)/scripts":/s -w /s koalaman/shellcheck:v0.10.0 -x -e SC1091 $$(cd scripts && ls *.sh)

lint-fix: ## Corrige o estilo (Pint)
	@$(PHP) ./vendor/bin/pint

analyse: ## Análise estática (Larastan, phpstan.neon)
	@$(PHP) ./vendor/bin/phpstan analyse --memory-limit=1G

audit: ## Vulnerabilidades conhecidas nas dependências
	@$(PHP) composer audit --locked

ci: ## Tudo o que o CI roda: lint, análise estática, auditoria e testes
	@make lint
	@make analyse
	@make audit
	@make test

cache: ## Realiza a criação de cache
	@$(PHP) php artisan config:cache
	@$(PHP) php artisan route:cache
	@$(PHP) php artisan lighthouse:cache

restart: ## Restarta todos os containers em execução
	@make down
	@make up
	@make refresh

install: ## Instala a aplicação para desenvolvimento (inclui dependências de dev)
	@echo "${APP_NAME}"
	@make build
	@make up
	@make composer-install
	@make key-generate
	@make migrate
	@make db-seed
	@echo "Instalação concluída! API em http://localhost:${NGINX_PORT}"

install-production: ## Primeiro deploy num servidor (sem dependências de dev; não sobrescreve APP_KEY)
	@echo "${APP_NAME} — primeira instalação"
	@make define-environment
	@make build
	@make up
	@make composer-install-production
	@grep -q '^APP_KEY=base64:' .env || $(PHP) php artisan key:generate --force
	@make migrate
	@make db-seed
	@make cache
	@echo "Instalação concluída."

# Operação (backup, restore, deploy): a lógica fica em scripts/*.sh; aqui só a interface.
# Os scripts recebem a configuração do .env por estas variáveis de ambiente.
# BACKUP_KEEP: quantos dumps manter. BACKUP_OFFSITE: destino do rsync (outro disco ou usuario@host:/caminho/).
# DEPLOY_BRANCH: branch que o deploy acompanha. DEPLOY_REMOTE: remoto que recebe as tags deploy-*.
BACKUP_KEEP ?= 14
BACKUP_OFFSITE ?=
DEPLOY_BRANCH ?= main
DEPLOY_REMOTE ?= origin
export DOCKER_COMPOSE_FILE DB_USERNAME DB_DATABASE BACKUP_KEEP BACKUP_OFFSITE DEPLOY_BRANCH DEPLOY_REMOTE

file ?=
REF ?=

backup: ## Dump do Postgres em backups/AAAAMMDD-HHMMSS.dump, retenção BACKUP_KEEP e cópia para BACKUP_OFFSITE (o grafo: README › Backup)
	@bash scripts/backup.sh

backup-verify: ## Restaura um dump (o mais recente ou file=…) num banco descartável e conta as linhas: prova que o backup volta
	@bash scripts/backup-verify.sh $(file)

restore: ## Restaura um backup (pede confirmação e faz um dump do estado atual antes). Ex.: make restore file=backups/20261110-120000.dump
	@bash scripts/restore.sh $(file)

deploy: ## Atualiza um servidor já instalado (manutenção → backup → código → migrations → restart → tag). Ex.: make deploy | make deploy REF=deploy-20261110-120000
	@bash scripts/deploy.sh $(REF)

up-app: ## Tira a API do modo manutenção (sem deploy)
	@$(PHP) php artisan up

# Observabilidade (docker-compose.observability.yml: Prometheus, Loki, Grafana, Alloy e exporters) e teste de
# carga (k6, tests/Load). A stack entra na rede da API, então a API sobe primeiro.
OBSERVABILITY_COMPOSE_FILE ?= docker-compose.observability.yml
OBS := docker compose -f $(OBSERVABILITY_COMPOSE_FILE)
GRAFANA_PORT := $(or $(GRAFANA_PORT),9001)
# Vazio no .env também cai no padrão (`?=` só valeria se a variável não existisse).
LOAD_USER_EMAIL := $(or $(LOAD_USER_EMAIL),ana@ducktail.local)
LOAD_USER_PASSWORD := $(or $(LOAD_USER_PASSWORD),$(SEED_DEMO_PASSWORD))
scenario ?= smoke
export APP_ENV GRAFANA_PORT OBSERVABILITY_COMPOSE_FILE LOAD_USER_EMAIL LOAD_USER_PASSWORD VUS DURATION THINK_TIME

observability-up: ## Sobe a API e a stack de observabilidade (Grafana na porta GRAFANA_PORT do .env, 9001; Prometheus em http://localhost:9090)
	@$(COMPOSE) up -d
	@$(OBS) up -d
	@echo "Grafana: http://localhost:$(GRAFANA_PORT)  (painel DuckTail — API)"

observability-down: ## Encerra a stack de observabilidade (os dados ficam nos volumes duck-tail-obs-*)
	@$(OBS) down

observability-logs: ## Acompanha os logs da stack de observabilidade
	@$(OBS) logs -f --tail=100

db-stats-reset: ## Zera o pg_stat_statements (Grafana, linha "Consultas"): rode antes de um teste de carga para ver só ele
	@$(COMPOSE) exec -T pgsql psql -U "${DB_USERNAME}" -d "${DB_DATABASE}" -qtc "SELECT pg_stat_statements_reset()" > /dev/null
	@echo "pg_stat_statements zerado."

load-test: ## Teste de carga (k6) com as métricas no Grafana. Ex.: make load-test scenario=load|stress|spike|soak VUS=60 DURATION=10m
	@bash scripts/load-test.sh $(scenario)
