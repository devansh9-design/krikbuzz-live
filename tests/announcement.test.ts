import { expect, it } from 'vitest';
import type { Match } from '../src/shared/types.js';
import { announcementOf } from '../src/web/announcement.js';
import { viewOf } from '../src/web/views.js';
import { play } from './play-match.js';

const match = { battingTeam: 'Kites', score: 45, wickets: 3, currentInnings: 1, target: null } as Match;
const [ball] = play('1', 'standard').balls.map((each) => ({ ...each, emittedAt: '' }));
const after = (change: object, matchChange: object = {}) =>
  announcementOf({ match: { ...match, ...matchChange }, latest: { ...ball!, wicket: false, result: null, ...change }, over: [], balls: [] });

it('announces wickets and results, and no other ball', () => {
  expect(after({})).toBeNull();
  expect(after({ runs: 6, batterRuns: 6 })).toBeNull();
  expect(after({ wicket: true, description: 'Cy to Ann, out, bowled' })).toBe('Wicket. Cy to Ann, out, bowled. Kites 45 for 3.');
  expect(after({ wicket: true, description: 'Cy to Ann, out, bowled' }, { battingTeam: 'Foxes', currentInnings: 2, target: 120 })).toBe(
    'Wicket. Cy to Ann, out, bowled. End of the first innings. Foxes need 120 to win.',
  );
  expect(after({ wicket: true, result: 'Match tied' })).toBe('Match tied. The next match is starting.');
  expect(announcementOf({ match, latest: null, over: [], balls: [] })).toBeNull();
});

it('finds the view in an address, or opens Live', () => {
  expect(viewOf('#chat')).toBe('chat');
  for (const hash of ['', '#', '#nothing', 'chat']) expect(viewOf(hash)).toBe('live');
});
