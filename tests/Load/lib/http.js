import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter } from 'k6/metrics';
import { BASE_URL } from './config.js';

// Respostas 200 com `errors` no corpo do GraphQL: o `http_req_failed` não as conta (o status é 200).
export const graphqlErrors = new Counter('graphql_errors');

/**
 * IP de cliente simulado por usuário virtual, enviado em `X-Forwarded-For`.
 *
 * A API só aceita esse header de rede privada (`TRUSTED_PROXIES`), e o k6 roda na rede Docker da API, no
 * mesmo papel do Nginx Proxy Manager em produção. Sem isso, todos os VUs sairiam do mesmo IP e o teste
 * mediria o rate limit por IP (`graphql`: 1.200/min; `login`: 20/min), não a API. Faixa 198.18.0.0/15:
 * reservada para testes de desempenho (RFC 2544), nunca é um cliente real.
 *
 * @param {number} id número do VU (1…); 0 é o setup()
 * @returns {string}
 */
export function clientIp(id) {
    if (id === 0) {
        return '198.19.255.254';
    }

    return `198.18.${(id >> 8) & 255}.${id & 255}`;
}

/**
 * POST /graphql com o nome da operação como tag (`name`): o Grafana separa latência e erro por operação.
 *
 * @param {{name: string, query: string}} operation
 * @param {object} variables
 * @param {{ip: string, token?: string}} client
 * @returns {{status: number, data: object|null}}
 */
export function gql(operation, variables, client) {
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Forwarded-For': client.ip,
    };

    if (client.token) {
        headers.Authorization = `Bearer ${client.token}`;
    }

    const response = http.post(
        `${BASE_URL}/graphql`,
        JSON.stringify({ query: operation.query, variables, operationName: operation.name }),
        { headers, tags: { name: operation.name } },
    );

    let body = null;

    try {
        body = response.json();
    } catch (_) {
        body = null;
    }

    const hasErrors = !!(body && body.errors && body.errors.length);

    if (hasErrors) {
        graphqlErrors.add(1, { name: operation.name });
    }

    check(response, {
        [`${operation.name}: status 200`]: (r) => r.status === 200,
        [`${operation.name}: sem errors`]: () => body !== null && !hasErrors,
    }, { name: operation.name });

    return { status: response.status, data: body && body.data ? body.data : null };
}

/**
 * POST /api/auth/login: o access token da sessão.
 *
 * @param {string} email
 * @param {string} password
 * @param {string} ip
 * @returns {string|null}
 */
export function login(email, password, ip) {
    const response = http.post(
        `${BASE_URL}/api/auth/login`,
        JSON.stringify({ email, password }),
        {
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Forwarded-For': ip },
            tags: { name: 'Login' },
        },
    );

    const ok = check(response, { 'Login: status 200': (r) => r.status === 200 }, { name: 'Login' });

    return ok ? response.json('data.access_token') : null;
}

/**
 * Pré-condição do teste: aborta com uma mensagem que diz o que fazer.
 *
 * @param {boolean} condition
 * @param {string} message
 */
export function ensure(condition, message) {
    if (!condition) {
        fail(message);
    }
}
