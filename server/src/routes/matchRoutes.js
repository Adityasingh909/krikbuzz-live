const express = require('express');
const matchController = require('../controllers/matchController');
const {
  USER_ROLES,
  authenticate,
  authorizeRole,
} = require('../middleware/auth');
const {
  validateRequest,
  validateMatchIdParam,
  validateBallsSinceQuery,
  validateSimulateBody,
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

router.post(
  '/:id/simulate',
  authenticate,
  authorizeRole(USER_ROLES.ADMIN),
  validateRequest([validateMatchIdParam, validateSimulateBody]),
  matchController.controlSimulation
);

module.exports = router;
