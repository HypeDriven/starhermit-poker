import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScript, makeCtx } from './harness.js';
import { OfflineTable } from '../src/offline.js';

const { game } = loadScript('server.js');
const roster = ['a', 'b', 'c'].map((userId, slot) => ({ userId, name: userId, team: 0, slot }));
const room = { roomId: 'tournament', metadata: { format: 'sit-and-go', startingStack: 1e6 }, roster };

test('the referee waits for three humans, fixes the stack, and raises blinds after three hands', () => {
  assert.equal(game.createSession(makeCtx({ room: { ...room, roster: roster.slice(0, 2) } })).ok, false);
  const withBot = { ...room, roster: [roster[0], roster[1], { ...roster[2], ai: true }] };
  assert.equal(game.createSession(makeCtx({ room: withBot })).ok, false);
  let result = game.createSession(makeCtx({ room }));
  assert.equal(result.sessionState.config.startingStack, 1000);
  const send = (type) => {
    const state = result.sessionState;
    return game.onPlayerMessage(makeCtx({
      room, sessionState: state, playerStates: result.playerStates,
      message: { from: state.seats[state.actingSeat].userId, data: { type } },
    }));
  };
  assert.equal(send('sit-out-next-hand').ok, false);
  let docs = result.playerStates;
  for (let actions = 0; result.sessionState.handNumber < 4 && actions < 12; actions++) {
    result = send('fold');
    assert.equal(result.ok, true);
    result.playerStates ||= docs;
    docs = result.playerStates;
  }
  assert.equal(result.sessionState.handNumber, 4);
  assert.equal(result.sessionState.config.smallBlind, 50);
  assert.equal(result.sessionState.config.bigBlind, 100);
  const view = result.broadcast.find((entry) => entry.data.type === 'state').data;
  assert.equal(view.publicState.blindLevel, 2);
  assert.equal(view.publicState.config.bigBlind, 100);

  for (let actions = 0; !result.result && actions < 60; actions++) {
    result = send('all-in');
    assert.equal(result.ok, true);
    result.playerStates ||= docs;
    docs = result.playerStates;
  }
  assert.ok(result.result, 'the last stack won');
  assert.equal(result.result.prizeChips, 3000);
  const winner = result.result.winnerUserId;
  assert.equal(result.playerStates[winner].tournamentChipsWon, 3000);
  assert.ok(roster.filter((seat) => seat.userId !== winner).every((seat) => !result.playerStates[seat.userId].tournamentChipsWon));
  const repeat = game.onTick(makeCtx({ room, sessionState: result.sessionState, playerStates: result.playerStates }));
  assert.equal(repeat.result, undefined);
  assert.equal(result.playerStates[winner].tournamentChipsWon, 3000);
});

test('guest Sit & Go deals three seats and never awards an account prize', () => {
  let now = 1000;
  const table = new OfflineTable({ game, now: () => now, random: () => 0.37, sitAndGo: true });
  table.start();
  assert.equal(table.model.pub.seats.length, 3);
  assert.equal(table.model.pub.blindLevel, 1);
  for (let i = 0; i < 180 && !table.over; i++) {
    if (table.model.you.legalActions) table.send({ type: 'all-in' });
    now += 1000;
    table.update();
  }
  assert.ok(table.over);
  assert.equal(table.model.pub.matchResult.prizeChips, 0);
  assert.equal(table.playerStates['local-player'].tournamentChipsWon, undefined);
});
