/** A fake fetch for unit tests: records every call and answers from a handler. */

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** The body as text, when it was a string. */
  text?: string;
  /** The body as bytes, when it was binary. */
  bytes?: Uint8Array;
  /** The JSON body, when the text parses as JSON. */
  json?: unknown;
}

export type FakeHandler = (call: RecordedCall, index: number) => Response | Promise<Response>;

export interface FakeFetch {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  calls: RecordedCall[];
}

export function createFakeFetch(handler: FakeHandler): FakeFetch {
  const calls: RecordedCall[] = [];
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: RecordedCall = { url: String(input), method: (init.method ?? 'GET').toUpperCase(), headers };
    if (typeof init.body === 'string') {
      call.text = init.body;
      try {
        call.json = JSON.parse(init.body);
      } catch {}
    } else if (init.body instanceof Uint8Array) {
      call.bytes = init.body;
    } else if (init.body instanceof ArrayBuffer) {
      call.bytes = new Uint8Array(init.body);
    }
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { fetch, calls };
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Answers calls in order from a list; fails the test if more calls come than answers. */
export function sequence(...answers: Array<() => Response>): FakeHandler {
  return (_call, index) => {
    const answer = answers[index];
    if (!answer) throw new Error(`Unexpected extra fetch call number ${index + 1}`);
    return answer();
  };
}
