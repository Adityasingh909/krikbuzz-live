const express = require('express');
const authController = require('../controllers/authController');
const {
  USER_ROLES,
  authenticate,
  authorizeRole,
} = require('../middleware/auth');
const {
  validateRequest,
  validateSignupBody,
  validateLoginBody,
} = require('../middleware/validateRequest');

const router = express.Router();

router.post(
  '/signup',
  validateRequest([validateSignupBody]),
  authController.signup
);

router.post(
  '/login',
  validateRequest([validateLoginBody]),
  authController.login
);

router.get(
  '/me',
  authenticate,
  authorizeRole(USER_ROLES.FAN, USER_ROLES.ADMIN),
  authController.getMe
);

router.get(
  '/admin-check',
  authenticate,
  authorizeRole(USER_ROLES.ADMIN),
  authController.getAdminCheck
);

module.exports = router;
