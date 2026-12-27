import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_DIR = path.resolve(__dirname, '..', '..');
export const WORKSPACE_DIR = path.resolve(BACKEND_DIR, '..');

// Explicitly load backend/.env regardless of the shell's current working directory
const envPath = path.join(BACKEND_DIR, '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

export const FRONTEND_DIST_DIR = process.env.FRONTEND_DIST_DIR
  ? path.resolve(process.env.FRONTEND_DIST_DIR)
  : path.join(WORKSPACE_DIR, 'frontend', 'dist');

export const config = {
  port: Number(process.env.PORT || 3000),
  instanceId: process.env.INSTANCE_ID || `node-${crypto.randomBytes(3).toString('hex')}`,
  corsOrigin: process.env.CORS_ORIGIN || '*',
  frontendDistDir: FRONTEND_DIST_DIR,
  databasePath: process.env.DATABASE_PATH
    ? process.env.DATABASE_PATH === ':memory:'
      ? ':memory:'
      : path.resolve(BACKEND_DIR, process.env.DATABASE_PATH)
    : path.join(BACKEND_DIR, 'data', 'krikbuzz.db'),
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production',
  jwtExpirySeconds: Number(process.env.JWT_EXPIRY_SECONDS || 60 * 60 * 24 * 7),
  admin: {
    email: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
    password: process.env.ADMIN_PASSWORD || 'Admin@12345',
    name: process.env.ADMIN_NAME || 'Match Admin'
  },
  demoSim: {
    intervalMs: Math.max(250, Number(process.env.DEMO_SIM_INTERVAL_MS || 2500)),
    autostart: (process.env.DEMO_SIM_AUTOSTART || 'true').toLowerCase() !== 'false',
    totalOvers: Math.max(2, Number(process.env.DEMO_TOTAL_OVERS || 5)),
    resetPauseMs: Math.max(1000, Number(process.env.DEMO_RESET_PAUSE_MS || 8000))
  },
  redisUrl: process.env.REDIS_URL || '',
  ai: {
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
    timeoutMs: Number(process.env.AI_TIMEOUT_MS || 4500)
  },
  cricketApi: {
    apiKey: process.env.CRICKET_API_KEY || '',
    baseUrl: (process.env.CRICKET_API_BASE_URL || 'https://api.cricapi.com/v1').replace(/\/+$/, ''),
    cacheTtlMs: Math.max(60_000, Number(process.env.CRICKET_CACHE_TTL_MS || 300_000)),
    timeoutMs: Number(process.env.CRICKET_API_TIMEOUT_MS || 6000)
  }
};
