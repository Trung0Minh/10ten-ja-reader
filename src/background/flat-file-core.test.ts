import { describe, expect, it } from 'vitest';

import { FlatFileWordDatabase } from './flat-file-core';

describe('FlatFileWordDatabase', () => {
  it('looks up and expands a word record from the flat-file index', async () => {
    const record = JSON.stringify({
      k: ['言葉'],
      r: ['ことば'],
      s: [{ g: ['word', 'language'], pos: ['n'] }],
    });
    const database = new FlatFileWordDatabase({
      wordDict: `${record}\n`,
      wordIndex: '言葉,0\n',
    });

    const result = await database.getWords({ input: '言葉', maxResults: 5 });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 0,
      k: [{ ent: '言葉', match: true, matchRange: [0, 2] }],
      r: [{ ent: 'ことば', match: true }],
      s: [
        { g: [{ str: 'word' }, { str: 'language' }], match: true, pos: ['n'] },
      ],
    });
  });

  it('returns no results for a missing index entry', async () => {
    const database = new FlatFileWordDatabase({
      wordDict: '',
      wordIndex: '言葉,0\n',
    });

    await expect(
      database.getWords({ input: '字幕', maxResults: 5 })
    ).resolves.toEqual([]);
  });
});
