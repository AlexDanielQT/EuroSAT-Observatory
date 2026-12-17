"""Configuración local compartida por la API y el ciclo de vida."""
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent
ASSETS = BASE / 'assets'
DIST = BASE.parent / 'frontend' / 'dist'
DB = Path(os.getenv('EUROSAT_DB', BASE / 'historial.sqlite3'))

LIMIT = 10 * 1024 * 1024
MAX_BATCH = 12
MAX_PAGE = 200
CPU_THREADS = min(4, os.cpu_count() or 1)
