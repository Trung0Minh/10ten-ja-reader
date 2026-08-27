import { describe, expect, it } from 'vitest';

import { FlatFileKanjiDatabase } from './flat-file-kanji';

describe('FlatFileKanjiDatabase', () => {
  it('expands radicals, components, and related kanji like the browser database', async () => {
    const records = [
      {
        c: '子',
        r: { on: ['シ'], kun: ['こ'] },
        m: ['child'],
        rad: { x: 39 },
        refs: {},
        misc: { sc: 3 },
      },
      {
        c: '字',
        r: { on: ['ジ'], kun: ['あざ'] },
        m: ['character'],
        rad: { x: 39 },
        refs: { nelson_c: 1281 },
        misc: { sc: 6, gr: 1 },
        comp: '⼦⼧',
        cf: '子',
      },
    ];
    const kanjiDict = records
      .map((record) => JSON.stringify(record) + '\n')
      .join('');
    const childOffset = 0;
    const characterOffset = JSON.stringify(records[0]).length + 1;
    const database = new FlatFileKanjiDatabase({
      kanjiDict,
      kanjiIndex: `子,${childOffset}\n字,${characterOffset}\n`,
      radicalDict: [
        JSON.stringify({
          id: '039',
          r: 39,
          b: '⼦',
          k: '子',
          s: 3,
          na: ['こ'],
          m: ['child'],
        }),
        JSON.stringify({
          id: '040',
          r: 40,
          b: '⼧',
          k: '宀',
          s: 3,
          na: ['うかんむり'],
          m: ['roof'],
        }),
      ].join('\n'),
    });

    await expect(
      database.getKanji({ kanji: ['字'], lang: 'en' })
    ).resolves.toEqual([
      expect.objectContaining({
        c: '字',
        m_lang: 'en',
        rad: { x: { r: 39, c: '⼦', na: ['こ'], m: ['child'], m_lang: 'en' } },
        comp: [
          expect.objectContaining({ c: '⼦', is_rad: true }),
          expect.objectContaining({ c: '⼧', m: ['roof'] }),
        ],
        cf: [expect.objectContaining({ c: '子', m: ['child'] })],
      }),
    ]);
  });
});
