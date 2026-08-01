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
            hanViet: 'TRI, TRÍ',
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
            hanViet: 'NGÔN DIỆP, DIẾP',
            partsOfSpeech: ['n'],
            senses: [['word']],
          },
          {
            headword: '言',
            hanViet: 'NGÔN',
            kanji: '言',
            partsOfSpeech: [],
            senses: [],
          },
          {
            headword: '葉',
            hanViet: 'DIỆP, DIẾP',
            kanji: '葉',
            partsOfSpeech: [],
            senses: [],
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

  it('appends one standalone entry for every kanji in a compound', async () => {
    const results = new Map([
      ['漫画', makeResult('漫画', '漫画', 'まんが', 'manga')],
      ['画', makeResult('画', '画', 'が', 'picture')],
    ]);

    const segments = await segmentSubtitle({
      text: '漫画',
      searchWords: async (input) => results.get(input) ?? null,
    });
    const word = segments[0];

    expect(word.type).toBe('word');
    if (word.type !== 'word') {
      throw new Error('Expected a word segment');
    }
    expect(
      word.entries.map((entry) => ({
        headword: entry.headword,
        kanji: entry.kanji,
      }))
    ).toEqual([
      { headword: '漫画', kanji: undefined },
      { headword: '漫', kanji: '漫' },
      { headword: '画', kanji: '画' },
    ]);
    expect(word.entries[1]).toEqual({
      headword: '漫',
      hanViet: 'MẠN, MAN',
      kanji: '漫',
      partsOfSpeech: [],
      senses: [],
    });
  });
});

describe('getLookupText', () => {
  it('removes positioned kana-only furigana events', () => {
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

    expect(getLookupText({ text, assText })).toBe(
      '漫画 重かったでしょ。ごめん。\n(佐藤) いいよ。兄貴が→'
    );
  });

  it('keeps unpositioned kana-only dialogue', () => {
    const text = '兄貴が来た\nありがとう';

    expect(getLookupText({ text, assText: text })).toBe(text);
  });
});
