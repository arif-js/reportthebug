import { describe, expect, it } from 'vitest';
import { assembleBundle, buildTimeline, describeRequest, getGraphqlInfo, isFailedRequest, type CapturedEvent, type NetworkEntry } from '../src/index.js';
import { ENV, GENERATOR, log, request, step } from './helpers.js';

describe('test 6: timeline merge orders video, replay, logs and requests by the shared clock', () => {
  it('merges every kind in time order', () => {
    const origin = 1_766_000_000_000;
    const events: CapturedEvent[] = [
      log(origin + 300, 'Uncaught TypeError: x is undefined', 'error'),
      request(origin + 250, 'n1', 'http://localhost:4173/api/cart', 500),
      step(origin + 200, 's1'),
      { kind: 'dom', t: origin + 100, data: { type: 4, timestamp: origin + 100, data: { href: 'http://localhost:4173/shop', width: 1280, height: 720 } } },
      { kind: 'dom', t: origin + 101, data: { type: 2, timestamp: origin + 101, data: { node: {}, initialOffset: { top: 0, left: 0 } } } },
      { kind: 'layout-shift', t: origin + 350, data: { id: 'l1', t: origin + 350, value: 0.3, hadRecentInput: true, sources: [{ selector: '#details' }] } },
    ];
    const bundle = assembleBundle({
      kind: 'report',
      events,
      environment: ENV,
      generator: GENERATOR,
      video: { id: 'v1', t: origin + 50, mimeType: 'video/webm', file: 'video.webm' },
      screenshots: [{ id: 'sh1', t: origin + 400, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' }],
    });
    const timeline = buildTimeline(bundle);
    expect(timeline.map((i) => i.kind)).toEqual(['video', 'page', 'replay', 'step', 'network', 'console', 'layout-shift', 'screenshot']);
    const times = timeline.map((i) => i.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(timeline.find((i) => i.kind === 'network')!.label).toBe('GET /api/cart → 500 in 20 ms');
    expect(timeline.find((i) => i.kind === 'step')!.label).toBe('Clicked button “Save”');
    expect(timeline.find((i) => i.kind === 'console')!.level).toBe('error');
  });

  it('breaks ties by kind so a step comes before the request it caused', () => {
    const t = 5000;
    const bundle = assembleBundle({ kind: 'report', events: [request(t, 'n1', 'http://x/a'), step(t, 's1'), log(t, 'hi')], environment: ENV, generator: GENERATOR });
    expect(buildTimeline(bundle).map((i) => i.kind)).toEqual(['step', 'network', 'console']);
    expect(bundle.network[0]!.stepId).toBe('s1');
  });
});

describe('GraphQL error detection', () => {
  const baseNet = (overrides: Partial<NetworkEntry>): NetworkEntry => ({
    id: 'g1',
    t: 1000,
    type: 'fetch',
    method: 'POST',
    url: 'https://api.example.com/graphql',
    status: 200,
    durationMs: 40,
    requestHeaders: { 'content-type': 'application/json' },
    responseHeaders: { 'content-type': 'application/json' },
    ...overrides,
  });

  it('flags HTTP 200 GraphQL responses with errors and includes explicit operationName', () => {
    const entry = baseNet({
      requestBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ operationName: 'CreateOrder', query: 'mutation CreateOrder { createOrder { id } }' }) },
      responseBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ data: null, errors: [{ message: 'Out of stock' }] }) },
    });
    expect(getGraphqlInfo(entry)).toEqual({ operationName: 'CreateOrder', errors: ['Out of stock'] });
    expect(isFailedRequest(entry)).toBe(true);
    expect(describeRequest(entry)).toBe('POST /graphql [CreateOrder] → 200 (GraphQL error: Out of stock) in 40 ms');
  });

  it('extracts operationName from query text when not provided separately', () => {
    const entry = baseNet({
      requestBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ query: 'mutation CheckoutCart($id: ID!) { checkout(id: $id) { ok } }' }) },
      responseBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ data: { checkout: null }, errors: [{ message: 'Card declined' }] }) },
    });
    expect(getGraphqlInfo(entry)).toEqual({ operationName: 'CheckoutCart', errors: ['Card declined'] });
    expect(isFailedRequest(entry)).toBe(true);
  });

  it('handles batched GraphQL arrays', () => {
    const entry = baseNet({
      requestBody: {
        kind: 'json',
        mimeType: 'application/json',
        text: JSON.stringify([
          { operationName: 'GetUser', query: 'query GetUser { me { id } }' },
          { query: 'query GetOrders { orders { id } }' },
          { query: 'query GetCart { cart { id } }' },
        ]),
      },
      responseBody: {
        kind: 'json',
        mimeType: 'application/json',
        text: JSON.stringify([
          { data: { me: { id: '1' } } },
          { data: null, errors: [{ message: 'Orders timeout' }] },
        ]),
      },
    });
    expect(getGraphqlInfo(entry)).toEqual({ operationName: 'GetUser, GetOrders (+1)', errors: ['Orders timeout'] });
    expect(isFailedRequest(entry)).toBe(true);
  });

  it('keeps successful GraphQL responses as not failed while extracting operationName', () => {
    const entry = baseNet({
      requestBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ operationName: 'Ping', query: 'query Ping { ping }' }) },
      responseBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ data: { ok: true } }) },
    });
    expect(getGraphqlInfo(entry)).toEqual({ operationName: 'Ping', errors: [] });
    expect(isFailedRequest(entry)).toBe(false);
    expect(describeRequest(entry)).toBe('POST /graphql [Ping] → 200 in 40 ms');
  });

  it('does not falsely flag ordinary REST HTTP 200 responses with an errors array', () => {
    const entry = baseNet({
      url: 'https://api.example.com/api/validate',
      requestBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ email: 'test@example.com' }) },
      responseBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ errors: ['bad'] }) },
    });
    expect(getGraphqlInfo(entry)).toBeUndefined();
    expect(isFailedRequest(entry)).toBe(false);
  });
});
