#!/usr/bin/env bash
# Teste de carga (k6, tests/Load) contra a API, com as métricas enviadas ao Prometheus da stack de
# observabilidade (docker-compose.observability.yml): acompanhe no Grafana enquanto roda.
#
# Uso: make load-test scenario=smoke|load|stress|spike|soak [VUS=60] [DURATION=10m] [THINK_TIME=1]

source "$(dirname "$0")/lib.sh"

scenario="${1:-smoke}"
GRAFANA_PORT="${GRAFANA_PORT:-9001}"
OBSERVABILITY_COMPOSE_FILE="${OBSERVABILITY_COMPOSE_FILE:-docker-compose.observability.yml}"

obs() { docker compose -f "$OBSERVABILITY_COMPOSE_FILE" "$@"; }

case "$scenario" in
    smoke | load | stress | spike | soak) ;;
    *) fail "Cenário desconhecido: '$scenario'. Use smoke, load, stress, spike ou soak." ;;
esac

# Teste de carga derruba o que estiver servindo: nunca contra a produção por engano.
[ "${APP_ENV:-}" != "production" ] || fail "APP_ENV=production: o teste de carga só roda fora da produção."

compose exec -T nginx wget -qO /dev/null http://127.0.0.1/up \
    || fail "A API não está saudável (/up). Suba com: make up"

obs ps --status running --services 2>/dev/null | grep -qx prometheus \
    || fail "O Prometheus não está no ar: as métricas do teste se perderiam. Suba com: make observability-up"

if [ -z "${LOAD_USER_PASSWORD:-}" ]; then
    echo "Sem LOAD_USER_PASSWORD (ou SEED_DEMO_PASSWORD): só a jornada anônima vai rodar." >&2
fi

testid="${scenario}-$(date +%Y%m%d-%H%M%S)"

echo "Teste ${testid}. Acompanhe em:"
echo "  http://localhost:${GRAFANA_PORT}/d/ducktail-api?var-testid=${testid}&from=now-15m&to=now&refresh=5s"
echo "  (linha \"Teste de carga (k6)\", no fim do painel: abra-a)"
echo

# `testid` vira rótulo de toda métrica do k6: cada execução é uma série separada no painel.
# O código de saída do k6 é o do script (99 = algum threshold falhou).
obs run --rm --no-deps \
    -e SCENARIO="$scenario" \
    -e LOAD_USER_EMAIL="${LOAD_USER_EMAIL:-}" \
    -e LOAD_USER_PASSWORD="${LOAD_USER_PASSWORD:-}" \
    -e VUS="${VUS:-}" \
    -e DURATION="${DURATION:-}" \
    -e THINK_TIME="${THINK_TIME:-1}" \
    k6 run --out experimental-prometheus-rw --tag testid="$testid" main.js
