/**
 * Remove the admin account and all login sessions. Run on the server machine:
 *   pnpm admin:reset
 * Local (loopback) access keeps working without login, so you can set a new
 * account from Settings > 보안·원격 접속 afterwards.
 */
import { loadConfig, getDataDir } from '../src/config.js';
import { getDb, closeDb } from '../src/db/index.js';
import { resetAdmin, saveAuthSettings } from '../src/core/auth.js';

loadConfig();
getDb();
resetAdmin();
// Without an admin, "require login for local access" would lock the owner out.
saveAuthSettings({ requireLocalLogin: false });
closeDb();
console.log(`[ai-office] admin account and sessions removed (dataDir: ${getDataDir()})`);
console.log('[ai-office] open the app from this machine and set a new account in 설정 > 보안·원격 접속');
