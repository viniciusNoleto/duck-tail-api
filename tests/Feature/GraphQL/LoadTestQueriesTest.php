<?php

use App\Models\User;
use Database\Seeders\GraphSeeder;
use GraphQL\Language\AST\OperationDefinitionNode;
use GraphQL\Language\Parser;
use GraphQL\Validator\DocumentValidator;
use Nuwave\Lighthouse\Schema\SchemaBuilder;

/*
| As consultas do teste de carga (`tests/Load/queries/*.graphql`, rodadas pelo k6 em `tests/Load/main.js`)
| acompanham o schema: um campo renomeado quebra aqui, no `make test`, e não no meio de um teste de carga
| (onde viraria só uma taxa de `errors` no Grafana).
*/

/**
 * @return array<string, string> nome da operação => documento
 */
function loadTestQueries(): array {
    $documents = [];

    foreach (glob(base_path('tests/Load/queries/*.graphql')) as $file) {
        $documents[basename($file, '.graphql')] = (string)file_get_contents($file);
    }

    return $documents;
}

it('has one named operation per file, named after the file, valid against the schema', function () {
    $schema = app(SchemaBuilder::class)->schema();
    $problems = [];

    expect(loadTestQueries())->not->toBeEmpty();

    foreach (loadTestQueries() as $name => $query) {
        $document = Parser::parse($query);
        $operations = array_values(array_filter(iterator_to_array($document->definitions), fn($d) => $d instanceof OperationDefinitionNode));

        if (count($operations) !== 1 || $operations[0]->name?->value !== $name) {
            $problems[] = "{$name}: precisa de exatamente uma operação chamada {$name}";
        }

        foreach (DocumentValidator::validate($schema, $document) as $error) {
            $problems[] = "{$name}: {$error->getMessage()}";
        }
    }

    expect($problems)->toBe([]);
});

it('loads in main.js exactly the operations that exist as files (static check of the script)', function () {
    preg_match_all("/operation\\('(\\w+)'\\)/", (string)file_get_contents(base_path('tests/Load/main.js')), $matches);

    expect($matches[1])->toEqualCanonicalizing(array_keys(loadTestQueries()));
});

it('runs every journey query against the sample graph without errors, with the ids the k6 setup would pick', function () {
    $this->seed(GraphSeeder::class);
    $queries = loadTestQueries();
    $token = accessToken(User::factory()->create());

    // O mesmo que o `setup()` do k6 faz: ids reais tirados do Discover.
    $discover = graphql($queries['Discover'])->assertOk()->assertJsonMissingPath('errors')->json('data');

    $cities = array_values(array_filter($discover['locations'], fn(array $l) => $l['places']['edges'] !== []));

    expect($cities)->not->toBeEmpty()
        ->and($discover['categories'])->not->toBeEmpty();

    $place = $cities[0]['places']['edges'][0]['node'];
    $variables = [
        'Home' => [],
        'Search' => ['term' => mb_substr(mb_strtolower($place['name']), 0, 4)],
        'SearchPlaces' => ['term' => mb_strtolower(explode(' ', $place['name'])[0]), 'first' => 20],
        'PlaceDetail' => ['id' => $place['id']],
        'LocationPage' => ['id' => $cities[0]['id'], 'categoryId' => $discover['categories'][0]['id']],
        'NearbyPlaces' => ['lat' => $place['latitude'], 'lng' => $place['longitude']],
        'Me' => [],
        'Recommendations' => [],
        'PlaceForUser' => ['id' => $place['id']],
    ];

    expect(array_keys($variables))->toEqualCanonicalizing(array_values(array_diff(array_keys($queries), ['Discover'])));

    foreach ($variables as $name => $vars) {
        $response = graphql($queries[$name], $vars, $token)->assertOk();

        expect($response->json('errors'))->toBeNull("{$name} respondeu com errors")
            ->and($response->json('data'))->not->toBeNull();
    }
});
