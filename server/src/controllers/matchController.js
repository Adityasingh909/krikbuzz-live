const matchService = require('../services/matchService');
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

module.exports = {
  getMatches,
  getMatchById,
  getMatchBalls,
  controlSimulation,
};
