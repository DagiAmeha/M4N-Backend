import { describe, it, expect } from '@jest/globals';
import { validateProductionEnvironment } from '../src/config/production.js';

const configured = (): NodeJS.ProcessEnv => ({
  MONGODB_URI: 'mongodb://localhost/church',
  JWT_SECRET: 'a'.repeat(64),
  BASE_URL: 'https://api.example.org',
  PAYMENT_RETURN_URL: 'https://example.org/#/payment-result',
  UPLOAD_PUBLIC_URL: 'https://api.example.org/uploads',
  UPLOAD_DIR: process.platform === 'win32' ? 'C:\\church-data\\uploads' : '/home/church-data/uploads',
  CORS_ORIGINS: 'https://example.org,https://admin.example.org',
  CHAPA_SECRET: 'test-secret',
  FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"example"}',
});

describe('production startup settings', () => {
  it('accepts a complete production deployment configuration', () => {
    expect(() => validateProductionEnvironment(configured())).not.toThrow();
  });
  it('fails before startup with missing configuration', () => {
    expect(() => validateProductionEnvironment({})).toThrow('MONGODB_URI is required');
  });
  it('rejects insecure secrets, wrong URL paths and web-accessible private storage', () => {
    expect(() => validateProductionEnvironment({ ...configured(), JWT_SECRET: 'secret-keying' })).toThrow('JWT_SECRET');
    expect(() => validateProductionEnvironment({ ...configured(), BASE_URL: 'https://api.example.org/api' })).toThrow('BASE_URL');
    expect(() => validateProductionEnvironment({ ...configured(), UPLOAD_DIR: '/home/user/public_html/uploads' })).toThrow('UPLOAD_DIR');
    expect(() => validateProductionEnvironment({ ...configured(), CORS_ORIGINS: '*' })).toThrow('CORS_ORIGINS');
  });
});
