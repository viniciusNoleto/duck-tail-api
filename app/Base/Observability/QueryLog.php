<?php

namespace App\Base\Observability;

use Illuminate\Support\Facades\Log;

/**
 * Log de consultas (SQL do Postgres e Cypher do Neo4j) para a observabilidade: uma linha JSON por consulta
 * no canal `queries` (`storage/logs/queries-AAAA-MM-DD.log`), lida pelo Alloy e mostrada no Grafana
 * (Grafana, linha "Consultas" do painel "DuckTail — API"). Cada linha leva o `request_id` e o `user_id` do `Context`, então dá
 * para ver todas as consultas de uma requisição.
 *
 * Grava só o texto da consulta (com os placeholders `?`/`$param`) e o tempo, **nunca os parâmetros**:
 * eles carregam e-mail, hash de token e o que o usuário digitou. Ligado por `QUERY_LOG` (padrão: fora de
 * produção) e filtrado por `QUERY_LOG_MIN_MS` (só as consultas a partir desse tempo).
 *
 * O Neo4j Community não tem log de consultas próprio (é recurso do Enterprise); por isso a medição é aqui,
 * no único ponto que fala com o driver (`App\Base\Graph`).
 */
final class QueryLog {

    /** Consultas longas (importação em lote) são cortadas: o log é para achar o gargalo, não para replay. */
    private const MAX_STATEMENT_LENGTH = 2000;

    /**
     * @param string $database `postgres` ou `neo4j`
     * @param string $statement SQL ou Cypher, sem os parâmetros
     * @param float $milliseconds
     * @return void
     */
    public static function record(string $database, string $statement, float $milliseconds): void {
        if (!config('logging.query_log.enabled') || $milliseconds < (float)config('logging.query_log.min_ms')) {
            return;
        }

        Log::channel('queries')->debug('db.query', [
            'db' => $database,
            'statement' => self::normalize($statement),
            'time_ms' => round($milliseconds, 2),
        ]);
    }

    /**
     * Milissegundos desde `$started` (`hrtime(true)`).
     *
     * @param int $started
     * @return float
     */
    public static function since(int $started): float {
        return (hrtime(true) - $started) / 1_000_000;
    }

    /**
     * Uma linha só (o Cypher das Queries é multilinha): a mesma consulta agrupa igual no Grafana.
     *
     * @param string $statement
     * @return string
     */
    private static function normalize(string $statement): string {
        return mb_substr(trim((string)preg_replace('/\s+/', ' ', $statement)), 0, self::MAX_STATEMENT_LENGTH);
    }
}
