import { CATALOGUE } from './catalogue.js';

describe('CATALOGUE', () => {
  it('has the ids and prices agreed with the frontend', () => {
    const prices = Object.fromEntries(
      CATALOGUE.map(({ id, price }) => [id, price]),
    );
    expect(prices).toEqual({
      'streak-shield': 100,
      'avatar-snail': 0,
      'avatar-cloud': 0,
      'avatar-cactus': 40,
      'avatar-dumpling': 40,
      'avatar-flashcard': 40,
      'avatar-sprout': 40,
      'avatar-teapot': 80,
      'avatar-kite': 80,
      'avatar-pencil': 80,
      'avatar-iced-tea': 80,
      'avatar-gecko': 120,
      'avatar-buffalo': 120,
      'avatar-paper-boat': 120,
      'avatar-lantern': 200,
      'avatar-leaf-hat': 200,
      'avatar-bookworm': 300,
      'avatar-moon': 300,
      'bg-paper': 0,
      'bg-rain': 60,
      'bg-sunset': 60,
      'bg-terraces': 100,
      'bg-harbour': 100,
      'bg-bamboo': 100,
      'bg-library': 150,
      'bg-starry': 150,
      'bg-fireflies': 200,
      'bg-lanterns': 200,
    });
    expect(CATALOGUE).toHaveLength(28); // no id twice
  });

  it('puts every item in the slot its id says', () => {
    for (const { id, type } of CATALOGUE) {
      const prefix = { AVATAR: 'avatar-', BACKGROUND: 'bg-' };
      if (type !== 'STREAK_SHIELD') expect(id).toContain(prefix[type]);
    }
  });
});
