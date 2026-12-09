// Configuração do teste de carga, toda por variável de ambiente (scripts/load-test.sh repassa do Makefile).

export const BASE_URL = (__ENV.LOAD_BASE_URL || 'http://duck-tail-api-nginx').replace(/\/+$/, '');

// smoke | load | stress | spike | soak (lib/profiles.js)
export const SCENARIO = (__ENV.SCENARIO || 'smoke').toLowerCase();

// Conta usada pela jornada com sessão (padrão: a demo do DemoUsersSeeder). Sem senha, só roda a anônima.
export const USER_EMAIL = __ENV.LOAD_USER_EMAIL || '';
export const USER_PASSWORD = __ENV.LOAD_USER_PASSWORD || '';
export const SIGNED_IN_ENABLED = USER_EMAIL !== '' && USER_PASSWORD !== '';

// Ajustes opcionais do perfil: pico de usuários virtuais e duração do patamar (ex.: VUS=60 DURATION=10m).
export const VUS = __ENV.VUS ? parseInt(__ENV.VUS, 10) : null;
export const DURATION = __ENV.DURATION || null;

// Pausa entre páginas (segundos), como uma pessoa navegando. THINK_TIME=0 vira martelo.
export const THINK_TIME = __ENV.THINK_TIME !== undefined ? parseFloat(__ENV.THINK_TIME) : 1;
