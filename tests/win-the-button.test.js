import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScript, makeCtx } from './harness.js';

const { game } = loadScript('server.js');

function table(extraMeta) {
  const roster = ['alice', 'bob', 'carol'].map((name, i) => ({
    userId: `u-${i}`, name, team: 0, slot: i, ai: false,
  }));
  const ctx = makeCtx({
    now: 1_000_000, random: 0.42,
    room: {
      roomId: 'r',
      metadata: { startingStack: 10000, smallBlind: 50, bigBlind: 100, turnDurationSeconds: 30, ...extraMeta },
      roster,
    },
    presence: Object.fromEntries(roster.map((r) => [r.userId, { online: true, left: false }])),
    players: roster.map((r) => ({ id: r.userId, name: r.name })),
  });
  return { state: game.createSession(ctx).sessionState, ctx };
}

// Everyone folds to the big blind; returns state after the chained hand 2 starts.
function foldOutHandOne({ state, ctx }) {
  while (state.handNumber === 1) {
    ctx.now += 1000;
    const res = game.onPlayerMessage({
      ...ctx, sessionState: state,
      message: { from: state.seats[state.actingSeat].userId, data: { type: 'fold' } },
    });
    assert.equal(res.ok, true, res.error);
  }
  return state;
}

test('Win the Button: pot winner becomes the next dealer', () => {
  const state = foldOutHandOne(table({ winTheButton: true }));
  const winner = state.prevHand.winners[0].seat;
  assert.equal(state.handNumber, 2);
  assert.equal(state.dealerSeat, winner);
});

test('without Win the Button the button still rotates one seat', () => {
  const t = table({});
  const firstDealer = t.state.dealerSeat;
  const state = foldOutHandOne(t);
  assert.equal(state.dealerSeat, (firstDealer + 1) % 3);
  assert.notEqual(state.dealerSeat, state.prevHand.winners[0].seat);
});
