import { jest, describe, it, expect } from '@jest/globals';

const sermonId = '507f1f77bcf86cd799439011';
const audioUrl = 'https://example.com/teaching.mp3';
let entitled = false;
const sermon = {
  is_premium: true,
  audio_file: audioUrl,
  toObject: () => ({ _id: sermonId, is_premium: true, audio_file: audioUrl }),
};

jest.unstable_mockModule('../src/modules/sermon/sermon.model.js', () => ({
  SermonModel: {
    findById: async () => sermon,
    findOne: async () => sermon,
  },
  CategoryModel: {},
}));
jest.unstable_mockModule('../src/modules/subscriptions/subscription.service.js', () => ({
  hasActiveSubscription: async () => entitled,
}));

const { SermonService } = await import('../src/modules/sermon/sermon.service.js');

describe('teaching audio access', () => {
  it('omits premium audio without an active subscription', async () => {
    entitled = false;
    const result = await SermonService.getSermonById(sermonId, 'user-1');
    expect(result.audio_file).toBeNull();
  });

  it('returns premium audio with an active subscription', async () => {
    entitled = true;
    const result = await SermonService.getSermonById(sermonId, 'user-1');
    expect(result.audio_file).toBe(audioUrl);
  });
});
