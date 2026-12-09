// Teste de carga do DuckTail (k6). Rode com `make load-test scenario=smoke|load|stress|spike|soak`
// (scripts/load-test.sh): o k6 roda num container na rede da API e manda as métricas ao Prometheus, e o
// painel "DuckTail — Teste de carga (k6)" do Grafana mostra o teste e o servidor lado a lado.
//
// Só leitura: nenhuma jornada grava no grafo nem no Postgres (além dos tokens do login), então pode rodar
// contra o ambiente local sem sujar os dados. As consultas ficam em queries/*.graphql e são validadas
// contra o schema pela suíte Pest (tests/Feature/GraphQL/LoadTestQueriesTest.php).

import { group, sleep } from 'k6';
import exec from 'k6/execution';
import { SIGNED_IN_ENABLED, THINK_TIME, USER_EMAIL, USER_PASSWORD } from './lib/config.js';
import { clientIp, ensure, gql, login } from './lib/http.js';
import { buildOptions } from './lib/profiles.js';

const operation = (name) => ({ name, query: open(`./queries/${name}.graphql`) });

const Q = {
    Discover: operation('Discover'),
    Home: operation('Home'),
    Search: operation('Search'),
    SearchPlaces: operation('SearchPlaces'),
    PlaceDetail: operation('PlaceDetail'),
    LocationPage: operation('LocationPage'),
    NearbyPlaces: operation('NearbyPlaces'),
    Me: operation('Me'),
    Recommendations: operation('Recommendations'),
    PlaceForUser: operation('PlaceForUser'),
};

export const options = buildOptions();

/**
 * Uma vez, antes dos VUs: ids reais do grafo (o teste roda contra qualquer grafo: o de exemplo do
 * seeder ou o importado do Wikidata) e a conferência das credenciais da jornada com sessão.
 */
export function setup() {
    const client = { ip: clientIp(0) };
    const { data } = gql(Q.Discover, {}, client);

    ensure(data !== null, 'A API não respondeu ao Discover. Ela está no ar? (make up)');

    const cities = data.locations.filter((l) => l.places.edges.length > 0);
    const places = cities.flatMap((l) => l.places.edges.map((e) => e.node));

    ensure(places.length > 0, 'O grafo não tem lugares em nenhuma cidade. Rode `make db-seed` ou `make graph-import`.');

    if (SIGNED_IN_ENABLED) {
        ensure(login(USER_EMAIL, USER_PASSWORD, client.ip) !== null,
            `Login de ${USER_EMAIL} falhou. Confira LOAD_USER_EMAIL/LOAD_USER_PASSWORD (ou rode make db-seed com SEED_DEMO_USERS=true).`);
    }

    return {
        places: places.map((p) => ({ id: p.id, lat: p.latitude, lng: p.longitude })),
        cities: cities.map((l) => l.id),
        categories: data.categories.map((c) => c.id),
        // Termos de busca tirados dos nomes reais: a primeira palavra com 4+ letras de cada lugar.
        terms: [...new Set(places
            .map((p) => p.name.split(/\s+/).find((word) => word.length >= 4))
            .filter(Boolean)
            .map((word) => word.toLowerCase()))],
    };
}

/**
 * Visitante anônimo: home → digita na busca → resultado → página do lugar → cidade → perto dali.
 *
 * @param {object} data retorno do setup()
 */
export function browsing(data) {
    const client = { ip: clientIp(exec.vu.idInTest) };
    const place = pick(data.places);
    const term = pick(data.terms) || 'igreja';

    group('home', () => {
        gql(Q.Home, {}, client);
    });
    think();

    group('search', () => {
        // Sugestões enquanto digita: 3, 4 e 5 letras.
        for (const size of [3, 4, 5]) {
            gql(Q.Search, { term: term.slice(0, size) }, client);
            sleep(0.2);
        }

        gql(Q.SearchPlaces, { term, first: 20 }, client);
    });
    think();

    group('place', () => {
        gql(Q.PlaceDetail, { id: place.id }, client);
    });
    think();

    group('location', () => {
        const categoryId = Math.random() < 0.5 ? pick(data.categories) : null;

        gql(Q.LocationPage, { id: pick(data.cities), categoryId }, client);
    });
    think();

    group('nearby', () => {
        gql(Q.NearbyPlaces, { lat: place.lat, lng: place.lng }, client);
    });
    think();
}

// Token por VU (cada VU é um navegador com a própria sessão e o próprio IP).
let token = null;

/**
 * Usuário com sessão: perfil → recomendações → lugar (com a parte da sessão). Login uma vez por VU; um
 * 401 (access token vencido, 15 min) faz login de novo na iteração seguinte.
 *
 * @param {object} data retorno do setup()
 */
export function signedIn(data) {
    const ip = clientIp(exec.vu.idInTest);

    if (token === null) {
        token = login(USER_EMAIL, USER_PASSWORD, ip);

        if (token === null) {
            sleep(5);

            return;
        }
    }

    const client = { ip, token };
    const place = pick(data.places);
    const responses = [];

    group('me', () => {
        responses.push(gql(Q.Me, {}, client));
    });
    think();

    group('recommendations', () => {
        responses.push(gql(Q.Recommendations, {}, client));
    });
    think();

    group('place', () => {
        responses.push(gql(Q.PlaceDetail, { id: place.id }, client));
        responses.push(gql(Q.PlaceForUser, { id: place.id }, client));
    });
    think();

    if (responses.some((r) => r.status === 401)) {
        token = null;
    }
}

function pick(list) {
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function think() {
    if (THINK_TIME > 0) {
        sleep(THINK_TIME * (0.5 + Math.random()));
    }
}
