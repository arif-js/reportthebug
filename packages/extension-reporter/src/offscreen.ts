/**
 * Offscreen document: records the tab as WebM with MediaRecorder. Extensions can only record a
 * tab from a document, not from the service worker. The video is stored in the extension's
 * IndexedDB; it is saved as its own file only when the user chooses to.
 */
import { videos } from './lib/idb.js';

let recorder: MediaRecorder | undefined;
let chunks: Blob[] = [];
let startedAt = 0;
let stream: MediaStream | undefined;

chrome.runtime.onMessage.addListener((message: { type: string; target?: string; streamId?: string; id?: string }, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;
  if (message.type === 'bc:offscreen-start' && message.streamId) {
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: message.streamId } } as unknown as MediaTrackConstraints,
        });
        chunks = [];
        startedAt = Date.now();
        const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
        recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.start(1000);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }
  if (message.type === 'bc:offscreen-stop' && message.id) {
    const id = message.id;
    if (!recorder) {
      sendResponse({ ok: false, error: 'No video is being recorded.' });
      return false;
    }
    const r = recorder;
    const finish = async (): Promise<void> => {
      stream?.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: 'video/webm' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const endedAt = Date.now();
      await videos.put({ id, mimeType: 'video/webm', bytes, startedAt, endedAt });
      recorder = undefined;
      chunks = [];
      sendResponse({ ok: true, size: bytes.byteLength, startedAt, endedAt });
    };
    // Closing the tab ends the recording by itself. Then no stop event comes any more.
    if (r.state === 'inactive') void finish();
    else {
      r.onstop = () => void finish();
      r.stop();
    }
    return true;
  }
  return false;
});
