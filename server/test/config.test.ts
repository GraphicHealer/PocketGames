import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('fails closed in production without allowed origins', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(
      /ALLOWED_ORIGINS/,
    );
  });

  it('starts in production with explicit origins', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://example.github.io',
    } as NodeJS.ProcessEnv);
    expect(config.allowedOrigins).toEqual(['https://example.github.io']);
  });

  it('defaults to the vite dev origin outside production', () => {
    const config = loadConfig({ NODE_ENV: 'development' } as NodeJS.ProcessEnv);
    expect(config.allowedOrigins).toContain('http://localhost:5173');
  });

  it('parses comma-separated origins with whitespace', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      ALLOWED_ORIGINS: ' https://a.example , https://b.example ',
    } as NodeJS.ProcessEnv);
    expect(config.allowedOrigins).toEqual(['https://a.example', 'https://b.example']);
  });

  it('does not trust proxy forwarding headers by default', () => {
    const config = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    expect(config.trustProxy).toBe(false);
  });

  it('rejects invalid numeric configuration', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', PORT: 'abc' } as NodeJS.ProcessEnv)).toThrow();
  });
});
