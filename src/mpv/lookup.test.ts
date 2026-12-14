import type { KanjiResult } from '@birchill/jpdict-idb';
import { describe, expect, it } from 'vitest';

import type { WordSearchResult } from '../background/search-result';

import { getLookupText, segmentSubtitle } from './lookup';

const makeResult = (
  surface: string,
  headword: string,
  reading: string,
  gloss: string
): WordSearchResult => ({
  type: 'words',
  matchLen: surface.length,
  more: false,
  data: [
    {
      id: 1,
      k: [{ ent: headword, match: true }],
      r: [{ ent: reading, match: true, romaji: '' }],
      s: [{ g: [{ str: gloss }], match: true, pos: ['n'] }],
      matchLen: surface.length,
    },
  ],
});

const makeKanjiResult = (character: string): KanjiResult => ({
  c: character,
  r: { on: ['ジ'], kun: ['あざ'] },
  m: ['character', 'letter'],
  m_lang: 'en',
  rad: { x: { r: 39, c: '子', na: ['こ'], m: ['child'], m_lang: 'en' } },
  refs: { nelson_c: 1281 },
  misc: { sc: 6, gr: 1, freq: 485 },
  comp: [],
  cf: [],
});

describe('segmentSubtitle', () => {
  it('preserves punctuation and emits selectable dictionary words', async () => {
    const results = new Map([
      [
        '知らない言葉です。」',
        makeResult('知らない', '知る', 'しる', 'to know'),
      ],
      ['言葉です。」', makeResult('言葉', '言葉', 'ことば', 'word')],
    ]);

    const segments = await segmentSubtitle({
      text: '「知らない言葉です。」',
      searchWords: async (input) => results.get(input) ?? null,
    });

    expect(segments).toEqual([
      { type: 'text', text: '「' },
      {
        type: 'word',
        text: '知らない',
        entries: [
          {
            headword: '知る',
            reading: 'しる',
            partsOfSpeech: ['n'],
            senses: [['to know']],
          },
        ],
      },
      {
        type: 'word',
        text: '言葉',
        entries: [
          {
            headword: '言葉',
            reading: 'ことば',
            partsOfSpeech: ['n'],
            senses: [['word']],
          },
        ],
      },
      { type: 'text', text: 'です。」' },
    ]);
  });

  it('returns one text segment when no words are recognized', async () => {
    const segments = await segmentSubtitle({
      text: 'Hello 123',
      searchWords: async () => null,
    });

    expect(segments).toEqual([{ type: 'text', text: 'Hello 123' }]);
  });

  it('returns browser-style kanji data separately from word entries', async () => {
    const result = makeResult('字', '字', 'じ', 'character');

    const segments = await segmentSubtitle({
      text: '字',
      searchWords: async () => result,
      searchKanji: async () => [makeKanjiResult('字')],
    });
    const word = segments[0];

    expect(word.type).toBe('word');
    if (word.type !== 'word') {
      throw new Error('Expected a word segment');
    }
    expect(word.entries).toEqual([
      {
        headword: '字',
        reading: 'じ',
        partsOfSpeech: ['n'],
        senses: [['character']],
      },
    ]);
    expect(word.kanjiEntries).toEqual([
      expect.objectContaining({
        c: '字',
        hanViet: 'TỰ',
        m: ['character', 'letter'],
        misc: { sc: 6, gr: 1, freq: 485 },
      }),
    ]);
  });

  it('returns kanji data when there is no standalone word entry', async () => {
    const segments = await segmentSubtitle({
      text: '字',
      searchWords: async () => null,
      searchKanji: async () => [makeKanjiResult('字')],
    });

    expect(segments).toEqual([
      {
        type: 'word',
        text: '字',
        entries: [],
        kanjiEntries: [expect.objectContaining({ c: '字', hanViet: 'TỰ' })],
      },
    ]);
  });

  it('includes the raw popup data only when asked to', async () => {
    const result = makeResult('字', '字', 'じ', 'character');
    const kanji = makeKanjiResult('字');
    const options = {
      text: '字',
      searchWords: async () => result,
      searchKanji: async () => [kanji],
    };

    const [plain] = await segmentSubtitle(options);
    expect(plain).not.toHaveProperty('popup');

    const [withPopup] = await segmentSubtitle({
      ...options,
      includePopupData: true,
    });
    expect(withPopup).toMatchObject({
      type: 'word',
      popup: {
        words: result,
        kanji: { type: 'kanji', data: [kanji], matchLen: 1 },
      },
    });
  });

  it('includes popup data with no words for a kanji-only segment', async () => {
    const kanji = makeKanjiResult('字');

    const segments = await segmentSubtitle({
      text: '字',
      searchWords: async () => null,
      searchKanji: async () => [kanji],
      includePopupData: true,
    });

    expect(segments[0]).toMatchObject({
      type: 'word',
      popup: { words: null, kanji: { type: 'kanji', data: [kanji] } },
    });
  });
});

describe('getLookupText', () => {
  it('removes positioned kana-only furigana events', async () => {
    const text = [
      '漫画 重かったでしょ。ごめん。',
      'まんが',
      '(佐藤) いいよ。兄貴が→',
      'あにき',
    ].join('\n');
    const assText = [
      '{\\pos(350,120)}漫画 重かったでしょ。ごめん。',
      '{\\pos(170,70)}まんが',
      '{\\pos(520,300)}(佐藤) いいよ。兄貴が→',
      '{\\pos(650,250)}あにき',
    ].join('\n');

    expect(
      await getLookupText({
        text,
        assText,
        searchWords: async (input) => {
          if (input.startsWith('漫画')) {
            return makeResult('漫画', '漫画', 'まんが', 'manga');
          }
          if (input.startsWith('兄貴')) {
            return makeResult('兄貴', '兄貴', 'あにき', 'older brother');
          }
          return null;
        },
      })
    ).toBe('漫画 重かったでしょ。ごめん。\n(佐藤) いいよ。兄貴が→');
  });

  it('removes ruby that excludes trailing okurigana', async () => {
    const text = 'かたおも\n片思いを成就させたという';
    const assText = [
      '{\\pos(400,300)}かたおも',
      '{\\pos(500,360)}片思いを成就させたという',
    ].join('\n');

    await expect(
      getLookupText({
        text,
        assText,
        searchWords: async (input) =>
          input.startsWith('片思い')
            ? makeResult('片思い', '片思い', 'かたおもい', 'unrequited love')
            : null,
      })
    ).resolves.toBe('片思いを成就させたという');
  });

  it('keeps positioned kana-only dialogue that is not a kanji reading', async () => {
    const text = 'ああいうふうに\n相手の気持ちを気にするような→';
    const assText = [
      '{\\pos(500,400)}ああいうふうに',
      '{\\pos(500,460)}相手の気持ちを気にするような→',
    ].join('\n');

    await expect(
      getLookupText({
        text,
        assText,
        searchWords: async (input) => {
          if (input.startsWith('相手')) {
            return makeResult('相手', '相手', 'あいて', 'companion');
          }
          if (input.startsWith('気持ち')) {
            return makeResult('気持ち', '気持ち', 'きもち', 'feeling');
          }
          return null;
        },
      })
    ).resolves.toBe(text);
  });

  it('keeps unpositioned kana-only dialogue', async () => {
    const text = '兄貴が来た\nありがとう';

    await expect(
      getLookupText({ text, assText: text, searchWords: async () => null })
    ).resolves.toBe(text);
  });
});
