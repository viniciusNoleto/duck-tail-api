-- Rodado pelo serviço `postgres-monitor-init` (docker-compose.observability.yml) a cada `make observability-up`,
-- com o usuário dono do banco. Idempotente.
--
-- 1. A extensão pg_stat_statements no banco da API (o servidor a carrega por `shared_preload_libraries`,
--    nos composes da API). É ferramenta de operação, não schema da aplicação: por isso não é migration.
-- 2. O papel `ducktail_monitor`, usado pelo Grafana e pelo postgres-exporter. `pg_monitor` dá leitura das
--    estatísticas (pg_stat_activity com o texto das consultas de todos, pg_stat_statements) e **nenhum**
--    acesso às tabelas: o Grafana vê que consulta rodou, nunca os dados de usuários e tokens.

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

SELECT 'CREATE ROLE ducktail_monitor LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ducktail_monitor') \gexec

ALTER ROLE ducktail_monitor WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 10 PASSWORD :'monitor_password';
GRANT pg_monitor TO ducktail_monitor;
-- Uma consulta do painel nunca segura o banco.
ALTER ROLE ducktail_monitor SET statement_timeout = '5s';
