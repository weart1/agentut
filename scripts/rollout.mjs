#!/usr/bin/env node
// Moves people to a new version: 5%, 25%, everybody. An alarm or a wrong answer on the way brings the old version back.
//   node scripts/rollout.mjs <migrate|workers|api|sites|all> <version> [--settings rollout.json]
//   node scripts/rollout.mjs back <workers|api|sites|all>          the previous version again, in one step
//   … workers <version> --only <company>     machines that were just added for one company (variable "dedicated" of Terraform)
// The order matters: the database first (it always fits the previous version too), then those who do jobs, then the API,
// then the pages. Each part takes less than an hour, so the pipeline runs them one after another with fresh rights.
import { client, option, pause, say, settings, signed } from './cloud.mjs';

const [what, arg] = process.argv.slice(2); const s = settings(option('settings')); const cloud = client(s.region); const GROUPS = { api: ['agentut-console-api', 'agentut-api'], sites: ['agentut-admin', 'agentut-web'] };
// The test copy looks for a tenth of the time: ROLLOUT_WATCH=0.1.
const WATCH = Number(process.env.ROLLOUT_WATCH ?? 1); const STEPS = [[5, 10], [25, 15], [100, 10]]; const other = (c) => (c === 'blue' ? 'green' : 'blue');
/** Waits for all of them also when one fails: nobody may still be working while the way back is walked. */
const together = async (list) => { const bad = (await Promise.allSettled(list)).find((r) => r.status === 'rejected'); if (bad) throw bad.reason; };
const until = async (name, minutes, look) => { for (let i = 0; i < minutes * 6; i++) { const r = await look(); if (r) return r; await pause(10); } throw new Error(`${name}: not ready after ${minutes} minutes`); };
const image = (list, name) => `${s.images[name]}@${list.images[name]}`;

/** The newest task of this name with another image. Terraform writes a new task when a setting or an address of a secret changes, so the next release brings it to people. */
async function next(family, img) {
  const t = (await cloud('ecs', 'describe-task-definition', { taskDefinition: family })).taskDefinition;
  const keep = ['family', 'taskRoleArn', 'executionRoleArn', 'networkMode', 'volumes', 'placementConstraints', 'requiresCompatibilities', 'cpu', 'memory', 'runtimePlatform', 'ephemeralStorage'];
  const input = Object.fromEntries(keep.filter((k) => t[k] !== undefined && !(Array.isArray(t[k]) && !t[k].length)).map((k) => [k, t[k]])); input.containerDefinitions = t.containerDefinitions.map((c) => (c.name === 'main' ? { ...c, image: img } : c));
  return (await cloud('ecs', 'register-task-definition', input)).taskDefinition.taskDefinitionArn;
}

async function migrate(list) {
  const task = await next(s.migrate.family, image(list, 'api')); const r = await cloud('ecs', 'run-task', { cluster: s.cluster, taskDefinition: task, launchType: 'FARGATE', count: 1, networkConfiguration: { awsvpcConfiguration: { subnets: s.migrate.subnets, securityGroups: [s.migrate.group], assignPublicIp: 'DISABLED' } } });
  if (!r.tasks?.length) throw new Error(`The task did not start: ${JSON.stringify(r.failures)}`); const id = r.tasks[0].taskArn;
  const done = await until('Change of the database', 30, async () => { const t = (await cloud('ecs', 'describe-tasks', { cluster: s.cluster, tasks: [id] })).tasks[0]; return t.lastStatus === 'STOPPED' && t; });
  const code = done.containers?.find((c) => c.name === 'main')?.exitCode; if (code !== 0) throw new Error(`The database was not changed (${code ?? done.stoppedReason}), see the log /agentut/migrate`); say('The database is ready for the new version');
}

/** Which rules of the balancers belong to a service and which colour is open now. */
async function doors(names) {
  const rules = []; const balancers = (await cloud('elbv2', 'describe-load-balancers')).LoadBalancers.filter((b) => b.LoadBalancerName.startsWith('agentut'));
  for (const b of balancers) for (const l of (await cloud('elbv2', 'describe-listeners', { LoadBalancerArn: b.LoadBalancerArn })).Listeners) rules.push(...(await cloud('elbv2', 'describe-rules', { ListenerArn: l.ListenerArn })).Rules.filter((r) => !r.IsDefault));
  const tags = []; for (let i = 0; i < rules.length; i += 20) tags.push(...(await cloud('elbv2', 'describe-tags', { ResourceArns: rules.slice(i, i + 20).map((r) => r.RuleArn) })).TagDescriptions);
  const groups = (await cloud('elbv2', 'describe-target-groups', { Names: names.flatMap((n) => [`${n}-blue`, `${n}-green`]) })).TargetGroups;
  return names.map((name) => {
    const mine = rules.filter((r) => tags.find((t) => t.ResourceArn === r.RuleArn)?.Tags.some((t) => t.Key === 'Service' && t.Value === name)); if (!mine.length) throw new Error(`${name} has no rule in the balancers`);
    const arn = (c) => groups.find((g) => g.TargetGroupName === `${name}-${c}`).TargetGroupArn; const open = mine[0].Actions[0].ForwardConfig.TargetGroups.reduce((a, b) => (b.Weight > a.Weight ? b : a)).TargetGroupArn; const live = arn('blue') === open ? 'blue' : 'green';
    return { name, rules: mine.map((r) => r.RuleArn), live, idle: other(live), arn };
  });
}
const weigh = async (d, percent, to = d.idle) => { for (const r of d.rules) await cloud('elbv2', 'modify-rule', { RuleArn: r, Actions: [{ Type: 'forward', ForwardConfig: {
  TargetGroups: [{ TargetGroupArn: d.arn(to), Weight: percent }, { TargetGroupArn: d.arn(other(to)), Weight: 100 - percent }],
  // While both versions are open a person stays with one of them. At the end nobody may stay with the old one.
  TargetGroupStickinessConfig: percent === 100 ? { Enabled: false } : { Enabled: true, DurationSeconds: 3600 } } }] }); };
const service = async (d, c) => (await cloud('ecs', 'describe-services', { cluster: s.cluster, services: [`${d.name}-${c}`] })).services[0];
const limits = async (d, c, least) => { const id = { ServiceNamespace: 'ecs', ResourceId: `service/${s.cluster}/${d.name}-${c}`, ScalableDimension: 'ecs:service:DesiredCount' }; await cloud('application-autoscaling', 'register-scalable-target', { ...id, MinCapacity: least }); };
const least = async (d, c) => (await cloud('application-autoscaling', 'describe-scalable-targets', { ServiceNamespace: 'ecs', ResourceIds: [`service/${s.cluster}/${d.name}-${c}`] })).ScalableTargets[0].MinCapacity;

async function raise(d, task) {
  const now = await service(d, d.live); const count = Math.max(now.desiredCount, 2); d.least = Math.max(await least(d, d.live), 2); await cloud('ecs', 'update-service', { cluster: s.cluster, service: `${d.name}-${d.idle}`, desiredCount: count, ...(task ? { taskDefinition: task } : {}) }); await limits(d, d.idle, d.least);
  await until(`${d.name}, ${d.idle}`, 15, async () => {
    const x = await service(d, d.idle); if (x.deployments?.some((y) => y.rolloutState === 'FAILED')) throw new Error(`${d.name}: the new version does not start`); if (x.runningCount < count) return false;
    const h = (await cloud('elbv2', 'describe-target-health', { TargetGroupArn: d.arn(d.idle) })).TargetHealthDescriptions; return h.filter((y) => y.TargetHealth.State === 'healthy').length >= count;
  }); say(`${d.name}: ${count} copies of the ${d.idle} colour are ready`);
}
const lower = async (d, c) => { await limits(d, c, 0); await cloud('ecs', 'update-service', { cluster: s.cluster, service: `${d.name}-${c}`, desiredCount: 0 }); };
const loud = async (names) => (names.length ? (await cloud('cloudwatch', 'describe-alarms', { AlarmNames: names })).MetricAlarms.filter((a) => a.StateValue === 'ALARM').map((a) => a.AlarmName) : []);
/** Pages that a person opens first. Any error of the server is a reason to go back. */
async function visit() {
  for (const p of ['/', '/agents', '/api/v1/storefront', '/api/v1/agents?q=mail', '/robots.txt']) { const r = await fetch(s.site + p, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch((e) => ({ status: e.message })); if (typeof r.status !== 'number' || r.status >= 500) throw new Error(`${p} answers ${r.status}`); }
}

async function turn(group, list) {
  const all = await doors(GROUPS[group]); const old = await loud(all.flatMap((d) => [`${d.name}-${d.live}-errors`, `${d.name}-${d.live}-slow`])); if (old.length && !process.argv.includes('--anyway')) throw new Error(`Alarms sound already: ${old.join(', ')}. Add --anyway if the new version is the cure`);
  const back = async () => { for (const d of all) await weigh(d, 100, d.live); for (const d of all) await lower(d, d.idle); };
  try {
    await together(all.map(async (d) => raise(d, await next(d.name, image(list, s.services[d.name])))));
    for (const [percent, minutes] of STEPS) {
      for (const d of all) await weigh(d, percent); say(`${percent}% of people see ${list.version}`);
      for (let i = 0; i < minutes * 2 * WATCH; i++) { await pause(30); await visit(); const a = await loud(all.flatMap((d) => [`${d.name}-${d.idle}-errors`, `${d.name}-${d.idle}-slow`])); if (a.length) throw new Error(`Alarm at ${percent}%: ${a.join(', ')}`); }
    }
  } catch (e) { say(`${e.message}. Going back`); await back(); say('Everybody sees the previous version again'); throw e; }
  // The old colour keeps its task, so "back" needs two minutes and no build.
  for (const d of all) await lower(d, d.live); say(`${group}: everybody sees ${list.version}`);
}

// The common workers first, then the machines that belong to single companies. --only <company> touches just those.
const only = option('only'); const crews = () => { const all = [{ name: 'Workers', ...s.workers }, ...Object.entries(s.own ?? {}).map(([id, w]) => ({ name: `Machines of ${id}`, id, ...w }))]; if (!only) return all; const one = all.filter((w) => w.id === only); if (!one.length) throw new Error(`The company ${only} has no machines of its own`); return one; };
const refresh = (w, steps) => cloud('autoscaling', 'start-instance-refresh', { AutoScalingGroupName: w.group, Strategy: 'Rolling', Preferences: { MinHealthyPercentage: 100, MaxHealthyPercentage: 125, InstanceWarmup: 180, SkipMatching: false, ...(steps ? { CheckpointPercentages: [5, 25, 100], CheckpointDelay: Math.round(600 * WATCH) } : {}) } }).then((r) => r.InstanceRefreshId);
const state = async (w, id) => (await cloud('autoscaling', 'describe-instance-refreshes', { AutoScalingGroupName: w.group, InstanceRefreshIds: [id] })).InstanceRefreshes[0];
const write = (w, value) => cloud('ssm', 'put-parameter', { Name: w.parameter, Value: JSON.stringify(value), Type: 'String', Overwrite: true });
const written = async (w) => JSON.parse((await cloud('ssm', 'get-parameter', { Name: w.parameter })).Parameter.Value);
async function machines(w, value, steps) {
  const before = await written(w); await write(w, { ...value, before: before.key === 'none' ? null : before.key === value.key ? before.before ?? null : { key: before.key, sha256: before.sha256 } }); const id = await refresh(w, steps); let last = -1;
  const alarms = w.alarms ?? [];
  try { await until(w.name, 180, async () => { const r = await state(w, id); if (r.PercentageComplete !== last) { last = r.PercentageComplete; say(`${w.name}: ${last ?? 0}%`); } if (['Failed', 'Cancelled', 'RollbackFailed', 'RollbackSuccessful'].includes(r.Status)) throw new Error(`${w.name}: ${r.StatusReason ?? r.Status}`); const a = steps ? await loud(alarms) : []; if (a.length) throw new Error(`Alarm: ${a.join(', ')}`); return r.Status === 'Successful'; }); } catch (e) {
    if (!steps || !before || before.key === 'none') throw e; say(`${e.message}. Going back`); await cloud('autoscaling', 'cancel-instance-refresh', { AutoScalingGroupName: w.group }).catch(() => {});
    await until('The stop of the change', 30, async () => !['Pending', 'InProgress', 'Cancelling'].includes((await state(w, id)).Status)); await write(w, before); await machines(w, before, false); say(`${w.name}: the previous version again`); throw e;
  }
}
async function workers(list) { const all = crews(); const own = only ? all : all.slice(1); if (!only) await machines(all[0], list.worker, true); await together(own.map((w) => machines(w, list.worker, true))); say(`Workers have ${list.version}`); }
const PARTS = { migrate, workers, api: (l) => turn('api', l), sites: (l) => turn('sites', l) };
async function previous(part) {
  if (part === 'workers') { await together(crews().map(async (w) => { const now = await written(w); if (!now.before) { if (w.id) return say(`${w.name}: no previous build`); throw new Error('There is no previous build of the workers'); } await machines(w, now.before, false); })); return say('Workers have the previous version'); }
  const all = await doors(GROUPS[part]); await together(all.map((d) => raise(d))); for (const d of all) await weigh(d, 100); for (const d of all) await lower(d, d.live); say(`${part}: everybody sees the previous version`);
}
try {
  if (what === 'back') { for (const p of arg === 'all' ? ['sites', 'api', 'workers'] : [arg]) { if (!['workers', 'api', 'sites'].includes(p)) throw new Error('back workers, api, sites or all'); await previous(p); } } else {
    const parts = what === 'all' ? Object.keys(PARTS) : [what]; if (!parts.every((p) => PARTS[p])) throw new Error('migrate, workers, api, sites, all or back'); const list = await signed(cloud, s, arg); say(`${list.version}: the signature is right`); for (const p of parts) await PARTS[p](list);
  }
} catch (e) { console.error(`Stopped: ${e.message}`); process.exit(1); }
