import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallEventToLiveState,
  formatBallBadge,
  formatOversFromLegalBalls,
} from './scoreboardState.js';

describe('Frontend Realtime Scoreboard Recovery & State Helpers', () => {
  const makeInitial = () => ({
    match: {
      id: 'demo',
      state: {
        matchId: 'demo',
        innings: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: 0,
        overs: '0.0',
      },
    },
    balls: [],
    lastSeq: 0,
  });

  const makeBall = (seq, overrides = {}) => ({
    type: 'ball',
    seq,
    matchId: 'demo',
    innings: 1,
    overNumber: 0,
    delivery: seq,
    batterRuns: 0,
    extras: 0,
    extraType: null,
    totalRuns: 0,
    legal: true,
    wicket: false,
    ...overrides,
  });

  it('Updates score after each delivery, keeps wide illegal, completes 1.0 over, updates wickets, and prevents duplicates', () => {
    let state = makeInitial();

    // Sequence: 1, 4, wide, 0, 6, wicket, 2 -> 14 runs, 1 wicket, 6 legal balls, 1.0 overs
    const sequence = [
      makeBall(1, { batterRuns: 1, totalRuns: 1, delivery: 1 }),
      makeBall(2, { batterRuns: 4, totalRuns: 4, delivery: 2 }),
      makeBall(3, {
        extras: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        legal: false,
        delivery: 2,
      }),
      makeBall(4, { batterRuns: 0, totalRuns: 0, delivery: 3 }),
      makeBall(5, { batterRuns: 6, totalRuns: 6, delivery: 4 }),
      makeBall(6, {
        wicket: true,
        wicketType: 'CAUGHT',
        delivery: 5,
      }),
      makeBall(7, { batterRuns: 2, totalRuns: 2, delivery: 6 }),
    ];

    // Step 1: 1 run
    let outcome = applyBallEventToLiveState(state, sequence[0]);
    state = outcome.next;
    assert.equal(state.match.state.totalRuns, 1);
    assert.equal(state.match.state.legalBalls, 1);
    assert.equal(state.match.state.overs, '0.1');

    // Step 2: Four
    outcome = applyBallEventToLiveState(state, sequence[1]);
    state = outcome.next;
    assert.equal(state.match.state.totalRuns, 5);
    assert.equal(state.match.state.legalBalls, 2);
    assert.equal(state.match.state.overs, '0.2');

    // Step 3: Wide -> runs increase (5 -> 6), legalBalls stays 2, overs stays 0.2!
    outcome = applyBallEventToLiveState(state, sequence[2]);
    state = outcome.next;
    assert.equal(state.match.state.totalRuns, 6);
    assert.equal(state.match.state.legalBalls, 2);
    assert.equal(state.match.state.overs, '0.2');
    assert.equal(formatBallBadge(sequence[2]), 'Wd');

    // Duplicate wide (seq 3) ignored completely
    const dupWide = applyBallEventToLiveState(state, sequence[2]);
    assert.equal(dupWide.accepted, false);
    assert.equal(dupWide.next.match.state.totalRuns, 6);
    assert.equal(dupWide.next.balls.length, 3);

    // Step 4: Dot
    state = applyBallEventToLiveState(state, sequence[3]).next;
    assert.equal(state.match.state.legalBalls, 3);
    assert.equal(state.match.state.overs, '0.3');

    // Step 5: Six
    state = applyBallEventToLiveState(state, sequence[4]).next;
    assert.equal(state.match.state.totalRuns, 12);
    assert.equal(state.match.state.legalBalls, 4);
    assert.equal(state.match.state.overs, '0.4');

    // Step 6: Wicket -> increments wickets to 1 and advances legalBalls to 5
    state = applyBallEventToLiveState(state, sequence[5]).next;
    assert.equal(state.match.state.wickets, 1);
    assert.equal(state.match.state.legalBalls, 5);
    assert.equal(state.match.state.overs, '0.5');
    assert.equal(formatBallBadge(sequence[5]), 'W');

    // Step 7: 2 runs -> completes 1.0 over
    state = applyBallEventToLiveState(state, sequence[6]).next;
    assert.equal(state.match.state.totalRuns, 14);
    assert.equal(state.match.state.wickets, 1);
    assert.equal(state.match.state.legalBalls, 6);
    assert.equal(state.match.state.overs, '1.0');
    assert.equal(state.match.state.runRate, 14);
    assert.equal(state.lastSeq, 7);
    assert.deepEqual(
      state.balls.map((b) => b.seq),
      [1, 2, 3, 4, 5, 6, 7]
    );
  });

  it('Detects sequence gap on reconnect/out-of-order and restores latest score via replay without duplicates', () => {
    let state = makeInitial();
    state = applyBallEventToLiveState(
      state,
      makeBall(1, { batterRuns: 4, totalRuns: 4 })
    ).next;

    // Out-of-order future seq=4 while lastSeq=1 -> gap detected, lastSeq stays 1
    const gap = applyBallEventToLiveState(
      state,
      makeBall(4, { batterRuns: 6, totalRuns: 6 })
    );
    assert.equal(gap.accepted, false);
    assert.equal(gap.needsReplay, true);
    assert.equal(gap.next.lastSeq, 1);

    // Replayed events 2, 3, 4 restore exact score cleanly
    state = applyBallEventToLiveState(
      gap.next,
      makeBall(2, { batterRuns: 1, totalRuns: 1 })
    ).next;
    state = applyBallEventToLiveState(
      state,
      makeBall(3, { extras: 1, extraType: 'NO_BALL', batterRuns: 4, totalRuns: 5, legal: false })
    ).next;
    state = applyBallEventToLiveState(
      state,
      makeBall(4, { batterRuns: 6, totalRuns: 6 })
    ).next;

    assert.equal(state.lastSeq, 4);
    assert.equal(state.match.state.totalRuns, 16);
    assert.equal(state.match.state.legalBalls, 3);
    assert.equal(state.match.state.overs, '0.3');
    assert.deepEqual(
      state.balls.map((b) => b.seq),
      [1, 2, 3, 4]
    );

    // Verify extras badge labels
    assert.equal(
      formatBallBadge({ extraType: 'NO_BALL', batterRuns: 4, extras: 1 }),
      '4Nb'
    );
    assert.equal(formatBallBadge({ extraType: 'BYE', extras: 2 }), '2B');
    assert.equal(formatBallBadge({ extraType: 'LEG_BYE', extras: 1 }), '1Lb');
    assert.equal(formatOversFromLegalBalls(6), '1.0');
  });

  it('Flags needsResetSync when demo match rolls over to seq 1 after higher seq', () => {
    const highState = {
      ...makeInitial(),
      lastSeq: 12,
    };
    const res = applyBallEventToLiveState(highState, makeBall(1));
    assert.equal(res.accepted, false);
    assert.equal(res.needsResetSync, true);
  });
});
