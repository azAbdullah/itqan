import { describe, expect, it } from 'vitest';
import { audioConstraints, byDay, clockText, keepMic, keepNoise, recordingId, recordType, savedMic, savedNoise, savedRate, sizeText, type RecordingInfo } from './recordings';

const r = (day: string, page: number, at: number, size = 1000): RecordingInfo =>
  ({ id: recordingId(day, page, at), day, page, at, ms: 1000, type: 'audio/webm', size });

describe('recordings on the device', () => {
  it('ids sort by day, page and time', () => {
    const ids = [recordingId('2026-12-04', 31, 20), recordingId('2026-12-04', 5, 99), recordingId('2026-12-03', 600, 1)];
    expect([...ids].sort()).toEqual([ids[2], ids[1], ids[0]]);
  });
  it('groups by day, newest first, and adds up the size', () => {
    const g = byDay([r('2026-12-03', 1, 5), r('2026-12-04', 2, 7, 3000), r('2026-12-04', 1, 9)]);
    expect(g.days.map(([d, rs]) => [d, rs.map((x) => x.page)])).toEqual([['2026-12-04', [1, 2]], ['2026-12-03', [1]]]);
    expect(g.bytes).toBe(5000);
  });
  it('records Opus where it can, MP4 on Safari, nothing when neither works', () => {
    expect(recordType(() => true)).toBe('audio/webm;codecs=opus');
    expect(recordType((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(recordType(() => false)).toBeNull();
  });
  it('keeps only a known speed', () => {
    expect(savedRate({ getItem: () => '1.5' })).toBe(1.5);
    expect(savedRate({ getItem: () => '3' })).toBe(1);
    expect(savedRate({ getItem: () => null })).toBe(1);
    expect(sizeText(2_500_000)).toBe('2.4 م.ب');
  });
});

describe('recording clock, microphone and noise', () => {
  it('shows minutes and seconds', () => {
    expect(clockText(0)).toBe('٠:٠٠');
    expect(clockText(155_900)).toBe('٢:٣٥');
    expect(clockText(3_725_000)).toBe('٦٢:٠٥');
  });
  it('noise suppression is off until turned on; the microphone is remembered', () => {
    const m = new Map<string, string>(), store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(savedNoise(store)).toBe(false);
    keepNoise(store, true);
    expect(savedNoise(store)).toBe(true);
    expect(savedMic(store)).toBe('');
    keepMic(store, 'bt-1');
    expect(savedMic(store)).toBe('bt-1');
  });
  it('always tells the browser about noise suppression, and asks for the chosen microphone only', () => {
    expect(audioConstraints('', false)).toEqual({ noiseSuppression: false });
    expect(audioConstraints('bt-1', true)).toEqual({ noiseSuppression: true, deviceId: { exact: 'bt-1' } });
  });
});
