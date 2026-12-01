import type { Env } from '../env';
import { collect } from './collector';
import { gtfsDatasets } from './datasets/gtfs';
import type { Dataset } from './datasets/types';
import { flushScheduleNotifications, publishCapture } from './publication';

export async function poll(kind: 'schedule' | 'realtime', env: Env) {
  if (String(env.COLLECTION_ENABLED) !== 'true') {
    console.log(JSON.stringify({ event: 'collection_skipped', job: kind }));
    return;
  }
  if (!env.LTA_DATAMALL_ACCOUNT_KEY) {
    console.error('Collection failed: missing account key');
    throw new Error('Collection failed: missing account key');
  }

  let datasets: Dataset[];
  if (kind === 'schedule') {
    datasets = [gtfsDatasets.schedule];
  } else if (kind === 'realtime') {
    datasets = [gtfsDatasets.service_alerts, gtfsDatasets.trip_updates];
  } else {
    console.error('Collection skipped: unrecognized cron');
    throw new Error('Collection skipped: unrecognized cron');
  }

  // Independent feeds continue after another feed fails. Only sanitized fields are logged.
  const outcomes = await Promise.all(
    datasets.map(async (dataset) => {
      let stage: 'collection' | 'publication' = 'collection';
      try {
        const capture = await collect(
          dataset,
          env.LTA_DATAMALL_ACCOUNT_KEY,
          env.SNAPSHOTS,
        );
        if (String(env.GTFS_PUBLICATION_ENABLED) === 'true') {
          stage = 'publication';
          await publishCapture(capture, env.SNAPSHOTS, env.GTFS_PUBLIC);
        }
        console.log(
          JSON.stringify({
            event: 'capture_success',
            feed_kind: dataset.kind,
            capture_id: capture.capture_id,
            sha256: capture.sha256,
            byte_length: capture.byte_length,
            published: String(env.GTFS_PUBLICATION_ENABLED) === 'true',
          }),
        );
        return true;
      } catch {
        console.error(
          JSON.stringify({
            event: 'capture_failure',
            feed_kind: dataset.kind,
            stage,
          }),
        );
        return false;
      }
    }),
  );
  if (String(env.GTFS_NOTIFICATION_ENABLED) === 'true') {
    if (String(env.GTFS_PUBLICATION_ENABLED) !== 'true') {
      throw new Error('Schedule notifications require public GTFS publication');
    }
    await flushScheduleNotifications(env.SNAPSHOTS, env.GITHUB_ACCESS_TOKEN);
  }
  if (outcomes.some((succeeded) => !succeeded)) {
    throw new Error('One or more DataMall captures failed');
  }
}
