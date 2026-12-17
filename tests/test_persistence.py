"""Ensayos aislados de migración, restauración y paginación del historial."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from backend.persistence import BatchConflict, InvalidCursor, Repository, SCHEMA_VERSION


def backup(source: Path, destination: Path) -> None:
    with closing(sqlite3.connect(source)) as src, closing(sqlite3.connect(destination)) as dst:
        src.backup(dst)


def snapshot(path: Path):
    with closing(sqlite3.connect(path)) as con:
        return con.execute('PRAGMA user_version').fetchone()[0], list(con.iterdump())


class PersistenceTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.repo = Repository(self.root/'working.sqlite3')

    def test_upgrade_phase_one_copy_and_restore(self):
        original = self.root/'phase1.sqlite3'
        # Esquema y datos sintéticos de Fase 1, independientes del DDL nuevo.
        old = dict(id='old', created='2026-01-01T00:00:00+00:00', filename='Ríos.jpg',
                   scores=[], latency_ms=3.0, gradcam=None)
        with closing(sqlite3.connect(original)) as con, con:
            con.executescript("""
                CREATE TABLE history (id TEXT PRIMARY KEY, created TEXT NOT NULL,
                    filename TEXT NOT NULL, result TEXT NOT NULL);
                CREATE TABLE batches (key TEXT PRIMARY KEY, digest TEXT NOT NULL);
                CREATE TABLE batch_items (key TEXT NOT NULL, position INTEGER NOT NULL,
                    result_id TEXT NOT NULL, PRIMARY KEY (key, position));
                INSERT INTO batches VALUES ('first', 'fingerprint');
                INSERT INTO batch_items VALUES ('first', 0, 'old');
            """)
            con.execute('INSERT INTO history VALUES (?,?,?,?)',
                        ('old', old['created'], old['filename'], json.dumps(old, ensure_ascii=False)))
        baseline = snapshot(original)
        backup(original, self.repo.path)
        backup(self.repo.path, self.root/'before.sqlite3')
        self.repo.migrate()
        migrated = snapshot(self.repo.path)
        self.assertEqual(migrated[0], SCHEMA_VERSION)
        self.repo.migrate()
        self.assertEqual(migrated, snapshot(self.repo.path))
        self.assertEqual(self.repo.page(), ([old], None))
        self.assertEqual(self.repo.previous_result(('first', 0)), old)
        self.repo.register_batch('first', 'fingerprint')
        with self.assertRaises(BatchConflict):
            self.repo.register_batch('first', 'another')
        self.repo.save({**old, 'id':'new'})
        self.assertEqual(len(self.repo.page()[0]), 2)
        backup(self.root/'before.sqlite3', self.repo.path)
        self.assertEqual(snapshot(self.repo.path), baseline)
        self.assertEqual(snapshot(original), baseline)
        with closing(self.repo.connect()) as con:
            self.assertEqual(con.execute('PRAGMA integrity_check').fetchone()[0], 'ok')

    def test_incompatible_schema_is_not_marked_or_partially_migrated(self):
        with closing(self.repo.connect()) as con:
            con.execute('CREATE TABLE history (id TEXT PRIMARY KEY, created TEXT, filename TEXT)')
            for version in (0, SCHEMA_VERSION, SCHEMA_VERSION + 1):
                con.execute(f'PRAGMA user_version = {version}')
                before = snapshot(self.repo.path)
                with self.assertRaises(RuntimeError):
                    self.repo.migrate()
                self.assertEqual(snapshot(self.repo.path), before)

    def test_stable_boundary_deleted_between_pages_and_new_head(self):
        self.repo.migrate()
        for i in range(10):
            self.repo.save(dict(id=str(i), created='2026-01-01', filename='patch.jpg'))
        rows, cursor = self.repo.page(3)
        self.assertEqual([r['id'] for r in rows], ['9','8','7'])
        self.repo.delete('7')
        self.repo.save(dict(id='10', created='2026-01-02', filename='new.jpg'))
        tail, end = self.repo.page(10, cursor)
        self.assertEqual([r['id'] for r in tail], list('6543210'))
        self.assertIsNone(end)
        for invalid in ('', '!!', 'e30', 'WzEsMl0', 'x'*513):
            with self.subTest(cursor=invalid), self.assertRaises(InvalidCursor):
                self.repo.page(cursor=invalid)

    def test_query_plans(self):
        self.repo.migrate()
        with closing(self.repo.connect()) as con:
            for where, params in [('', ()), (' WHERE (created, id) < (?, ?)', ('2026', 'id'))]:
                sql = 'SELECT created, id, result FROM history' + where
                sql += ' ORDER BY created DESC, id DESC LIMIT 201'
                plan = ' '.join(row[3] for row in con.execute('EXPLAIN QUERY PLAN ' + sql, params))
                self.assertIn('history_created_id', plan)
                self.assertNotIn('TEMP B-TREE', plan)
