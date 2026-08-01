import { describe, expect, it } from 'vitest';

import { parseServiceArgs, takeRequestLine } from './service';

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
