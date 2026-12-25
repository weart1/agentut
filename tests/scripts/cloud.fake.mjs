#!/usr/bin/env node
// A small cloud for the tests of the release scripts: remembers what it was told in a file and answers like the command line of AWS.
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const dir = process.env.FAKE_CLOUD; const file = join(dir, 'state.json'); const [service, command, ...rest] = process.argv.slice(2);
// Several calls come at once, and each one waits for its turn.
for (;;) { try { mkdirSync(`${file}.lock`); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } } process.on('exit', () => rmdirSync(`${file}.lock`));
const st = JSON.parse(readFileSync(file, 'utf8'));
const flag = (n) => { const i = rest.indexOf(`--${n}`); return i < 0 ? undefined : rest[i + 1]; }; const bad = (m) => { console.error(m); process.exit(254); }; const end = (x) => { writeFileSync(file, JSON.stringify(st)); if (x) console.log(JSON.stringify(x)); process.exit(0); };
if (service === 's3') { const [from, to] = rest.filter((x, i) => !x.startsWith('--') && rest[i - 1] !== '--region' && x !== undefined).slice(-2); const at = (u) => join(dir, 's3', u.slice(5)); if (to === '-') { if (!existsSync(at(from))) bad('404'); process.stdout.write(readFileSync(at(from))); process.exit(0); } mkdirSync(dirname(at(to)), { recursive: true }); copyFileSync(from, at(to)); process.exit(0); }
const i = JSON.parse(flag('cli-input-json')); st.calls.push(`${service} ${command}`); const svc = (n) => st.services[n]; const percent = (arn) => Math.max(...Object.values(st.rules).map((r) => r.groups.find((g) => g.TargetGroupArn === arn)?.Weight ?? 0));
const mine = () => st.refreshes.filter((r) => (r.group ?? 'w') === i.AutoScalingGroupName);
const answers = {
  'kms sign': () => ({ Signature: sign(null, Buffer.from(i.Message, 'base64'), createPrivateKey(st.key)).toString('base64') }),
  'kms verify': () => (verify(null, Buffer.from(i.Message, 'base64'), createPublicKey(createPrivateKey(st.key)), Buffer.from(i.Signature, 'base64')) ? { SignatureValid: true } : bad('KMSInvalidSignatureException')),
  'ecs describe-task-definition': () => { const t = st.tasks[i.taskDefinition] ?? Object.values(st.tasks).filter((x) => x.family === i.taskDefinition).at(-1); return { taskDefinition: { ...t, revision: 1, status: 'ACTIVE', volumes: [], registeredBy: 'x' } }; },
  'ecs register-task-definition': () => { if ('revision' in i || 'status' in i) bad('Unknown parameter'); const arn = `${i.family}:${Object.keys(st.tasks).length + 1}`; st.tasks[arn] = { ...i, taskDefinitionArn: arn }; return { taskDefinition: st.tasks[arn] }; },
  'ecs run-task': () => { st.ran = i.taskDefinition; return { tasks: [{ taskArn: 'task-1' }] }; },
  'ecs describe-tasks': () => ({ tasks: [{ lastStatus: 'STOPPED', containers: [{ name: 'main', exitCode: st.migrate_exit ?? 0 }] }] }),
  'ecs describe-services': () => ({ services: i.services.map((n) => ({ serviceName: n, ...svc(n), runningCount: svc(n).desiredCount, deployments: [{ rolloutState: st.broken_image && st.tasks[svc(n).taskDefinition].containerDefinitions[0].image.includes(st.broken_image) ? 'FAILED' : 'COMPLETED' }] })) }),
  'ecs update-service': () => { const x = svc(i.service); if (i.desiredCount !== undefined) x.desiredCount = i.desiredCount; if (i.taskDefinition) x.taskDefinition = i.taskDefinition; return {}; },
  'elbv2 describe-load-balancers': () => ({ LoadBalancers: [{ LoadBalancerArn: 'lb', LoadBalancerName: 'agentut-site' }, { LoadBalancerArn: 'foreign', LoadBalancerName: 'somebody' }] }),
  'elbv2 describe-listeners': () => (i.LoadBalancerArn === 'lb' ? { Listeners: [{ ListenerArn: 'l' }] } : bad('looks at a foreign balancer')),
  'elbv2 describe-rules': () => ({ Rules: [{ RuleArn: 'default', IsDefault: true }, ...Object.entries(st.rules).map(([k, r]) => ({ RuleArn: k, IsDefault: false, Actions: [{ Type: 'forward', ForwardConfig: { TargetGroups: r.groups } }] }))] }),
  'elbv2 describe-tags': () => ({ TagDescriptions: i.ResourceArns.map((a) => ({ ResourceArn: a, Tags: [{ Key: 'Service', Value: st.rules[a].service }] })) }),
  'elbv2 describe-target-groups': () => ({ TargetGroups: i.Names.map((n) => ({ TargetGroupName: n, TargetGroupArn: `tg/${n}` })) }),
  'elbv2 describe-target-health': () => ({ TargetHealthDescriptions: Array.from({ length: svc(i.TargetGroupArn.slice(3)).desiredCount }, () => ({ TargetHealth: { State: 'healthy' } })) }),
  'elbv2 modify-rule': () => { const f = i.Actions[0].ForwardConfig; for (const g of f.TargetGroups) if (g.Weight > 0 && svc(g.TargetGroupArn.slice(3)).desiredCount < 1) bad(`${g.TargetGroupArn} gets people but has no copies`); st.rules[i.RuleArn].groups = f.TargetGroups; st.rules[i.RuleArn].sticky = f.TargetGroupStickinessConfig.Enabled; st.history.push(`${st.rules[i.RuleArn].service} ${f.TargetGroups.map((g) => `${g.TargetGroupArn.split('-').at(-1)}=${g.Weight}`).join(' ')}`); return {}; },
  'cloudwatch describe-alarms': () => ({ MetricAlarms: i.AlarmNames.map((n) => ({ AlarmName: n, StateValue: (st.alarm && n === st.alarm.name && (st.alarm.percent === undefined || percent(`tg/${n.replace(/-(errors|slow)$/, '')}`) >= st.alarm.percent) && (st.alarm.after === undefined || st.refreshes.at(-1)?.PercentageComplete >= st.alarm.after)) ? 'ALARM' : 'OK' })) }),
  'application-autoscaling register-scalable-target': () => { svc(i.ResourceId.split('/').at(-1)).min = i.MinCapacity; return {}; },
  'application-autoscaling describe-scalable-targets': () => ({ ScalableTargets: [{ MinCapacity: svc(i.ResourceIds[0].split('/').at(-1)).min }] }),
  'ssm get-parameter': () => ({ Parameter: { Value: i.Name === '/w/release' ? st.release : st.own[i.Name] } }), 'ssm put-parameter': () => { if (i.Name === '/w/release') st.release = i.Value; else st.own[i.Name] = i.Value; return {}; },
  'autoscaling start-instance-refresh': () => { if (mine().at(-1)?.Status === 'InProgress') bad('InstanceRefreshInProgress'); const id = `r${st.refreshes.length}`; st.refreshes.push({ InstanceRefreshId: id, Status: 'InProgress', PercentageComplete: 0, steps: i.Preferences.CheckpointPercentages, release: JSON.parse(i.AutoScalingGroupName === 'w' ? st.release : st.own[`/${i.AutoScalingGroupName}/release`]).key, ...(i.AutoScalingGroupName === 'w' ? {} : { group: i.AutoScalingGroupName }) }); return { InstanceRefreshId: id }; },
  'autoscaling describe-instance-refreshes': () => { const r = st.refreshes.find((x) => x.InstanceRefreshId === i.InstanceRefreshIds[0]); if (r.Status === 'InProgress') { r.PercentageComplete = Math.min(100, r.PercentageComplete + 25); if (r.PercentageComplete === 100) r.Status = 'Successful'; } return { InstanceRefreshes: [r] }; },
  'autoscaling cancel-instance-refresh': () => { mine().at(-1).Status = 'Cancelled'; return {}; },
};
const f = answers[`${service} ${command}`]; if (!f) bad(`The test cloud does not know ${service} ${command}`); end(f());
