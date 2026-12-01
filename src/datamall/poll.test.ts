import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../env';
import { collect } from './collector';
import { poll } from './poll';
import { publishCapture } from './publication';

vi.mock('./collector', () => ({ collect: vi.fn() }));
vi.mock('./publication', () => ({
  publishCapture: vi.fn(),
  flushScheduleNotifications: vi.fn(),
}));
const env = {
  COLLECTION_ENABLED: 'true',
  SCHEDULE_CRON: '0 20 * * *',
  REALTIME_CRON: '*/2 * * * *',
  LTA_DATAMALL_ACCOUNT_KEY: 'dummy',
  SNAPSHOTS: {},
} as unknown as Env;
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
describe('polling', () => {
  it('does not collect until explicitly enabled', async () => {
    await poll('schedule', { ...env, COLLECTION_ENABLED: 'false' });
    expect(collect).not.toHaveBeenCalled();
  });
  it('isolates realtime feed failures and sanitizes logs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.mocked(collect)
      .mockRejectedValueOnce(new Error('signed-url-secret'))
      .mockResolvedValueOnce({
        capture_id: 'id',
        sha256: 'hash',
        byte_length: 5,
      } as Awaited<ReturnType<typeof collect>>);
    await expect(poll('realtime', env)).rejects.toThrow(
      'One or more DataMall captures failed',
    );
    expect(collect).toHaveBeenCalledTimes(2);
    expect(vi.mocked(collect).mock.calls.map((call) => call[0].kind)).toEqual([
      'service_alerts',
      'trip_updates',
    ]);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(
      'signed-url-secret',
    );
  });
  it('reports capture publication status and the stage of a failure', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(collect).mockResolvedValue({
      capture_id: 'capture-1',
      sha256: 'hash',
      byte_length: 5,
    } as Awaited<ReturnType<typeof collect>>);
    vi.mocked(publishCapture).mockRejectedValueOnce(
      new Error('signed-url-secret'),
    );
    await expect(
      poll('schedule', { ...env, GTFS_PUBLICATION_ENABLED: 'true' }),
    ).rejects.toThrow('One or more DataMall captures failed');
    expect(JSON.parse(errors.mock.calls[0][0])).toEqual({
      event: 'capture_failure',
      feed_kind: 'schedule',
      stage: 'publication',
    });
    await poll('schedule', { ...env, GTFS_PUBLICATION_ENABLED: 'true' });
    expect(JSON.parse(logs.mock.calls[0][0])).toMatchObject({
      event: 'capture_success',
      feed_kind: 'schedule',
      published: true,
    });
    expect(JSON.stringify(errors.mock.calls)).not.toContain(
      'signed-url-secret',
    );
  });
});
