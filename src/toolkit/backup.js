import { guarded, ok, rows } from './common.js';

const HOURS = 3_600_000;

// Turns what the server reports into findings. Kept apart, so every case can be tested.
export function review(s, now = Date.now()) {
  const problems = []; const good = [];
  const archiving = s.archive_mode !== 'off' && (s.archive_command || s.archive_library);
  const failing = s.last_failed_time && (!s.last_archived_time || new Date(s.last_failed_time) > new Date(s.last_archived_time));
  if (s.fsync === 'off') problems.push('fsync is off: a power cut can destroy the whole database.');
  if (s.full_page_writes === 'off') problems.push('full_page_writes is off: a crash can damage pages beyond repair.');
  if (!archiving) problems.push(s.archive_mode === 'off' ? 'The change log (WAL) is not archived from this server, so it cannot be put back to a chosen moment, unless your provider handles that outside of PostgreSQL.' : 'archive_mode is on, but no archive_command or archive_library is set: the change log piles up on this server.');
  else if (failing) problems.push(`Archiving the change log fails: ${s.failed_count} times, last at ${new Date(s.last_failed_time).toISOString()}. The disk can fill up, and going back to a chosen moment stops before that point.`);
  else if (!s.last_archived_time) problems.push('Archiving is set up, but nothing has been archived since the statistics were last reset.');
  else if (now - new Date(s.last_archived_time) > 24 * HOURS) problems.push(`The last piece of the change log was archived ${Math.round((now - new Date(s.last_archived_time)) / HOURS)} hours ago. Fine if nothing was written since. Otherwise look into it.`);
  else good.push(`The change log is archived, last at ${new Date(s.last_archived_time).toISOString()}.`);
  if (archiving && s.archive_timeout === '0') problems.push('archive_timeout is 0: on a quiet database, the latest changes can wait for hours before they are archived.');
  for (const slot of s.slots) if (!slot.active) problems.push(`The replication slot ${slot.name} is not in use and holds back ${slot.held ?? 'an unknown amount'} of change log. Remove it if its replica or tool is gone.`);
  if (Number(s.replicas)) good.push(`${s.replicas} live ${Number(s.replicas) === 1 ? 'copy follows' : 'copies follow'} this server. That helps when it breaks, but a wrong DELETE is copied too: it is not a backup.`);
  if (Number(s.base_backups)) good.push('A base backup is running right now.');
  return { problems, good };
}

export function register(mcp) {
  mcp.tool(
    'backup_check',
    'Check what this server shows about its backups: archiving of the change log, failures, replicas and forgotten replication slots. Use it before a risky change, or when someone asks whether the data is safe. '
    + 'Returns a summary, the problems, what looks good, and questions to ask a person. It cannot see pg_dump jobs, disk snapshots or backups by a hosting provider, so a clean result does not prove that a backup exists. '
    + 'On a replica it only says to ask the main server. Use database_doctor for the health of tables and indexes.',
    {},
    guarded('backup_check', async () => {
      const [s] = await rows(`
        SELECT (SELECT json_object_agg(name, setting) FROM pg_settings WHERE name IN ('archive_mode', 'archive_library', 'archive_timeout', 'wal_level', 'fsync', 'full_page_writes')) AS settings,
          -- The command can hold a password, so only whether it is set leaves the server.
          coalesce(nullif(current_setting('archive_command', true), ''), '(disabled)') <> '(disabled)' AS archive_command,
          a.last_archived_time, a.last_failed_time, a.failed_count, pg_is_in_recovery() AS replica,
          (SELECT count(*) FROM pg_stat_replication) AS replicas, (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'walsender' AND query ILIKE 'BASE_BACKUP%') AS base_backups
        FROM pg_stat_archiver a`);
      if (s.replica) return ok({ summary: 'This is a replica. Ask the main server: its archiving is what counts.' });
      const slots = await rows('SELECT slot_name AS name, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS held FROM pg_replication_slots');
      const { problems, good } = review({ ...s, ...s.settings, slots });
      return ok({
        summary: problems.length ? `${problems.length} ${problems.length === 1 ? 'thing needs' : 'things need'} a look.` : 'Nothing looks wrong from inside the database.',
        problems, good,
        not_visible_from_here: 'Nightly pg_dump jobs, disk snapshots and backups by a hosting provider leave no trace in PostgreSQL. Ask who runs them, and where they are kept.',
        ask_a_person: ['When was a backup last restored as a test? Only a restore proves that it works.', 'Is a copy kept somewhere else, in a different account?', 'How much work may be lost, and how long may a restore take?'],
      });
    }),
  );
}
