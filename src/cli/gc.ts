import { runChunkGc } from '../gc/chunkGc';
import { runChangelogGc, runTombstoneGc } from '../gc/tombstoneGc';
import { runNoteShareGc } from '../gc/noteShareGc';
import { env } from '../env';


const chunksRemoved = await runChunkGc();
const changesRemoved = await runChangelogGc(env.CHANGELOG_RETENTION_DAYS);
const tombstonesRemoved = await runTombstoneGc(env.TOMBSTONE_RETENTION_DAYS);
const noteSharesRemoved = await runNoteShareGc();
console.log(JSON.stringify({ chunksRemoved, tombstonesRemoved, changesRemoved, noteSharesRemoved }));
process.exit(0);
