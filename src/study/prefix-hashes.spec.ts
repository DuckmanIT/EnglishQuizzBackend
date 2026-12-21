import { describe, expect, it } from 'vitest';
import { vietnameseAnswers } from './answer-check.js';
import {
  hashPrefix,
  PREFIX_CAP,
  prefixHashes,
  prefixKey,
} from './prefix-hashes.js';

/** What the frontend does with a typed text: on track when its prefix hash is in the list. */
const onTrack = (typed: string, hashes: string[], salt: string) => {
  const key = prefixKey(typed);
  return hashes.includes(
    hashPrefix(salt, [...key].slice(0, PREFIX_CAP).join('')),
  );
};

describe('prefixKey', () => {
  it('drops tone marks, case and punctuation, keeps one space at the end', () => {
    expect(prefixKey('  Cầm, Xử LÝ')).toBe('cam xu ly');
    expect(prefixKey('Đường  ')).toBe('duong ');
    expect(prefixKey("e-mail it's")).toBe('email its');
  });
});

describe('prefixHashes', () => {
  const salt = 'salt1';

  it('accepts every prefix of the word, and nothing else', () => {
    const hashes = prefixHashes(['take over (v)'.replace(' (v)', '')], salt);
    for (const typed of ['t', 'Take', 'take ', 'take o', 'TAKE OVER']) {
      expect(onTrack(typed, hashes, salt)).toBe(true);
    }
    for (const typed of ['tk', 'take  x', 'take over ', 'take overs', 'o']) {
      expect(onTrack(typed, hashes, salt)).toBe(false);
    }
  });

  it('accepts any meaning, with or without tone marks', () => {
    const hashes = prefixHashes(vietnameseAnswers('cầm, xử lý (việc)'), salt);
    for (const typed of [
      'cầm',
      'cam',
      'xu l',
      'xử lý',
      'xu ly viec',
      'cam xu',
    ]) {
      expect(onTrack(typed, hashes, salt)).toBe(true);
    }
    expect(onTrack('cầm nắm', hashes, salt)).toBe(false);
  });

  it('is sorted, without repeats, and differs from one salt to the next', () => {
    const hashes = prefixHashes(['apple', 'apples'], salt);
    expect(hashes).toEqual([...hashes].sort());
    expect(hashes).toHaveLength(6);
    expect(hashes.every((hash) => /^[0-9a-f]{8}$/.test(hash))).toBe(true);
    expect(prefixHashes(['apple'], 'salt2')).not.toEqual(
      prefixHashes(['apple'], salt),
    );
  });

  it('stops at PREFIX_CAP: a longer text is on track while its first part is', () => {
    const sentence =
      'I would like a cup of tea with milk and two sugars, please.';
    const hashes = prefixHashes([sentence], salt);
    expect(hashes).toHaveLength(PREFIX_CAP);
    expect(onTrack(sentence, hashes, salt)).toBe(true);
    expect(onTrack(`${sentence} whatever`, hashes, salt)).toBe(true);
    expect(onTrack('I would like a cup of coffee', hashes, salt)).toBe(false);
  });
});
