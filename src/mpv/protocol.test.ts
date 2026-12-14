import { describe, expect, it } from 'vitest';

import { handleLookupRequest } from './protocol';

describe('handleLookupRequest', () => {
  it('returns a versioned success response', async () => {
    let receivedAssText: string | undefined;
    const result = await handleLookupRequest(
      JSON.stringify({
        schemaVersion: 1,
        text: '言葉\nことば',
        assText: '{\\pos(100,100)}言葉\n{\\pos(100,70)}ことば',
      }),
      async (text, assText) => {
        receivedAssText = assText;
        return [{ type: 'text', text }];
      }
    );

    expect(receivedAssText).toBe('{\\pos(100,100)}言葉\n{\\pos(100,70)}ことば');
    expect(result).toEqual({
      exitCode: 0,
      response: {
        schemaVersion: 1,
        ok: true,
        text: '言葉\nことば',
        segments: [{ type: 'text', text: '言葉\nことば' }],
      },
    });
  });

  it('passes the requested format to the lookup', async () => {
    let receivedFormat: string | undefined;
    const result = await handleLookupRequest(
      JSON.stringify({ schemaVersion: 1, text: '言葉', format: 'popup' }),
      async (_text, _assText, format) => {
        receivedFormat = format;
        return [];
      }
    );

    expect(receivedFormat).toBe('popup');
    expect(result.exitCode).toBe(0);

    await expect(
      handleLookupRequest(
        JSON.stringify({ schemaVersion: 1, text: '言葉', format: 'other' }),
        async () => []
      )
    ).resolves.toMatchObject({
      exitCode: 1,
      response: { error: { code: 'INVALID_REQUEST' } },
    });
  });

  it('rejects malformed and unsupported requests consistently', async () => {
    await expect(
      handleLookupRequest('{', async () => [])
    ).resolves.toMatchObject({
      exitCode: 1,
      response: {
        schemaVersion: 1,
        ok: false,
        error: { code: 'INVALID_REQUEST' },
      },
    });

    await expect(
      handleLookupRequest(
        JSON.stringify({ schemaVersion: 2, text: '言葉' }),
        async () => []
      )
    ).resolves.toMatchObject({
      exitCode: 1,
      response: {
        schemaVersion: 1,
        ok: false,
        error: { code: 'UNSUPPORTED_SCHEMA' },
      },
    });
  });

  it('converts lookup failures to a stable error response', async () => {
    const result = await handleLookupRequest(
      JSON.stringify({ schemaVersion: 1, text: '言葉' }),
      async () => {
        throw new Error('dictionary unavailable');
      }
    );

    expect(result).toEqual({
      exitCode: 1,
      response: {
        schemaVersion: 1,
        ok: false,
        error: { code: 'LOOKUP_FAILED', message: 'Dictionary lookup failed.' },
      },
    });
  });
});
