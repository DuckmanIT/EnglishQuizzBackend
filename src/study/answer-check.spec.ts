import {
  gradeChoice,
  gradeTyped,
  levenshtein,
  normalizeAnswer,
  typoTolerance,
  firstMeaning,
  gradeEnglish,
  gradeSentenceExact,
  gradeVietnamese,
  maskExample,
  stripPosTag,
} from './answer-check.js';

describe('normalizeAnswer', () => {
  it('ignores case, surrounding punctuation and extra spaces', () => {
    expect(normalizeAnswer('  Good   Morning! ')).toBe('good morning');
    expect(normalizeAnswer('“don’t”')).toBe('don t');
  });

  it('treats composed and decomposed Vietnamese the same, but keeps diacritics', () => {
    const decomposed = 'quả táo'.normalize('NFD');
    expect(normalizeAnswer(decomposed)).toBe(normalizeAnswer('quả táo'));
    expect(normalizeAnswer('ban')).not.toBe(normalizeAnswer('bán'));
  });
});

describe('levenshtein', () => {
  it.each([
    ['', '', 0],
    ['abc', '', 3],
    ['kitten', 'sitting', 3],
    ['táo', 'tao', 1],
  ])('%s → %s = %i', (a, b, d) => {
    expect(levenshtein(a, b)).toBe(d);
  });
});

describe('gradeTyped', () => {
  it('rates an exact answer GOOD', () => {
    expect(gradeTyped('Apple', 'apple')).toEqual({
      correct: true,
      rating: 'GOOD',
      distance: 0,
    });
  });

  it('accepts a small typo as HARD on longer words', () => {
    expect(gradeTyped('enviroment', 'environment')).toMatchObject({
      correct: true,
      rating: 'HARD',
      distance: 1,
    });
  });

  it('allows no typo on short words', () => {
    expect(typoTolerance('cat')).toBe(0);
    expect(gradeTyped('cut', 'cat')).toMatchObject({
      correct: false,
      rating: 'AGAIN',
    });
  });

  it('rates a wrong or empty answer AGAIN', () => {
    expect(gradeTyped('banana', 'apple')).toMatchObject({
      correct: false,
      rating: 'AGAIN',
    });
    expect(gradeTyped('', 'a')).toMatchObject({
      correct: false,
      rating: 'AGAIN',
    });
  });
});

describe('gradeChoice', () => {
  it('rates a correct choice GOOD, or EASY when answered fast', () => {
    expect(gradeChoice('con mèo', 'con mèo', 8000)).toEqual({
      correct: true,
      rating: 'GOOD',
    });
    expect(gradeChoice('con mèo', 'con mèo', 1200)).toEqual({
      correct: true,
      rating: 'EASY',
    });
    expect(gradeChoice('con mèo', 'con mèo')).toEqual({
      correct: true,
      rating: 'GOOD',
    });
  });

  it('rates a wrong choice AGAIN', () => {
    expect(gradeChoice('con chó', 'con mèo', 500)).toEqual({
      correct: false,
      rating: 'AGAIN',
    });
  });
});

describe('gradeEnglish', () => {
  it.each([
    ['handle', 'handle', true],
    ['  HANDLE ', 'handle', true],
    ['look   after', 'look after', true],
    ['handle', 'handle (v)', true],
    ['run', 'run (n, v)', true],
    ['handel', 'handle', false],
    ['', 'handle', false],
    ['dont', "don't", true],
    ['well known', 'well-known', true],
    ['well-known', 'well-known', true],
    ['handles', 'handle', false],
  ])('%j for %j is %s', (answer, expected, correct) => {
    expect(gradeEnglish(answer, expected).correct).toBe(correct);
  });
});

describe('gradeVietnamese', () => {
  const definition = 'cầm, xử lý; điều khiển (máy)';
  it.each([
    ['cầm, xử lý; điều khiển (máy)', true],
    ['Cầm', true],
    ['xử lý', true],
    ['điều khiển', true],
    ['điều khiển (máy)', true],
    ['xu ly', true],
    ['XỬ LÝ.', true],
    ['dieu khien', true],
    ['cầm nắm', false],
    ['', false],
  ])('%j is %s', (answer, correct) => {
    expect(gradeVietnamese(answer, definition).correct).toBe(correct);
  });

  it('splits at "/" too', () => {
    expect(gradeVietnamese('quả táo', 'táo/quả táo').correct).toBe(true);
  });
});

describe('gradeSentenceExact', () => {
  it('ignores case, punctuation and spacing; English also accents', () => {
    expect(
      gradeSentenceExact('the  CAFÉ is open', 'The café is open.', 'en')
        .correct,
    ).toBe(true);
    expect(
      gradeSentenceExact('the cafe is open', 'The café is open.', 'en').correct,
    ).toBe(true);
    expect(
      gradeSentenceExact('the cafe is opened', 'The café is open.', 'en')
        .correct,
    ).toBe(false);
  });

  it('keeps Vietnamese tone marks', () => {
    expect(gradeSentenceExact('tôi đi học!', 'Tôi đi học.', 'vi').correct).toBe(
      true,
    );
    expect(gradeSentenceExact('toi di hoc', 'Tôi đi học.', 'vi').correct).toBe(
      false,
    );
  });
});

describe('firstMeaning / stripPosTag / maskExample', () => {
  it('takes the first meaning without parentheses', () => {
    expect(firstMeaning('cầm (bằng tay), xử lý; điều khiển')).toBe('cầm');
    expect(firstMeaning('(n) con chó')).toBe('con chó');
  });

  it('drops a part-of-speech label at the end only', () => {
    expect(stripPosTag('handle (v)')).toBe('handle');
    expect(stripPosTag('(n)')).toBe('(n)');
    expect(stripPosTag('make up (one’s mind)')).toBe('make up (one’s mind)');
  });

  it('hides the word, any case, not its other forms', () => {
    expect(maskExample('Handle it. He handles boxes; handle!', 'handle')).toBe(
      '______ it. He handles boxes; ______!',
    );
    expect(maskExample('Look after him.', 'look after')).toBe(
      '__________ him.',
    );
  });
});
