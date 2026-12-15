import { gradeExact, gradeSentence, gradeSpoken } from './answer-check.js';

describe('gradeSentence', () => {
  const short = 'She works at weekends.'; // 4 words
  const medium = "It's Wind that's a renewable source of energy."; // 8 words
  const long =
    'After a day of sightseeing in the old town, our feet were really sore.'; // 14 words

  it.each([
    [medium, 'its wind THATS a renewable   source of energy', 'GOOD', 0],
    [medium, 'It’s wind, that’s a renewable source of energy!', 'GOOD', 0],
    [medium, "It's wind that's a renewable source of power", 'HARD', 1],
    [medium, "It's wind that's renewable source of energy", 'HARD', 1],
    [medium, "It's the wind that's a renewable source of energy", 'HARD', 1],
    [medium, "It's wind that's renewable source of power", 'AGAIN', 2],
    [short, 'She works at weekends', 'GOOD', 0],
    [short, 'She works on weekends', 'AGAIN', 1],
    [
      long,
      'After a day of sightseeing in the town our feet were sore',
      'HARD',
      2,
    ],
    [long, 'After a day of sightseeing in town our feet were sore', 'AGAIN', 3],
    [
      'A well-known song about my home',
      'a well known song about my home',
      'GOOD',
      0,
    ],
    [short, '', 'AGAIN', 4],
  ])('%s / %s: %s', (expected, answer, rating, distance) => {
    expect(gradeSentence(answer, expected)).toEqual({
      correct: rating !== 'AGAIN',
      rating,
      distance,
    });
  });
});

describe('gradeExact', () => {
  it('accepts no typo, whatever the length', () => {
    expect(gradeExact('Carbon  Footprint', 'carbon footprint').rating).toBe(
      'GOOD',
    );
    expect(gradeExact('carbon footprimt', 'carbon footprint').correct).toBe(
      false,
    );
  });
});

describe('gradeSpoken', () => {
  it('takes the closest of what was heard', () => {
    expect(gradeSpoken(['sweet', 'Suite'], 'suite')).toMatchObject({
      rating: 'GOOD',
      distance: 0,
    });
    expect(gradeSpoken(['', 'street'], 'suite').correct).toBe(false);
  });
});
