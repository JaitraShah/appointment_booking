const mysql = require('mysql2/promise');

let pool;

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_USER = process.env.DB_USER || 'root';
const DB_PASS = process.env.DB_PASS || 'root';
const DB_NAME = process.env.DB_NAME || 'campus_portal';

async function createPool() {
  if (!pool) {
    pool = await mysql.createPool({
      host: DB_HOST,
      user: DB_USER,
      password: DB_PASS,
      database: DB_NAME,
      waitForConnections: true,
      connectionLimit: 10,
    });
  }
  return pool;
}

function setPool(existingPool) {
  pool = existingPool;
}

function getPool() {
  if (!pool) {
    throw new Error('MySQL pool has not been initialised');
  }
  return pool;
}

module.exports = {
  createPool,
  setPool,
  getPool,
};


