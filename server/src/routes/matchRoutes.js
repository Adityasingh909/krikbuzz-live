const express = require('express');
const matchController = require('../controllers/matchController');
const {
  validateRequest,
  validateMatchIdParam,
  validateBallsSinceQuery,
} = require('../middleware/validateRequest');

const router = express.Router();

router.get('/', matchController.getMatches);

router.get(
  '/:id',
  validateRequest([validateMatchIdParam]),
  matchController.getMatchById
);

router.get(
  '/:id/balls',
  validateRequest([validateMatchIdParam, validateBallsSinceQuery]),
  matchController.getMatchBalls
);

module.exports = router;
