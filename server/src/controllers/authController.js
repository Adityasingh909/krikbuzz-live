const authService = require('../services/authService');

async function signup(req, res) {
  const result = await authService.signup(req.validatedBody);
  res.status(201).json(result);
}

async function login(req, res) {
  const result = await authService.login(req.validatedBody);
  res.status(200).json(result);
}

function getMe(req, res) {
  res.status(200).json({
    user: req.user,
  });
}

function getAdminCheck(req, res) {
  res.status(200).json({
    status: 'ok',
    role: req.user.role,
  });
}

module.exports = {
  signup,
  login,
  getMe,
  getAdminCheck,
};
