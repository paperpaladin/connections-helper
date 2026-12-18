#!/usr/bin/env python3
"""Draws the toolbar icon: a two by two grid in the game's four category
colours, easiest to hardest, reading left to right and top to bottom the way
the board stacks solved rows.

    python3 dev/make-icons.py

Writes icons/<size>.png. Run it again if the palette in tokens.js changes.
There is no image library on this machine, so the PNG is written by hand;
it is a handful of flat rectangles, which is well within what that is
reasonable for.
"""
import os
import struct
import zlib

# --connections-yellow, -green, -blue, -maroon, straight out of tokens.js
COLOURS = [(0xF9, 0xDF, 0x6D), (0xA0, 0xC3, 0x5A), (0xB0, 0xC4, 0xEF), (0xBA, 0x81, 0xC5)]
SIZES = [16, 32, 48, 96, 128]
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'icons')


def write_png(path, width, height, rows):
    raw = b''.join(b'\x00' + bytes(v for px in row for v in px) for row in rows)

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data
                + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


def draw(size):
    # Proportions that survive being shrunk to 16px: a thin margin, a gap of
    # the same width, and corners rounded only when there are pixels to spare.
    margin = max(1, round(size * 0.07))
    gap = max(1, round(size * 0.06))
    cell = (size - 2 * margin - gap) / 2
    radius = 0 if size < 32 else max(1, round(cell * 0.18))

    cells = []
    for index, colour in enumerate(COLOURS):
        col, row = index % 2, index // 2
        x0 = margin + col * (cell + gap)
        y0 = margin + row * (cell + gap)
        cells.append((x0, y0, x0 + cell, y0 + cell, colour))

    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            px = (0, 0, 0, 0)
            cx, cy = x + 0.5, y + 0.5
            for x0, y0, x1, y1, colour in cells:
                if not (x0 <= cx <= x1 and y0 <= cy <= y1):
                    continue
                if radius:
                    # Only the corner squares need the distance check.
                    dx = max(x0 + radius - cx, cx - (x1 - radius), 0)
                    dy = max(y0 + radius - cy, cy - (y1 - radius), 0)
                    if dx and dy and (dx * dx + dy * dy) > radius * radius:
                        continue
                px = colour + (255,)
                break
            row.append(px)
        rows.append(row)
    return rows


os.makedirs(OUT, exist_ok=True)
for size in SIZES:
    path = os.path.join(OUT, f'{size}.png')
    write_png(path, size, size, draw(size))
    print(f'  icons/{size}.png  {os.path.getsize(path)} bytes')
