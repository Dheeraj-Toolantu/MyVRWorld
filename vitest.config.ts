import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30000, hookTimeout: 60000, env: { LOG_LEVEL: 'error', DATA_DIR: path.join(os.tmpdir(), 'virtualverse-test'), RATE_SCALE: '50', JWT_SECRET: 'test-only-secret-test-only-secret-000' } } });
