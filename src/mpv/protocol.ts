import type { LookupSegment } from './lookup';

const SCHEMA_VERSION = 1;

type LookupSuccess = {
  schemaVersion: 1;
  ok: true;
  text: string;
  segments: Array<LookupSegment>;
};

type LookupError = {
  schemaVersion: 1;
  ok: false;
  error: { code: string; message: string };
};

export type LookupResponse = LookupSuccess | LookupError;

export async function handleLookupRequest(
  input: string,
  lookup: (
    text: string,
    assText?: string,
    format?: 'popup'
  ) => Promise<Array<LookupSegment>>
): Promise<{ exitCode: 0 | 1; response: LookupResponse }> {
  let request: unknown;
  try {
    request = JSON.parse(input);
  } catch {
    return failure('INVALID_REQUEST', 'Request must be valid JSON.');
  }

  if (!isRecord(request) || request.schemaVersion !== SCHEMA_VERSION) {
    return failure(
      'UNSUPPORTED_SCHEMA',
      `Only schema version ${SCHEMA_VERSION} is supported.`
    );
  }

  if (
    typeof request.text !== 'string' ||
    request.text.length === 0 ||
    request.text.length > 2000
  ) {
    return failure(
      'INVALID_REQUEST',
      'Text must be a non-empty string of at most 2000 characters.'
    );
  }

  if (
    request.assText !== undefined &&
    (typeof request.assText !== 'string' || request.assText.length > 10000)
  ) {
    return failure(
      'INVALID_REQUEST',
      'ASS text must be a string of at most 10000 characters.'
    );
  }

  if (request.format !== undefined && request.format !== 'popup') {
    return failure('INVALID_REQUEST', 'Format must be "popup" if specified.');
  }

  try {
    const segments = await lookup(
      request.text,
      request.assText,
      request.format
    );
    return {
      exitCode: 0,
      response: {
        schemaVersion: SCHEMA_VERSION,
        ok: true,
        text: request.text,
        segments,
      },
    };
  } catch {
    return failure('LOOKUP_FAILED', 'Dictionary lookup failed.');
  }
}

function failure(
  code: string,
  message: string
): { exitCode: 1; response: LookupError } {
  return {
    exitCode: 1,
    response: {
      schemaVersion: SCHEMA_VERSION,
      ok: false,
      error: { code, message },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
