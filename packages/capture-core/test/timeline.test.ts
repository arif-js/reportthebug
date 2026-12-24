import { describe, expect, it } from 'vitest';
import { assembleBundle, buildTimeline, type CapturedEvent } from '../src/index.js';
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
