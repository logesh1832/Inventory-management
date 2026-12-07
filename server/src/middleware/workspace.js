const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { JWT_SECRET } = require('./auth');

/**
 * Routes each request to either `public` ("old") or `ims_new` ("new").
 * Access to `new` requires a valid user JWT plus a matching signed workspace unlock token
 * issued only after verifying an Admin password.
 */
const workspaceContext = (req, res, next) => {
  req.workspaceMode = 'old';
  if (req.path.startsWith('/api/auth') || req.path === '/api/health' || req.path.startsWith('/uploads')) {
    return pool.runWithWorkspace('old', () => next());
  }

  const mode = String(req.headers['x-workspace-mode'] || 'old').toLowerCase();
  if (mode !== 'new') {
    return pool.runWithWorkspace('old', () => next());
  }

  const authHeader = req.headers.authorization;
  const wsToken = req.headers['x-workspace-token'];

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: { message: 'Access denied. No token provided.' } });
  }
  if (!wsToken) {
    return res.status(403).json({
      error: { code: 'WORKSPACE_LOCKED', message: 'Admin password required to access New workspace.' },
    });
  }

  try {
    const userPayload = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    const wsPayload = jwt.verify(wsToken, JWT_SECRET);
    if (!wsPayload.unlockedNew || wsPayload.forUserId !== userPayload.id) {
      return res.status(403).json({
        error: { code: 'WORKSPACE_LOCKED', message: 'Admin password required to access New workspace.' },
      });
    }
    req.workspaceMode = 'new';
    return pool.runWithWorkspace('new', () => next());
  } catch (err) {
    return res.status(403).json({
      error: { code: 'WORKSPACE_LOCKED', message: 'Admin unlock expired. Please enter Admin password again.' },
    });
  }
};

module.exports = { workspaceContext };
