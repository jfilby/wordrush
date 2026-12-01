import {
  loadCorpusManifest,
  seedCorpusMetadata,
  type CorpusRedis,
} from './store';

export type ScheduleCorpusJob = (job: {
  name: string;
  data: {
    cursor: number;
    version: number;
    checksum: string;
    maintain: boolean;
  };
  runAt: Date;
}) => Promise<string>;

export const queueCorpusSeed = async (options: {
  store: CorpusRedis;
  schedule: ScheduleCorpusJob;
  now?: Date;
  maintain?: boolean;
}): Promise<boolean> => {
  const metadata = seedCorpusMetadata();
  const current = await loadCorpusManifest(options.store);
  if (current?.status === 'ready') {
    // A completed newer corpus is authoritative until a later version ships.
    if (current.version >= metadata.version) {
      if (
        current.version === metadata.version &&
        current.checksum !== metadata.checksum
      ) {
        console.error(
          'Corpus content changed without advancing its version; ' +
            'bump the seed version to apply it.'
        );
      }
      return false;
    }
  }
  // Missing, interrupted, or older corpora all get a fresh seed chain.
  await options.schedule({
    name: 'corpus-seed',
    data: { cursor: 0, ...metadata, maintain: options.maintain ?? true },
    runAt: new Date((options.now?.getTime() ?? Date.now()) + 1000),
  });
  return true;
};
