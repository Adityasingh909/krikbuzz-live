const matchService = require('../services/matchService');
const predictionService = require('../services/predictionService');
const chatService = require('../services/chatService');
const askMatchService = require('../ai/askMatchService');
const { broadcastPredictionUpdateEvent } = require('../websocket/wsHub');
const {
  startSimulator,
  stopSimulator,
  getSimulatorStatus,
} = require('../simulator/matchSimulator');

async function getMatches(req, res) {
  const matches = await matchService.listMatches();
  res.status(200).json({ matches });
}

async function getMatchById(req, res) {
  const match = await matchService.getMatchById(req.params.id);
  res.status(200).json({ match });
}

async function getMatchBalls(req, res) {
  const result = await matchService.getMatchBalls(
    req.params.id,
    req.validatedSince
  );
  res.status(200).json(result);
}

async function controlSimulation(req, res) {
  const matchId = req.params.id;
  const { action, intervalMs } = req.validatedSimulate;

  if (action === 'stop') {
    const result = await stopSimulator(matchId);
    const match = await matchService.getMatchById(matchId);
    return res.status(200).json({
      matchId,
      action,
      status: result.status,
      running: result.simulator.running,
      simulator: result.simulator,
      match,
    });
  }

  if (action === 'status') {
    const match = await matchService.getMatchById(matchId);
    const simulator = getSimulatorStatus(matchId);
    return res.status(200).json({
      matchId,
      action,
      status: simulator.running ? 'running' : 'stopped',
      running: simulator.running,
      simulator,
      match,
    });
  }

  const startResult = await startSimulator(matchId, { intervalMs });
  return res.status(200).json({
    matchId,
    action,
    status: startResult.status,
    running: startResult.simulator.running,
    simulator: startResult.simulator,
    match: startResult.match,
  });
}

async function submitPrediction(req, res) {
  const prediction = await predictionService.submitPrediction({
    userId: req.user.id,
    matchId: req.params.id,
    innings: req.validatedPrediction.innings,
    over: req.validatedPrediction.over,
    bucket: req.validatedPrediction.bucket,
  });
  broadcastPredictionUpdateEvent(req.params.id, {
    innings: prediction.innings,
    over: prediction.over,
    scored: false,
  });
  res.status(201).json({ prediction });
}

async function getUserPredictions(req, res) {
  const result = await predictionService.getUserMatchPredictions({
    userId: req.user.id,
    matchId: req.params.id,
  });
  res.status(200).json(result);
}

async function getMatchLeaderboard(req, res) {
  const leaderboard = await predictionService.getMatchLeaderboard(req.params.id);
  res.status(200).json(leaderboard);
}

function createPostChatHandler(deps = {}) {
  return async function postChatMessage(req, res) {
    const message = await chatService.postChatMessage(
      {
        matchId: req.params.id,
        userId: req.user.id,
        text: req.validatedChat.text,
      },
      {
        moderator: deps.moderator,
      }
    );
    res.status(201).json({ message });
  };
}

const postChatMessage = createPostChatHandler();

async function getChatHistory(req, res) {
  const history = await chatService.getChatHistory({
    matchId: req.params.id,
    limit: req.validatedChatQuery.limit,
    before: req.validatedChatQuery.before,
  });
  res.status(200).json(history);
}

function createAskMatchHandler(deps = {}) {
  const askFn = deps.askHandler || askMatchService.answerMatchQuestion;
  return async function askMatch(req, res) {
    const result = await askFn({
      matchId: req.params.id,
      userId: req.user.id,
      question: req.validatedAsk.question,
    });
    res.status(200).json({
      answer: result.answer,
      intent: result.intent,
      status: result.status,
    });
  };
}

const askMatch = createAskMatchHandler();

module.exports = {
  getMatches,
  getMatchById,
  getMatchBalls,
  controlSimulation,
  submitPrediction,
  getUserPredictions,
  getMatchLeaderboard,
  createPostChatHandler,
  postChatMessage,
  getChatHistory,
  createAskMatchHandler,
  askMatch,
};
