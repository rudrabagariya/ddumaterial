/**
 * Script to add performance indexes to the D1 database to minimize row reads.
 */
const { execSync } = require('child_process');
const path = require('path');

const DB_NAME = 'ddumaterial_db';

console.log('🚀 Applying performance indexes to LIVE REMOTE D1 database...');

try {
  execSync(`npx wrangler d1 execute ${DB_NAME} --remote --file=./drizzle/0006_add_performance_indexes.sql --yes`, {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit'
  });
  console.log('\n✅ Done! Indexes applied successfully.');
} catch (e) {
  console.error('❌ Failed to add indexes:', e.message);
}
