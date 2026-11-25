import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const createUser = jest.fn<(...args: any[]) => Promise<any>>();
const verifyIdToken = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../src/modules/auth/auth.service.js', () => ({ AuthService: { createUser } }));
jest.unstable_mockModule('../src/config/firebase.js', () => ({ default: { auth: () => ({ verifyIdToken }) } }));
jest.unstable_mockModule('../src/modules/users/user.service.js', () => ({
  UserService: { toResponse: () => ({ id: 'verified-uid', username: 'Member', role: 'user' }) },
}));
const { AuthController } = await import('../src/modules/auth/auth.controller.js');

const response = () => {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

describe('public registration identity and privileges', () => {
  beforeEach(() => {
    verifyIdToken.mockResolvedValue({ uid: 'verified-uid', email: 'verified@example.org' });
    createUser.mockResolvedValue({ password: 'HASH_MUST_NOT_BE_RETURNED' });
  });
  it('requires Firebase authentication', async () => {
    const res = response();
    await AuthController.register({ headers: {}, body: {} } as any, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(createUser).not.toHaveBeenCalled();
  });
  it('uses verified identity and strips admin and paid-access fields', async () => {
    const res = response();
    await AuthController.register({ headers: { authorization: 'Bearer test-token' }, body: {
      username: 'Member', password: 'password123', phone_number: '+251912345678',
      firebaseUid: 'someone-else', email: 'spoofed@example.org', role: 'admin', is_admin: true, is_premium: true,
    } } as any, res);
    expect(createUser).toHaveBeenCalledWith({ username: 'Member', password: 'password123',
      phone_number: '+251912345678', firebaseUid: 'verified-uid', email: 'verified@example.org', role: 'user' });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('HASH_MUST_NOT_BE_RETURNED');
  });
});
