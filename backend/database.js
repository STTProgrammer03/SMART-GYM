import sql from 'mssql';
import { createRequire } from 'node:module';

const poolDrivers = new WeakMap();
export const sqlTypesFor = (pool) => poolDrivers.get(pool) ?? sql;

export function createDatabase(config) {
  let driver = sql;
  if (config.windowsAuthentication || config.localBackup) {
    const require = createRequire(import.meta.url);
    try {
      driver = require('mssql/msnodesqlv8');
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
      driver = createRequire(new URL('../../acessgym/package.json', import.meta.url))('mssql/msnodesqlv8');
    }
  }
  const pool = new driver.ConnectionPool(config);
  poolDrivers.set(pool, driver);
  pool.on('error', () => console.error('SQL connection interrupted.'));
  return pool;
}

export function connectionError(error) {
  const messages = {
    ELOGIN: 'SQL login failed. Check the username, password and database access.',
    ETIMEOUT: 'SQL connection timed out. Check the server address, TCP port and firewall.',
    ESOCKET: 'SQL connection failed. Check TCP connectivity and the server TLS certificate.',
  };
  return messages[error.code] || 'Database check failed. Verify the SQL connection settings and metadata permissions.';
}
