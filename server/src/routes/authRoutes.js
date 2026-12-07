const express = require('express');
const router = express.Router();
const { login, logout, getMe, forgotPassword, resetPassword, unlockNewWorkspace, setWorkspacePreference } = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

router.post('/login', login);
router.post('/logout', authenticate, logout);
router.get('/me', authenticate, getMe);
router.post('/unlock-new', authenticate, unlockNewWorkspace);
router.post('/set-workspace', authenticate, setWorkspacePreference);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

module.exports = router;
