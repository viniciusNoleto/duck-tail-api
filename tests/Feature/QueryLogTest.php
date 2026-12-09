<?php

use App\Models\User;
use Database\Seeders\GraphSeeder;
use Illuminate\Support\Facades\Log;
use Monolog\Handler\NullHandler;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;

/*
| Log de consultas (`App\Base\Observability\QueryLog`, canal `queries`): o que a linha "Consultas" do painel "DuckTail — API"
| do Grafana mostra. A suíte roda com QUERY_LOG=false (phpunit.xml); aqui ele é ligado.
*/

/**
 * Liga o log de consultas num canal em memória (nada vai para storage/logs) e devolve o handler.
 *
 * @param float $min_ms
 * @return TestHandler
 */
function captureQueryLog(float $min_ms = 0): TestHandler {
    config([
        'logging.query_log' => ['enabled' => true, 'min_ms' => $min_ms],
        'logging.channels.queries' => ['driver' => 'monolog', 'handler' => NullHandler::class],
    ]);
    Log::forgetChannel('queries');

    $handler = new TestHandler;
    Log::channel('queries')->getLogger()->pushHandler($handler);

    return $handler;
}

/**
 * @param TestHandler $handler
 * @param string $database
 * @return list<LogRecord>
 */
function queryRecords(TestHandler $handler, string $database): array {
    return array_values(array_filter($handler->getRecords(), fn(LogRecord $r) => $r->message === 'db.query' && $r->context['db'] === $database));
}

beforeEach(fn() => $this->seed(GraphSeeder::class));

it('logs each Cypher and SQL statement of a request on one line, with its time and the request id', function () {
    $user = User::factory()->create();
    $token = accessToken($user);
    // Depois de criar o usuário: o `UserObserver` grava o nó `User` (Cypher fora de requisição).
    $handler = captureQueryLog();

    $response = graphql('{ me { id } place(id: "' . seed_id('seed-igreja-sao-francisco-ouro-preto') . '") { name related { reason } } }', [], $token)
        ->assertOk();

    $cypher = queryRecords($handler, 'neo4j');
    $sql = queryRecords($handler, 'postgres');

    expect($cypher)->not->toBeEmpty()
        ->and($sql)->not->toBeEmpty()
        ->and($cypher[0]->level->getName())->toBe('DEBUG')
        ->and(array_keys($cypher[0]->context))->toBe(['db', 'statement', 'time_ms'])
        ->and($cypher[0]->context['time_ms'])->toBeFloat()->toBeGreaterThanOrEqual(0)
        ->and(array_column(array_map(fn(LogRecord $r) => $r->context, $cypher), 'statement'))->each->not->toMatch('/\s{2,}|\n/')
        ->and(array_values(array_unique(array_map(fn(LogRecord $r) => $r->extra['request_id'] ?? null, [...$cypher, ...$sql]))))->toBe([$response->headers->get('X-Request-Id')])
        // O SQL da requisição: a busca do access token (pelo hash) no Postgres.
        ->and(collect($sql)->pluck('context.statement')->join(' '))->toContain('select');
});

it('never logs the parameters: the e-mail and password of a login stay out', function () {
    $user = User::factory()->create(['email' => 'segredo@ducktail.test']);
    $handler = captureQueryLog();

    $this->postJson('/api/auth/login', ['email' => 'segredo@ducktail.test', 'password' => 'secret123'])->assertOk();

    $logged = json_encode(array_map(fn(LogRecord $r) => $r->toArray(), $handler->getRecords()));

    expect(queryRecords($handler, 'postgres'))->not->toBeEmpty()
        ->and($logged)->not->toContain('segredo@ducktail.test')
        ->and($logged)->not->toContain((string)$user->password);
});

it('logs only the statements that take at least QUERY_LOG_MIN_MS', function () {
    $handler = captureQueryLog(min_ms: 60_000);

    graphql('{ categories(limit: 3) { id } }')->assertOk();

    expect($handler->getRecords())->toBe([]);
});

it('logs nothing when QUERY_LOG is off', function () {
    $handler = captureQueryLog();
    config(['logging.query_log.enabled' => false]);

    graphql('{ categories(limit: 3) { id } }')->assertOk();

    expect($handler->getRecords())->toBe([]);
});

it('cuts a huge statement so one batch import does not flood the log', function () {
    $handler = captureQueryLog();

    graph()->read('RETURN 1 AS ok /* ' . str_repeat('x', 5000) . ' */');

    expect(mb_strlen(queryRecords($handler, 'neo4j')[0]->context['statement']))->toBe(2000);
});
