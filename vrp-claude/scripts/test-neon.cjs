const { neon } = require('@neondatabase/serverless');
const fs = require('fs');

const envContent = fs.readFileSync('.env.local', 'utf8');
const match = envContent.match(/DATABASE_URL="([^"]+)"/);
if (!match) {
  console.error('DATABASE_URL not found in .env.local');
  process.exit(1);
}

const sql = neon(match[1]);

async function main() {
  try {
    const res = await sql`SELECT version(), now() as current_time, current_database() as db;`;
    console.log('Neon Postgres connection SUCCESS:');
    console.log(res);
  } catch (err) {
    console.error('Neon connection FAILED:', err);
    process.exit(1);
  }
}

main();

