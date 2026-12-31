const test = require('node:test');
const assert = require('node:assert/strict');
const { AuthoritativeSimulation } = require('../.test-dist/simulation.js');

function started(continues = 0) {
  const sim = new AuthoritativeSimulation('TEST01', continues);
  sim.addPlayer(0, 'A');
  sim.reserveCharacter(0, 'alex');
  sim.setReady(0, true);
  assert.equal(sim.start(), true);
  return sim;
}

test('hurt cancels an active attack and queued actions', () => {
  const sim = started(0);
  const rt = sim.players.get(0);
  rt.attack = { kind: 'punch', tick: 4, hitEnemyIds: new Set() };
  rt.queuedPunch = rt.queuedKick = rt.queuedJump = true;
  sim.damagePlayer(0, 1);
  assert.equal(sim.state.players[0].state, 'hurt');
  assert.equal(rt.attack, undefined);
  assert.equal(rt.queuedPunch, false);
  assert.equal(rt.queuedKick, false);
  assert.equal(rt.queuedJump, false);
});

test('KO cancels an active attack when no continues remain', () => {
  const sim = started(0);
  const rt = sim.players.get(0);
  rt.attack = { kind: 'punch', tick: 4, hitEnemyIds: new Set() };
  sim.damagePlayer(0, 999);
  assert.equal(sim.state.players[0].state, 'ko');
  assert.equal(rt.attack, undefined);
});

test('continue path enters down and cannot retain an attack', () => {
  const sim = started(1);
  const rt = sim.players.get(0);
  rt.attack = { kind: 'kick', tick: 4, hitEnemyIds: new Set() };
  sim.damagePlayer(0, 999);
  assert.equal(sim.state.players[0].state, 'down');
  assert.equal(sim.state.players[0].continues, 0);
  assert.equal(rt.attack, undefined);
  for (let i = 0; i < 31; i++) sim.tick();
  assert.ok(['getup', 'idle'].includes(sim.state.players[0].state));
});

function duel() {
  const sim = started(0);
  const p = sim.state.players[0];
  sim.spawnEnemy('thug', p.x + 80, p.y);
  const enemy = sim.state.enemies[0];
  enemy.state = 'idle';
  return { sim, p, enemy };
}

test('enemy hits only after a visible windup, and can be dodged', () => {
  const { sim, p } = duel();
  sim.players.get(0).invulnTicks = 0;
  for (let i = 0; i < 35; i++) sim.tick();
  assert.equal(p.health, 100);
  assert.equal(sim.state.enemies[0].state, 'windup');
  p.y -= 70;
  for (let i = 0; i < 12; i++) sim.tick();
  assert.equal(p.health, 100);
});

test('a hit stuns the enemy and the third one knocks it down', () => {
  const { sim, enemy } = duel();
  enemy.health = 200;
  const rt = sim.players.get(0);
  const punch = () => { rt.queuedPunch = true; for (let i = 0; i < 14; i++) sim.tick(); };
  rt.queuedPunch = true;
  for (let i = 0; i < 6; i++) sim.tick();
  assert.equal(enemy.state, 'hurt');
  for (let i = 0; i < 8; i++) sim.tick();
  punch();
  punch();
  assert.equal(enemy.state, 'down');
});

test('a crate can be picked up and thrown to knock an enemy down', () => {
  const { sim, p, enemy } = duel();
  const prop = sim.props[0];
  enemy.x = p.x + 300;
  enemy.health = 200;
  prop.x = p.x + 40;
  prop.y = p.y;
  const rt = sim.players.get(0);
  rt.queuedPunch = true;
  sim.tick();
  assert.equal(prop.state, 'held');
  rt.queuedPunch = true;
  for (let i = 0; i < 14; i++) sim.tick();
  assert.ok(enemy.health < 200);
  assert.equal(enemy.state, 'down');
});

test('fighters stay on the walkable ground', () => {
  const sim = started(0);
  sim.applyInput(0, { seq: 1, clientTime: 0, moveX: 0, moveY: -1, punch: false, kick: false, jump: false });
  for (let i = 0; i < 90; i++) sim.tick();
  assert.equal(sim.state.players[0].y, 512);
});
