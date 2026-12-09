import { DURATION, SCENARIO, SIGNED_IN_ENABLED, VUS } from './config.js';

// Perfis de carga. Cada um tem dois cenários do k6 rodando juntos: `browsing` (visitante anônimo, ~80%
// dos usuários) e `signed_in` (sessão aberta, ~20%). O pico de VUs (`peak`) é ajustável por VUS=…, o
// patamar por DURATION=….
//
//   smoke   poucos usuários por 1 min: o script e a API funcionam? Rode antes de qualquer outro.
//   load    carga esperada: sobe, mantém, desce. Os limites (thresholds) são o critério de aprovação.
//   stress  degraus acima do esperado até achar o ponto em que a latência ou os erros disparam.
//   spike   salto brusco de usuários e volta: a API se recupera sozinha?
//   soak    carga moderada por muito tempo: vazamento de memória, conexões, disco de log.
const PROFILES = {
    smoke: {
        peak: 3,
        stages: (peak) => [{ duration: DURATION || '1m', target: peak }],
        constant: true,
        thresholds: {
            http_req_failed: ['rate<0.01'],
            http_req_duration: ['p(95)<1000'],
            checks: ['rate>0.99'],
        },
    },
    load: {
        peak: 30,
        stages: (peak) => [
            { duration: '1m', target: peak },
            { duration: DURATION || '5m', target: peak },
            { duration: '1m', target: 0 },
        ],
        thresholds: {
            http_req_failed: ['rate<0.01'],
            http_req_duration: ['p(95)<800', 'p(99)<2000'],
            'http_req_duration{name:PlaceDetail}': ['p(95)<1000'],
            checks: ['rate>0.99'],
        },
    },
    stress: {
        peak: 150,
        stages: (peak) => [
            { duration: '2m', target: Math.round(peak / 3) },
            { duration: '2m', target: Math.round(peak / 3) },
            { duration: '2m', target: Math.round((2 * peak) / 3) },
            { duration: '2m', target: Math.round((2 * peak) / 3) },
            { duration: '2m', target: peak },
            { duration: DURATION || '2m', target: peak },
            { duration: '1m', target: 0 },
        ],
        // Exploratório: só falha se a API passar a errar muito; a latência é para ler no Grafana.
        thresholds: {
            http_req_failed: ['rate<0.05'],
        },
    },
    spike: {
        peak: 150,
        stages: (peak) => [
            { duration: '30s', target: Math.max(1, Math.round(peak / 30)) },
            { duration: '10s', target: peak },
            { duration: DURATION || '1m', target: peak },
            { duration: '10s', target: Math.max(1, Math.round(peak / 30)) },
            { duration: '1m', target: Math.max(1, Math.round(peak / 30)) },
            { duration: '10s', target: 0 },
        ],
        thresholds: {
            http_req_failed: ['rate<0.05'],
        },
    },
    soak: {
        peak: 20,
        stages: (peak) => [
            { duration: '2m', target: peak },
            { duration: DURATION || '30m', target: peak },
            { duration: '2m', target: 0 },
        ],
        thresholds: {
            http_req_failed: ['rate<0.01'],
            http_req_duration: ['p(95)<800'],
            checks: ['rate>0.99'],
        },
    },
};

/**
 * `options` do k6 para o perfil escolhido em SCENARIO.
 *
 * @returns {object}
 */
export function buildOptions() {
    const profile = PROFILES[SCENARIO];

    if (!profile) {
        throw new Error(`SCENARIO desconhecido: "${SCENARIO}". Use: ${Object.keys(PROFILES).join(', ')}.`);
    }

    const peak = VUS || profile.peak;
    const signedPeak = SIGNED_IN_ENABLED ? Math.max(1, Math.round(peak * 0.2)) : 0;
    const browsingPeak = Math.max(1, peak - signedPeak);
    const scenarios = {
        browsing: scenarioFor(profile, browsingPeak, 'browsing'),
    };

    if (signedPeak > 0) {
        scenarios.signed_in = scenarioFor(profile, signedPeak, 'signedIn');
    }

    return {
        scenarios,
        thresholds: profile.thresholds,
        // O `setup()` só lê o grafo; 1 min cobre uma API fria.
        setupTimeout: '60s',
        summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
        userAgent: 'DuckTailLoadTest/1.0 (k6)',
    };
}

/**
 * @param {object} profile
 * @param {number} peak
 * @param {string} exec
 * @returns {object}
 */
function scenarioFor(profile, peak, exec) {
    if (profile.constant) {
        return { executor: 'constant-vus', vus: peak, duration: profile.stages(peak)[0].duration, exec };
    }

    return {
        executor: 'ramping-vus',
        startVUs: 0,
        stages: profile.stages(peak),
        gracefulRampDown: '10s',
        exec,
    };
}
