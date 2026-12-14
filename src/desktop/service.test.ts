import { describe, expect, it, vi } from 'vitest';

import type { FlatFileWordDatabase } from '../background/flat-file-core';
import type { FlatFileKanjiDatabase } from '../background/flat-file-kanji';
import { lookupSubtitle } from '../mpv/lookup';

import { createLookup, parseServiceArgs, takeRequestLine } from './service';

vi.mock('../mpv/lookup', () => ({
  lookupSubtitle: vi.fn<typeof lookupSubtitle>(async () => []),
}));

describe('parseServiceArgs', () => {
  it('requires explicit dictionary and socket paths', () => {
    expect(
      parseServiceArgs([
        '--data-dir',
        '/repo/data',
        '--socket',
        '/run/user/1000/10ten.sock',
      ])
    ).toEqual({
      dataDirectory: '/repo/data',
      socketPath: '/run/user/1000/10ten.sock',
    });

    expect(() => parseServiceArgs(['--data-dir', '/repo/data'])).toThrow(
      'Missing required --socket argument.'
    );
  });
});

describe('takeRequestLine', () => {
  it('waits for a complete newline-delimited request', () => {
    expect(takeRequestLine('{"schemaVersion":1')).toBeNull();
    expect(
      takeRequestLine('{"schemaVersion":1,"text":"漫画"}\nignored')
    ).toEqual('{"schemaVersion":1,"text":"漫画"}');
  });
});

describe('createLookup', () => {
  it('passes the ASS text and popup format through to the lookup', async () => {
    const database = {} as FlatFileWordDatabase;
    const kanjiDatabase = {} as FlatFileKanjiDatabase;

    await createLookup({ database, kanjiDatabase })(
      '漫画',
      '{\\fs10}ruby',
      'popup'
    );

    expect(lookupSubtitle).toHaveBeenCalledWith({
      text: '漫画',
      assText: '{\\fs10}ruby',
      database,
      kanjiDatabase,
      includePopupData: true,
    });
  });
});
