const env = require('../src/config/env');
const { generateBallCommentary } = require('../src/ai/commentaryService');

async function main() {
  if (!env.geminiApiKey || !env.geminiApiKey.trim()) {
    console.log(
      '[Manual Commentary Check] GEMINI_API_KEY is not set in server/.env. Skipping live Gemini API call (mocked outbox tests cover all delivery/retry/restart paths).'
    );
    process.exitCode = 0;
    return;
  }

  const samples = [
    {
      label: 'Four',
      ball: {
        innings: 1,
        overNumber: 4,
        delivery: 3,
        batterRuns: 4,
        extras: 0,
        extraType: null,
        totalRuns: 4,
        legal: true,
        wicket: false,
      },
    },
    {
      label: 'Wicket (BOWLED)',
      ball: {
        innings: 1,
        overNumber: 5,
        delivery: 1,
        batterRuns: 0,
        extras: 0,
        extraType: null,
        totalRuns: 0,
        legal: true,
        wicket: true,
        wicketType: 'BOWLED',
      },
    },
  ];

  for (const sample of samples) {
    const commentary = await generateBallCommentary(sample.ball);
    console.log(`[Live Gemini Commentary] ${sample.label}: ${commentary}`);
  }
}

main().catch((err) => {
  console.error('[Manual Commentary Check] Failed:', err.message);
  process.exitCode = 1;
});
