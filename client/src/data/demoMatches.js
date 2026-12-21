/**
 * TEMPORARY DEMO DATA (Day 1 Frontend Preview Only)
 * -------------------------------------------------
 * Replace this static module with live REST + WebSocket data once the
 * match state engine and PostgreSQL schema are implemented in later days.
 */
export const DEMO_MATCHES = [
  {
    id: 'ind-vs-aus-t20',
    isDemoData: true,
    series: 'Border-Gavaskar T20 Series • Match 3 of 5',
    format: 'T20I',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    status: 'LIVE',
    statusText: 'India need 38 runs from 24 balls',
    currentRunRate: '9.44',
    requiredRunRate: '9.50',
    teams: {
      batting: {
        code: 'IND',
        name: 'India',
        score: '154/3',
        overs: '16.0',
      },
      bowling: {
        code: 'AUS',
        name: 'Australia',
        score: '191/6',
        overs: '20.0',
      },
    },
    recentBalls: ['1', '4', '0', '6', '1', 'W'],
    batters: [
      {
        name: 'Suryakumar Yadav*',
        runs: 64,
        balls: 33,
        fours: 6,
        sixes: 4,
        strikeRate: '193.9',
      },
      {
        name: 'Hardik Pandya',
        runs: 18,
        balls: 10,
        fours: 2,
        sixes: 1,
        strikeRate: '180.0',
      },
    ],
    bowlers: [
      {
        name: 'Pat Cummins',
        overs: '3.0',
        maidens: 0,
        runs: 29,
        wickets: 1,
        economy: '9.67',
      },
      {
        name: 'Adam Zampa',
        overs: '4.0',
        maidens: 0,
        runs: 34,
        wickets: 2,
        economy: '8.50',
      },
    ],
    commentary: [
      {
        over: '16.0',
        badge: 'W',
        text: 'WICKET! Zampa tosses it wide outside off, Tilak Varma slices straight to deep cover.',
      },
      {
        over: '15.5',
        badge: '1',
        text: 'Suryakumar flicks a length ball firmly toward deep mid-wicket for a quick single.',
      },
      {
        over: '15.4',
        badge: '6',
        text: 'SIX! Trademark pickup sweep over fine leg—clean strike straight into the second tier.',
      },
      {
        over: '15.2',
        badge: '4',
        text: 'FOUR! Controlled cut past backward point as the ball races away across the turf.',
      },
    ],
  },
  {
    id: 'eng-vs-sa-odi',
    isDemoData: true,
    series: 'Champions Warm-Up Series • 2nd ODI',
    format: 'ODI',
    venue: "Lord's Cricket Ground, London",
    status: 'LIVE',
    statusText: 'England lead by 142 runs (1st Innings)',
    currentRunRate: '6.12',
    requiredRunRate: null,
    teams: {
      batting: {
        code: 'ENG',
        name: 'England',
        score: '263/4',
        overs: '43.0',
      },
      bowling: {
        code: 'SA',
        name: 'South Africa',
        score: 'Yet to bat',
        overs: '0.0',
      },
    },
    recentBalls: ['2', '0', '4', '1', '1', '4'],
    batters: [
      {
        name: 'Joe Root*',
        runs: 89,
        balls: 84,
        fours: 8,
        sixes: 0,
        strikeRate: '105.9',
      },
      {
        name: 'Jos Buttler',
        runs: 46,
        balls: 31,
        fours: 4,
        sixes: 2,
        strikeRate: '148.4',
      },
    ],
    bowlers: [
      {
        name: 'Kagiso Rabada',
        overs: '8.0',
        maidens: 0,
        runs: 48,
        wickets: 2,
        economy: '6.00',
      },
      {
        name: 'Keshav Maharaj',
        overs: '9.0',
        maidens: 1,
        runs: 44,
        wickets: 1,
        economy: '4.89',
      },
    ],
    commentary: [
      {
        over: '43.0',
        badge: '4',
        text: 'FOUR! Buttler steps down the pitch and drives inside-out past extra cover.',
      },
      {
        over: '42.4',
        badge: '4',
        text: 'FOUR! Root opens the bat face late and guides it fine past third man.',
      },
      {
        over: '42.1',
        badge: '2',
        text: 'Crisp punch through the covers; two comfortable runs taken.',
      },
    ],
  },
  {
    id: 'ind-vs-nz-test',
    isDemoData: true,
    series: 'World Test Championship • Day 2',
    format: 'TEST',
    venue: 'Wankhede Stadium, Mumbai',
    status: 'UPCOMING',
    statusText: 'Session 2 resumes at 13:10 IST',
    currentRunRate: '3.78',
    requiredRunRate: null,
    teams: {
      batting: {
        code: 'NZ',
        name: 'New Zealand',
        score: '189/5',
        overs: '50.0',
      },
      bowling: {
        code: 'IND',
        name: 'India',
        score: '342/10',
        overs: '88.3',
      },
    },
    recentBalls: ['0', '0', '1', '0', '0', '0'],
    batters: [
      {
        name: 'Daryl Mitchell*',
        runs: 52,
        balls: 98,
        fours: 6,
        sixes: 0,
        strikeRate: '53.1',
      },
      {
        name: 'Tom Blundell',
        runs: 19,
        balls: 41,
        fours: 2,
        sixes: 0,
        strikeRate: '46.3',
      },
    ],
    bowlers: [
      {
        name: 'Jasprit Bumrah',
        overs: '13.0',
        maidens: 4,
        runs: 36,
        wickets: 2,
        economy: '2.77',
      },
      {
        name: 'Ravindra Jadeja',
        overs: '16.0',
        maidens: 3,
        runs: 51,
        wickets: 2,
        economy: '3.19',
      },
    ],
    commentary: [
      {
        over: '50.0',
        badge: '0',
        text: 'Watchful defense to close the morning session; umpires signal Lunch.',
      },
      {
        over: '49.3',
        badge: '1',
        text: 'Soft hands into the leg side to rotate strike against Jadeja.',
      },
    ],
  },
];

export function getDemoMatchById(matchId) {
  return DEMO_MATCHES.find((match) => match.id === matchId) || DEMO_MATCHES[0];
}
