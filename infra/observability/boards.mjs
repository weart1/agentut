#!/usr/bin/env node
// Writes the boards of Grafana. Change a board here and run the file: a board edited by hand is lost at the next start.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// One hue for one meaning on every board: blue is work, green is success, red is failure.
// Names of Grafana's own colours, because they change their shade with its light and dark theme.
const BLUE = 'blue'; const RED = 'red'; const AMBER = 'orange'; const PALE = 'super-light-blue'; const DEEP = 'purple';
const source = { type: 'prometheus', uid: 'prometheus' };
const target = (expr, legend, i = 0) => ({ datasource: source, expr, legendFormat: legend ?? '', refId: String.fromCharCode(65 + i) });
const goal = (value) => ({ thresholds: { mode: 'absolute', steps: [{ color: 'transparent', value: null }, { color: RED, value }] }, custom: { thresholdsStyle: { mode: 'line' } } });
const number = (title, expr, { unit = 'short', bad = 1, about = '', decimals } = {}) => ({ type: 'stat', title, description: about, w: 4, h: 4, targets: [target(expr)], fieldConfig: { defaults: { unit, decimals, noValue: 'No data', color: { mode: 'thresholds' }, thresholds: { mode: 'absolute', steps: [{ color: 'green', value: null }, ...(bad === null ? [] : [{ color: RED, value: bad }])] } }, overrides: [] }, options: { colorMode: 'value', graphMode: 'none', textMode: 'value', reduceOptions: { calcs: ['lastNotNull'] } } });
const lines = (title, list, { unit = 'short', limit, about = '', w = 12, colors = {} } = {}) => { const g = limit === undefined ? { thresholds: { mode: 'absolute', steps: [{ color: 'transparent', value: null }] }, custom: {} } : goal(limit); return { type: 'timeseries', title, description: about, w, h: 8, targets: list.map(([e, l], i) => target(e, l, i)), fieldConfig: { defaults: { unit, min: 0, noValue: 'No data', color: { mode: 'palette-classic' }, ...g, custom: { ...g.custom, lineWidth: 2, fillOpacity: 0, showPoints: 'never', spanNulls: 120_000 } }, overrides: Object.entries(colors).map(([n, c]) => ({ matcher: { id: 'byName', options: n }, properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: c } }] })) }, options: { legend: { displayMode: 'list', placement: 'bottom', showLegend: list.length > 1 || /\{\{/.test(list[0][1] ?? '') }, tooltip: { mode: 'multi', sort: 'desc' } } }; };
const table = (title, expr, names, { about = '', unit = 'short' } = {}) => ({ type: 'table', title, description: about, w: 12, h: 8, targets: [{ ...target(expr), format: 'table', instant: true }], transformations: [{ id: 'organize', options: { excludeByName: { Time: true }, renameByName: names } }], fieldConfig: { defaults: { unit, noValue: 'No data' }, overrides: [] }, options: { showHeader: true } });
const p = (q, metric, by = '', where = '') => `histogram_quantile(${q}, sum by (le${by ? `, ${by}` : ''}) (rate(${metric}_bucket${where}[$__rate_interval])))`;
const pulse = (n) => `max(agentut_pulse_${n})`;

const HTTP = 'http_server_request_duration_seconds'; const boards = {
  platform: ['Platform', 'Is everything all right for a person right now', [
    number('Errors of the API', `100 * sum(rate(${HTTP}_count{http_response_status_code=~"5.."}[5m])) / sum(rate(${HTTP}_count[5m])) or vector(0)`, { unit: 'percent', bad: 0.1, decimals: 2, about: 'The goal is 99.9% a month' }),
    number('Catalog, 95%', p(0.95, HTTP, '', '{http_route=~"/v1/(agents|storefront).*", http_request_method="GET"}'), { unit: 's', bad: 0.3, about: 'The goal is 300 ms' }),
    number('Start of an agent, 95%', p(0.95, 'agentut_run_start_delay_seconds'), { unit: 's', bad: 3, about: 'The goal is 3 s' }),
    number('Tasks in work', pulse('runs_active'), { bad: null }), number('Tasks that wait', pulse('runs_queued'), { bad: 50 }), number('Oldest job', pulse('jobs_oldest_seconds'), { unit: 's', bad: 300 }),
    lines('Requests', [[`sum(rate(${HTTP}_count{http_response_status_code!~"5.."}[$__rate_interval]))`, 'Answered'], [`sum(rate(${HTTP}_count{http_response_status_code=~"5.."}[$__rate_interval])) or vector(0)`, 'Errors']], { unit: 'reqps', colors: { Answered: BLUE, Errors: RED } }),
    lines('Time of an answer', [[p(0.5, HTTP), 'Half'], [p(0.95, HTTP), '95%'], [p(0.99, HTTP), '99%']], { unit: 's', limit: 0.3, colors: { Half: PALE, '95%': BLUE, '99%': DEEP }, about: 'The line is the goal for the catalog' }),
    table('Slowest methods, 95%', `topk(10, ${p(0.95, HTTP, 'http_request_method, http_route').replaceAll('$__rate_interval', '1h')})`, { http_request_method: 'Method', http_route: 'Address', Value: 'Time' }, { unit: 's' }),
    table('Methods with errors, last hour', `topk(10, round(sum by (http_request_method, http_route) (increase(${HTTP}_count{http_response_status_code=~"5.."}[1h]))) > 0)`, { http_request_method: 'Method', http_route: 'Address', Value: 'Errors' }),
  ]],
  tasks: ['Tasks of agents', 'How agents work and why they stop', [
    number('Tasks in work', pulse('runs_active'), { bad: null }), number('Tasks that wait', pulse('runs_queued'), { bad: 50 }), number('Approvals that wait', pulse('approvals_waiting'), { bad: null }),
    number('Broken by the platform', '100 * sum(rate(agentut_run_duration_seconds_count{fault="platform"}[1h])) / sum(rate(agentut_run_duration_seconds_count[1h])) or vector(0)', { unit: 'percent', bad: 5, decimals: 1 }), number('Late jobs', pulse('jobs_late'), { bad: 100 }), number('Jobs that gave up, day', pulse('jobs_failed_day'), { bad: 20 }),
    lines('Finished tasks', [['sum by (status) (rate(agentut_run_duration_seconds_count[$__rate_interval])) * 60', '{{status}}']], { unit: 'cpm', colors: { succeeded: BLUE, failed: RED, stopped: AMBER, cancelled: 'text' } }),
    lines('Start of an agent', [[p(0.5, 'agentut_run_start_delay_seconds'), 'Half'], [p(0.95, 'agentut_run_start_delay_seconds'), '95%']], { unit: 's', limit: 3, colors: { Half: PALE, '95%': BLUE } }),
    lines('Actions through the gateway', [['sum by (status) (rate(agentut_gateway_steps_total[$__rate_interval])) * 60', '{{status}}']], { unit: 'cpm', colors: { done: BLUE, failed: RED, blocked: AMBER } }),
    table('Actions, last hour', 'sort_desc(round(sum by (kind, status) (increase(agentut_gateway_steps_total[1h]))) > 0)', { kind: 'Action', status: 'Result', Value: 'Times' }),
    lines('Jobs of the platform', [['sum by (result) (rate(agentut_job_duration_seconds_count[$__rate_interval])) * 60', '{{result}}']], { unit: 'cpm', colors: { ok: BLUE, retry: AMBER, failed: RED } }),
    table('Slowest jobs, 95%', `topk(10, ${p(0.95, 'agentut_job_duration_seconds', 'kind').replaceAll('$__rate_interval', '1h')})`, { kind: 'Job', Value: 'Time' }, { unit: 's' }),
  ]],
  models: ['Models', 'Providers of models: speed, errors, cost', [
    number('Cost, last hour', 'sum(increase(agentut_model_cost_USD_total[1h]))', { unit: 'currencyUSD', bad: null, decimals: 2 }), number('Cost, day', 'sum(increase(agentut_model_cost_USD_total[1d]))', { unit: 'currencyUSD', bad: null, decimals: 2 }), number('Errors, last hour', '100 * sum(rate(agentut_model_duration_seconds_count{result="error"}[1h])) / sum(rate(agentut_model_duration_seconds_count[1h])) or vector(0)', { unit: 'percent', bad: 20, decimals: 1 }),
    lines('Time of an answer, 95%', [[p(0.95, 'agentut_model_duration_seconds', 'provider'), '{{provider}}']], { unit: 's' }), lines('Errors', [['sum by (provider) (rate(agentut_model_duration_seconds_count{result="error"}[$__rate_interval])) * 60', '{{provider}}']], { unit: 'cpm' }), lines('Cost in an hour', [['sum by (provider) (increase(agentut_model_cost_USD_total[1h]))', '{{provider}}']], { unit: 'currencyUSD' }),
  ]],
  trust: ['Money and security', 'Numbers that must stay at zero', [
    number('Ledger difference', `${pulse('ledger_difference_micros')} / 1e6`, { unit: 'currencyUSD', bad: 0.000001, decimals: 2 }), number('Differences with providers', pulse('money_mismatches')), number('Critical events', pulse('security_critical')), number('High events', pulse('security_high')), number('Journal waits', pulse('journal_waiting_seconds'), { unit: 's', bad: 600, about: 'How long new rows have not reached the security account' }), number('Payment events with errors, day', 'sum(increase(agentut_payment_events_total{result="error"}[1d])) or vector(0)'),
    lines('Security events in an hour', [['sum by (kind) (increase(agentut_security_events_total[1h]))', '{{kind}}']]), lines('Messages of payment providers in an hour', [['sum by (provider, type) (increase(agentut_payment_events_total[1h]))', '{{provider}} {{type}}']]),
  ]],
};
const out = join(import.meta.dirname, 'dashboards'); mkdirSync(out, { recursive: true });
for (const [id, [title, description, panels]] of Object.entries(boards)) {
  let x = 0; let y = 0; let row = 0; const placed = panels.map(({ w, h, ...q }, i) => { if (x + w > 24) { x = 0; y += row; row = 0; } const at = { x, y, w, h }; x += w; row = Math.max(row, h); return { id: i + 1, datasource: source, gridPos: at, ...q }; });
  writeFileSync(join(out, `${id}.json`), `${JSON.stringify({ uid: `agentut-${id}`, title: `Agentut: ${title}`, description, tags: ['agentut'], timezone: 'browser', schemaVersion: 41, version: 1, editable: false, refresh: '30s', time: { from: 'now-6h', to: 'now' }, panels: placed }, null, 1)}\n`);
}
