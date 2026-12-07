const { Pool } = require('pg');
const { AsyncLocalStorage } = require('async_hooks');
require('dotenv').config();

const workspaceStorage = new AsyncLocalStorage();

const oldPool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const newPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  options: '-c search_path=ims_new,public',
});

oldPool.on('error', (err) => {
  console.error('Unexpected error on idle client (old)', err);
  process.exit(-1);
});

newPool.on('error', (err) => {
  console.error('Unexpected error on idle client (new)', err);
  process.exit(-1);
});

const getActivePool = () => (workspaceStorage.getStore() === 'new' ? newPool : oldPool);

const pool = {
  query: (...args) => getActivePool().query(...args),
  connect: (...args) => getActivePool().connect(...args),
  end: () => Promise.all([oldPool.end(), newPool.end()]),
  runWithWorkspace: (mode, fn) => workspaceStorage.run(mode === 'new' ? 'new' : 'old', fn),
  getCurrentWorkspace: () => workspaceStorage.getStore() || 'old',
  oldPool,
  newPool,
};

module.exports = pool;
