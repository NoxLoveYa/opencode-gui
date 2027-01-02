# Orchestrator storage

`database.ts` owns `<dataDir>/openchamber.sqlite` on the server. Watch,
lead history and Squad open separate connections lazily and close only their
own connection. `schema.ts` reserves `watch_`, `lead_`, `pools`, `pool_` and
`board_`.
Search can rebuild `message-search.sqlite` independently. OpenCode owns
its own database.

## Why writers take the lock before reading

WAL lets readers see the last commit during a write. `BEGIN IMMEDIATE` waits
up to three seconds for the writer across processes, before a read can pin a
snapshot that SQLite cannot upgrade. Keep callbacks synchronous. Finish the
transaction before notifying another service or asking it to write.

## First open after upgrade

Stop old writers before upgrading. The first writer checks `user_version`
again under the lock, creates the schema and imports `watch/watch.sqlite`,
`leads/history.sqlite` and `pools.sqlite` if present. Each source uses a
query-only snapshot. SQLite can still open WAL sidecars on a clean shutdown.
Keep row order, event and decision sequences, and their high-water marks:
an old quota cursor must never hide a new event. Inline squad facts move
into `pool_facts` in order.

The version commits with all three imports. Failure rolls back the schema
and data and propagates to the caller. Fix the source and retry. Once the
version commits, retained originals cannot repopulate deleted records on
restart. Future schema changes belong here, never in a feature's opener.

## Snapshot before an upgrade

An older build refuses a file with a newer `user_version`. Before upgrading a
file that already holds data (version 1 to 12), `snapshot.ts` writes
`openchamber.v<old>-backup.sqlite` beside it, with the same permissions. The
upgrade holds the write lock while a second connection runs `VACUUM INTO`, so
the copy includes the WAL and no other process can change the data meanwhile.
It is written under a temporary name, flushed and renamed, so it is complete or
absent. An existing snapshot is never overwritten or deleted: identical data
reuses it, different data (a downgrade, more work, another upgrade) goes to
`...-backup-2.sqlite`, then `-3`. A fresh database gets none.

If the snapshot cannot be written (full disk, no rights), the upgrade does not
happen. The file stays at its old version, the log says so, and Watch, lead
history and Squads answer 503 until a later open succeeds. An older build can
still open the file.

### Going back to an older build

Fork builds v2.11.1-fork.1 to v2.12.1-fork.3 read version 9.

1. Quit OpenChamber (tray menu, Quit) and stop any `openchamber serve` that uses
   the same data folder.
2. Open the data folder: `~/.config/openchamber`, or `OPENCHAMBER_DATA_DIR`.
3. Move `openchamber.sqlite`, `openchamber.sqlite-wal` and
   `openchamber.sqlite-shm` (whichever exist) into a folder of your choice. A
   leftover `-wal` file beside the restored database would damage it.
4. Rename `openchamber.v9-backup.sqlite` to `openchamber.sqlite`. With several
   backups, the highest number is the newest.
5. Install and start the older build.

Lost: everything Watch, lead history and Squads (squads, reports and their
attachments, board marks) recorded after the upgrade. Session chats are
OpenCode's and are not affected. The files moved in step 3 hold the newer data;
no tool merges it back.

## Upgrades

Version 8 splits each owner snapshot into one `lead_pool_rows` record per
squad, preserving newest-first fallback order. The squad body stays canonical.
`pool_schedule` is a revision-matched projection, never an independent
source of claims. Both migrations and regular writes commit atomically.

Version 9 adds `pool_artifacts` without rewriting squads. A report and its
attachments commit in the same transaction. Deleting a squad also deletes its
attachments, including on connections with SQLite foreign keys disabled.
An owner deletion can precede the last worker report. The same transaction
removes the bytes and records the affected squad IDs in
`pool_artifact_revocations` so late reports cannot recreate the files.

Version 13 adds `board_marks`, what an owner has judged on its board
(`../work-board/`). It starts empty. Versions 10 to 12 existed only in
development. A file from then can hold unused `area_`, `landing_` and `budget_`
tables, which nothing reads.
