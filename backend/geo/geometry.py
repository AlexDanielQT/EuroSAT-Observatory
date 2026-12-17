"""Cuadrícula UTM métrica. Todas las coordenadas geográficas de la API son lon, lat."""
from functools import lru_cache
from math import ceil
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat
from pyproj import Transformer

Size = Annotated[int, Field(strict=True, ge=1, le=2048)]
Box = tuple[float, float, float, float]
Point = tuple[float, float]
STEP = 64
PIXEL = 10


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class Center(Input):
    lon: FiniteFloat = Field(strict=True, gt=-180, lt=180)
    lat: FiniteFloat = Field(strict=True, gt=-80, lt=84)
    width: Size = 512
    height: Size = 512


Coordinate = Annotated[float, Field(strict=True)]


class Rectangle(Input):
    bbox: tuple[Coordinate, Coordinate, Coordinate, Coordinate]


Selection = Center | Rectangle


class Grid(BaseModel):
    epsg: int
    bbox: Box
    geographic_bbox: Box
    width: int
    height: int
    pixel_size: int = PIXEL
    transform: tuple[float, int, int, float, int, int]
    patches: int
    vertices: list[list[Point]]


def _crs(lon: float, lat: float) -> int:
    if not (-180 < lon < 180 and -80 < lat < 84):
        raise HTTPException(422, 'La región supera los límites de UTM o cruza el antimeridiano.')
    zone = int((lon + 180) // 6) + 1
    if 56 <= lat < 64 and 3 <= lon < 12:
        zone = 32
    if lat >= 72 and 0 <= lon < 42:
        zone = 31 if lon < 9 else 33 if lon < 21 else 35 if lon < 33 else 37
    return (32600 if lat >= 0 else 32700) + zone


def _one_zone(bounds: Box, epsg: int):
    west, south, east, north = bounds
    if west >= east or south >= north or east - west >= 180:
        raise HTTPException(422, 'Revise el orden de los límites. No se admite cruzar el antimeridiano.')
    for lon in (west, east):
        for lat in (south, north, *(y for y in (56, 64, 72) if south < y < north)):
            if _crs(lon, lat) != epsg:
                raise HTTPException(422, 'La extensión debe quedar dentro de una sola zona y hemisferio UTM.')


@lru_cache(maxsize=32)
def _projection(source: int, dest: int) -> Transformer:
    return Transformer.from_crs(source, dest, always_xy=True)


def grid(selection: Selection) -> Grid:
    if isinstance(selection, Center):
        epsg = _crs(selection.lon, selection.lat)
        cx, cy = _projection(4326, epsg).transform(selection.lon, selection.lat)
        w, h = selection.width, selection.height
    else:
        bounds = selection.bbox
        epsg = _crs(bounds[0], bounds[1])
        _one_zone(bounds, epsg)
        west, south, east, north = _projection(4326, epsg).transform_bounds(*bounds, densify_pts=51)
        cx, cy = (west + east) / 2, (south + north) / 2
        w, h = (east - west) / PIXEL, (north - south) / PIXEL

    width, height = STEP * ceil(w / STEP), STEP * ceil(h / STEP)
    if min(width, height) < STEP or max(width, height) > 2048:
        raise HTTPException(422, 'La extensión ajustada debe medir entre 64 y 2048 píxeles por eje.')
    left, top = cx - width * PIXEL / 2, cy + height * PIXEL / 2
    box = (left, top - height * PIXEL, left + width * PIXEL, top)
    inverse = _projection(epsg, 4326)
    geographic = inverse.transform_bounds(*box, densify_pts=51)
    _one_zone(geographic, epsg)
    # Los vecinos comparten vértices exactos incluso en mapas de latitudes altas.
    vertices = [[inverse.transform(left + x * PIXEL, top - y * PIXEL)
                 for x in range(0, width + 1, STEP)] for y in range(0, height + 1, STEP)]
    return Grid(epsg=epsg, bbox=box, geographic_bbox=geographic, width=width, height=height,
                transform=(left, PIXEL, 0, top, 0, -PIXEL),
                patches=(width // STEP) * (height // STEP), vertices=vertices)
