const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pool = require('../config/db');

const uploadDir = path.join(__dirname, '../../uploads/products');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueName = Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(file.originalname);
    cb(null, uniqueName);
  },
});

const fileFilter = (req, file, cb) => {
  const allowed = /jpeg|jpg|png|gif|webp/;
  const ext = allowed.test(path.extname(file.originalname).toLowerCase());
  const mime = allowed.test(file.mimetype);
  cb(null, ext && mime);
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });

// Re-enter AsyncLocalStorage workspace context after Multer finishes parsing multipart streams.
['single', 'array', 'fields', 'any', 'none'].forEach((method) => {
  const orig = upload[method].bind(upload);
  upload[method] = (...args) => {
    const mw = orig(...args);
    return (req, res, next) =>
      mw(req, res, (err) => {
        if (err) return next(err);
        pool.runWithWorkspace(req.workspaceMode || 'old', () => next());
      });
  };
});

module.exports = upload;
