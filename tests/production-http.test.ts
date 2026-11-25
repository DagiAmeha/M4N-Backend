import { jest, describe, it, expect } from '@jest/globals';
import request from 'supertest';

process.env.NODE_ENV = 'production';
process.env.CORS_ORIGINS = 'https://web.example.org';
jest.unstable_mockModule('../src/config/firebase.js', () => ({ default: { auth: () => ({}) } }));
const { default: app } = await import('../src/app.js');

describe('production HTTP configuration', () => {
  it('permits the configured website and denies browser CORS to other origins', async () => {
    const allowed = await request(app).get('/health').set('Origin', 'https://web.example.org');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://web.example.org');
    const blocked = await request(app).get('/health').set('Origin', 'https://other.example.org');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    expect((await request(app).get('/health')).status).toBe(200);
  });
  it('reports unavailable readiness before a database connection', async () => {
    expect((await request(app).get('/ready')).status).toBe(503);
  });
  it('serves payment results without authentication', async () => {
    const result = await request(app).get('/payment-result?status=success');
    expect(result.status).toBe(200);
    expect(result.text).toContain('Payment completed');
    expect(result.headers['cache-control']).toBe('no-store');
  });
  it('hides internal error details on oversized JSON requests', async () => {
    const logging = jest.spyOn(console, 'error').mockImplementation(() => {});
    const result = await request(app).post('/api/auth/session').send({ large: 'x'.repeat(110000) });
    logging.mockRestore();
    expect(result.status).toBe(413);
    expect(result.body.stack).toBeUndefined();
    expect(result.body.message).toBe('Unable to complete the request');
  });
});
