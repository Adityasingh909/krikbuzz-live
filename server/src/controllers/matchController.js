const matchService = require('../services/matchService');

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

module.exports = {
  getMatches,
  getMatchById,
  getMatchBalls,
};
