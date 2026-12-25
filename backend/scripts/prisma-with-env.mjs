import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(backendDir, '..');

dotenv.config({ path: path.join(backendDir, '.env') });
dotenv.config({ path: path.join(rootDir, '.env') });

const require = createRequire(import.meta.url);
const prismaEntry = require.resolve('prisma/build/index.js', { paths: [backendDir, rootDir] });

const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [prismaEntry, ...args], {
  cwd: backendDir,
  stdio: 'inherit',
  env: process.env,
});

process.exit(result.status ?? 1);
