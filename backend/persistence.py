"""SQLite local. Las migraciones no deducen procedencia de resultados anteriores."""
import base64
import binascii
from contextlib import closing
import json
from pathlib import Path
import sqlite3

from .config import MAX_PAGE


class BatchConflict(Exception):
    """La clave ya identifica otro lote."""


class ResultDeleted(Exception):
    """El usuario eliminó un resultado confirmado anteriormente."""


class InvalidCursor(Exception):
    """El cursor no contiene un límite de página válido."""


# Las bases de las versiones previas tenían user_version=0, con o sin tablas de lotes.
SCHEMA_VERSION = 1
REQUIRED_COLUMNS = {
    # Cada número indica la posición en la clave primaria (0 si no forma parte de ella).
    'history': {'id': 1, 'created': 0, 'filename': 0, 'result': 0},
    'batches': {'key': 1, 'digest': 0},
    'batch_items': {'key': 1, 'position': 2, 'result_id': 0},
}
MIGRATION_1 = (
    """CREATE TABLE IF NOT EXISTS history (
        id TEXT PRIMARY KEY, created TEXT NOT NULL, filename TEXT NOT NULL, result TEXT NOT NULL)""",
    "CREATE TABLE IF NOT EXISTS batches (key TEXT PRIMARY KEY, digest TEXT NOT NULL)",
    """CREATE TABLE IF NOT EXISTS batch_items (
        key TEXT NOT NULL, position INTEGER NOT NULL, result_id TEXT NOT NULL,
        PRIMARY KEY (key, position))""",
    "CREATE INDEX IF NOT EXISTS history_created_id ON history(created DESC, id DESC)",
)


def _encode_cursor(row: sqlite3.Row) -> str:
    data = json.dumps([row['created'], row['id']], separators=(',', ':')).encode()
    return base64.urlsafe_b64encode(data).decode('ascii').rstrip('=')


def _decode_cursor(cursor: str) -> tuple[str, str]:
    try:
        if not cursor or len(cursor) > 512:
            raise InvalidCursor
        padded = cursor + '=' * (-len(cursor) % 4)
        raw = base64.b64decode(padded, altchars=b'-_', validate=True)
        pair = json.loads(raw.decode('utf-8'))
        if not (isinstance(pair, list) and len(pair) == 2
                and all(isinstance(x, str) and x for x in pair)):
            raise InvalidCursor
        # Un texto JSON puede incluir sustitutos Unicode que SQLite no acepta.
        created, identifier = pair
        created.encode('utf-8')
        identifier.encode('utf-8')
        return created, identifier
    except (binascii.Error, ValueError) as exc:
        raise InvalidCursor from exc


def _check_schema(con: sqlite3.Connection) -> None:
    for table, required in REQUIRED_COLUMNS.items():
        columns = dict(con.execute('SELECT name, pk FROM pragma_table_info(?)', (table,)))
        if any(columns.get(name) != key for name, key in required.items()):
            raise RuntimeError(f'Esquema SQLite incompatible en {table}.')
    index = con.execute("SELECT name FROM pragma_index_info('history_created_id') ORDER BY seqno")
    if [row[0] for row in index] != ['created', 'id']:
        raise RuntimeError('Índice SQLite de historial incompatible.')


class Repository:
    def __init__(self, path: Path):
        self.path = path

    def connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.path, timeout=10)
        con.row_factory = sqlite3.Row
        return con

    def migrate(self) -> None:
        with closing(self.connect()) as con, con:
            # Reservar la escritura antes de leer la versión evita dos migraciones simultáneas.
            con.execute('BEGIN IMMEDIATE')
            version = con.execute('PRAGMA user_version').fetchone()[0]
            if version == 0:
                for statement in MIGRATION_1:
                    con.execute(statement)
            elif version != SCHEMA_VERSION:
                raise RuntimeError(f'Versión SQLite del proyecto no compatible: {version}.')
            _check_schema(con)
            if version == 0:
                con.execute('PRAGMA user_version = 1')

    def page(self, limit: int = MAX_PAGE, cursor: str | None = None) -> tuple[list[dict], str | None]:
        if not 1 <= limit <= MAX_PAGE:
            raise ValueError(f'El límite debe estar entre 1 y {MAX_PAGE}.')
        boundary = () if cursor is None else _decode_cursor(cursor)
        query = 'SELECT created, id, result FROM history'
        if boundary:
            query += ' WHERE (created, id) < (?, ?)'
        query += ' ORDER BY created DESC, id DESC LIMIT ?'
        with closing(self.connect()) as con:
            rows = con.execute(query, (*boundary, limit + 1)).fetchall()
        next_cursor = _encode_cursor(rows[limit - 1]) if len(rows) > limit else None
        return [json.loads(row['result']) for row in rows[:limit]], next_cursor

    def delete(self, identifier: str) -> None:
        with closing(self.connect()) as con, con:
            con.execute('DELETE FROM history WHERE id=?', (identifier,))

    def register_batch(self, key: str, fingerprint: str) -> None:
        with closing(self.connect()) as con, con:
            con.execute('INSERT INTO batches VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
                        (key, fingerprint))
            saved = con.execute('SELECT digest FROM batches WHERE key=?', (key,)).fetchone()
            if saved['digest'] != fingerprint:
                raise BatchConflict

    @staticmethod
    def _previous(con: sqlite3.Connection, item: tuple[str, int]) -> dict | None:
        row = con.execute('''SELECT h.result FROM batch_items b
            LEFT JOIN history h ON h.id = b.result_id
            WHERE b.key = ? AND b.position = ?''', item).fetchone()
        if row is None:
            return None
        if row['result'] is None:
            raise ResultDeleted
        return json.loads(row['result'])

    def previous_result(self, item: tuple[str, int]) -> dict | None:
        with closing(self.connect()) as con:
            return self._previous(con, item)

    def save(self, stored: dict, item: tuple[str, int] | None = None) -> dict:
        # Ni el mapa ni sus píxeles se almacenan, tampoco para reintentos.
        stored = {**stored, 'gradcam': None}
        with closing(self.connect()) as con, con:
            if item is not None:
                # Reserva y resultado se confirman en la misma transacción.
                inserted = con.execute('''INSERT INTO batch_items (key, position, result_id)
                    VALUES (?, ?, ?) ON CONFLICT(key, position) DO NOTHING''',
                    (*item, stored['id']))
                if not inserted.rowcount:
                    previous = self._previous(con, item)
                    if previous is None:
                        raise sqlite3.IntegrityError('Falta la confirmación de lote.')
                    return previous
            con.execute('INSERT INTO history (id, created, filename, result) VALUES (?,?,?,?)',
                        (stored['id'], stored['created'], stored['filename'],
                         json.dumps(stored, ensure_ascii=False)))
        return stored
