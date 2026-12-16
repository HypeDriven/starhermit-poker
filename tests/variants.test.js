import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScript, makeCtx } from './harness.js';
import { setupMetadata, holeCount, cycleSetup, SETUP_TABLES } from '../src/table-utils.js';
import { newRoom } from '../src/online.js';

const sandbox = loadScript('server.js');
const { game, pokerRules: rules } = sandbox;

function table(n, extra = {}, stack = 10000) {
  const roster = Array.from({ length: n }, (_, i) => ({ userId: `u-${i}`, name: `p${i}`, team: 0, slot: i, ai: false }));
  const ctx = makeCtx({
    now: 1_000_000, random: 0.42,
    room: { roomId: 'r', metadata: { startingStack: stack, smallBlind: 50, bigBlind: 100, turnDurationSeconds: 30, ...extra }, roster },
    presence: Object.fromEntries(roster.map((r) => [r.userId, { online: true, left: false }])),
    players: roster.map((r) => ({ id: r.userId, name: r.name })),
  });
  return { state: game.createSession(ctx).sessionState, ctx };
}
function send(t, type, amount) {
  t.ctx.now += 1000;
  return game.onPlayerMessage({ ...t.ctx, sessionState: t.state,
    message: { from: t.state.seats[t.state.actingSeat].userId, data: { type, amount } } });
}
const legalNow = (t) => {
  const i = t.state.actingSeat;
  const r = game.onPlayerMessage({ ...t.ctx, sessionState: t.state, message: { from: `u-${i}`, data: { type: 'sync' } } });
  const msg = r.broadcast.find((b) => b.data.you && b.data.you.seat === i);
  return msg.data.you.legalActions;
};

test('Omaha deals four hole cards and uses exactly two of them', () => {
  const t = table(3, { variant: 'plo' });
  for (const h of t.state.hand.holes) if (h) assert.equal(h.length, 4);
  // Board A K Q J 2 (one suit not needed): hole A,2 + ... straight needs two hole cards.
  const c = (rank, suit) => suit * 13 + rank; // rank 12 = Ace
  const board = [c(12, 0), c(11, 1), c(10, 2), c(0, 3), c(1, 0)];
  const ev = rules.evaluateHoldem([c(9, 3), c(4, 1), c(5, 2), c(6, 3)], board, 'plo'); // only one broadway in hand: Jack
  assert.ok(ev.category < 4, 'one hole card cannot complete the straight');
  const ev2 = rules.evaluateHoldem([c(9, 3), c(8, 1), c(5, 2), c(6, 3)], board, 'plo');
  assert.equal(ev2.category, 4, 'two hole cards complete the straight');
  assert.equal(rules.evaluateHoldem([c(9, 3), c(8, 1)], board, 'nlhe').category, 4);
});

test('pot-limit caps bets and raises at the pot', () => {
  const t = table(3, { variant: 'plhe' });
  const la = legalNow(t);
  // preflop: blinds 50+100 = 150 pot; the opener may raise to 100 + (150 + 100) = 350
  assert.equal(la.maximumAmount, 350);
  assert.equal(la.canAllIn, false);
  const bad = send(t, 'raise', 351);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Pot-limit/);
  assert.equal(send(t, 'all-in').ok, false);
  assert.equal(send(t, 'raise', 350).ok, true);
});

test('no-limit still lets the stack go in', () => {
  const t = table(3, {});
  assert.equal(legalNow(t).maximumAmount, 10000);
  assert.equal(send(t, 'all-in').ok, true);
});

test('push or fold: a short stack may only shove or fold preflop', () => {
  const t = table(3, { pushOrFold: true }, 800);
  const la = legalNow(t);
  assert.equal(la.pushFold, true);
  assert.equal(la.canCall, false);
  assert.equal(la.minimumAmount, la.maximumAmount);
  const bad = send(t, 'call');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Push or fold/);
  assert.equal(send(t, 'raise', 300).ok, false);
  assert.equal(send(t, 'all-in').ok, true);
});

test('push or fold does not touch deep stacks', () => {
  const t = table(3, { pushOrFold: true }, 10000);
  assert.equal(legalNow(t).pushFold, false);
  assert.equal(send(t, 'call').ok, true);
});

test('nine-handed and heads-up tables deal and play out with AI fill-in', () => {
  for (const n of [2, 8, 9]) {
    const t = table(n, { tableSize: n });
    assert.equal(t.state.seats.length, n);
    assert.equal(t.state.hand.holes.filter(Boolean).length, n);
  }
  const hu = table(2, { tableSize: 2 });
  assert.equal(hu.state.actingSeat, hu.state.dealerSeat, 'heads-up: the button acts first preflop');
});

test('setup metadata and rooms', () => {
  assert.deepEqual(setupMetadata({ variant: 'plo', table: 9, rule: 'pushOrFold' }),
    { variant: 'plo', tableSize: 9, pushOrFold: true, winTheButton: false });
  assert.equal(holeCount('plo'), 4);
  assert.equal(cycleSetup(SETUP_TABLES, 9), 6);
  assert.equal(newRoom('public', 2, { table: 9 }).seatsPerTeam, 9);
  assert.equal(newRoom('public', 2, { table: 6 }).seatsPerTeam, 3);
  assert.equal(newRoom('public', 0, { table: 2 }).seatsPerTeam, 2);
  assert.equal(newRoom('private', 3, { table: 2 }).aiPlayers, 1);
});

test('AI-only hands of every variant finish with chips conserved', () => {
  for (const variant of ['nlhe', 'plhe', 'plo']) {
    const roster = Array.from({ length: 6 }, (_, i) => ({ userId: i ? null : 'u-0', name: `p${i}`, team: 0, slot: i, ai: i > 0 }));
    const ctx = makeCtx({
      now: 1_000_000, random: 0.37,
      room: { roomId: 'r', metadata: { variant, pushOrFold: true, winTheButton: true, tableSize: 6 }, roster },
      presence: { 'u-0': { online: true, left: false } }, players: [{ id: 'u-0', name: 'p0' }],
    });
    let state = game.createSession(ctx).sessionState;
    for (let k = 0; k < 400 && !state.matchResult; k++) {
      ctx.now += 31000; ctx.random = ((k * 0.137) % 1);
      const res = game.onTick({ ...ctx, sessionState: state });
      if (res.sessionState) state = res.sessionState;
    }
    assert.equal(state.seats.reduce((a, s) => a + s.stack, 0) + state.seats.reduce((a, s) => a + s.handCommit, 0), 60000, variant);
  }
});
