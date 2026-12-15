import { caseVariants, textSearch } from './search.js';

describe('caseVariants', () => {
  it('leaves plain ASCII to ILIKE', () => {
    expect(caseVariants('Rush HOUR')).toEqual(['rush hour']);
  });

  it('adds the casings of words with other letters', () => {
    expect(caseVariants('BẾP')).toEqual(['bếp', 'BẾP']);
    expect(caseVariants('đường')).toEqual(['đường', 'Đường', 'ĐƯỜNG']);
    expect(caseVariants('ở Đà Lạt')).toContain('ở Đà LẠT');
    expect(caseVariants('ở Đà Lạt')).toHaveLength(12);
  });

  it('stays small for long texts', () => {
    const variants = caseVariants('ở đâu đó ở đó đã đến đây');
    expect(variants).toEqual([
      'ở đâu đó ở đó đã đến đây',
      'Ở ĐÂU ĐÓ Ở ĐÓ ĐÃ ĐẾN ĐÂY',
      'Ở Đâu Đó Ở Đó Đã Đến Đây',
    ]);
  });
});

describe('textSearch', () => {
  it('escapes wildcards and covers every field', () => {
    expect(textSearch('100%_\\', ['title', 'description'])).toEqual({
      OR: [
        { title: { contains: '100\\%\\_\\\\', mode: 'insensitive' } },
        { description: { contains: '100\\%\\_\\\\', mode: 'insensitive' } },
      ],
    });
  });
});
