import { describe, expect, it } from 'vitest';
import { isOriginAllowed, loadConfig } from '../src/config.js';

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

describe('isOriginAllowed', () => {
  it('matches exact origins in production only', () => {
    const prod = loadConfig({
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://example.github.io',
    } as NodeJS.ProcessEnv);
    expect(isOriginAllowed('https://example.github.io', prod)).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', prod)).toBe(false);
    expect(isOriginAllowed('http://evil.example', prod)).toBe(false);
  });

  it('accepts any localhost port outside production', () => {
    const dev = loadConfig({ NODE_ENV: 'development' } as NodeJS.ProcessEnv);
    expect(isOriginAllowed('http://localhost:15199', dev)).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:8080', dev)).toBe(true);
    expect(isOriginAllowed('http://evil.example', dev)).toBe(false);
    expect(isOriginAllowed('https://localhost.evil.example', dev)).toBe(false);
    expect(isOriginAllowed('not a url', dev)).toBe(false);
  });
});
