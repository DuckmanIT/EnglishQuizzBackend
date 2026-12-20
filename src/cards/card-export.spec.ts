import { toCardCsv } from './card-export.js';
import { parseCardImport } from './card-import.js';

const card = (term: string, extra: object = {}) => ({
  term,
  definition: 'nghĩa',
  phonetic: null,
  partOfSpeech: null,
  example: null,
  exampleTrans: null,
  note: null,
  context: null,
  ...extra,
});

describe('toCardCsv', () => {
  it('writes a header, a BOM and quoted cells', () => {
    expect(
      toCardCsv([card('say "hi"', { definition: 'chào, hỏi', note: 'a\nb' })]),
    ).toBe(
      '﻿term,definition,phonetic,partOfSpeech,example,exampleTrans,note,context\r\n' +
        '"say ""hi""","chào, hỏi",,,,,"a\nb",\r\n',
    );
  });

  it('keeps spreadsheets from running cells as formulas', () => {
    expect(toCardCsv([card('=1+1'), card('-ing')])).toContain("\r\n'-ing,");
  });

  it('survives a round trip through the import', () => {
    const cards = [
      card('=SUM(A1)', { definition: '+84', note: '@home, "x"' }),
      card('-ing', { example: "'tis fine", exampleTrans: 'dòng 1\ndòng 2' }),
      card("'=already quoted"),
      card('a;b c - d', { phonetic: '/x/', partOfSpeech: 'noun' }),
      card('handle', { context: 'Khi handle nó, phải nhẹ tay.' }),
    ];
    const parsed = parseCardImport(toCardCsv(cards), { hasHeader: true });
    expect(parsed.errors).toEqual([]);
    expect(
      parsed.cards.map(({ line: _line, ...rest }) => card('', rest)),
    ).toEqual(cards);
  });

  it('exports an empty deck as just the header', () => {
    expect(toCardCsv([]).trim().split('\r\n')).toHaveLength(1);
  });
});
