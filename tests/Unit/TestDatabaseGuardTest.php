<?php

use Illuminate\Support\Facades\DB;

/*
| Os testes nunca falam com o banco de desenvolvimento, nem por uma conexão aberta durante o boot (um
| `DB::listen()` num provider abria a conexão antes de `TestCase` trocar o nome, e o `RefreshDatabase` apagou
| o banco de desenvolvimento). Fica em Unit, sem `RefreshDatabase`: se a trava falhar, nada é apagado.
*/

it('talks only to the _testing database, even through a connection opened while the app booted', function () {
    expect(DB::connection()->getDatabaseName())->toEndWith('_testing')
        ->and(DB::scalar('SELECT current_database()'))->toEndWith('_testing');
});
