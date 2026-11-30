#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Сборка data/<год>.json из чекпоинтов кроулера (crawl_state/*.jsonl).

Формат года: {"v":1, "u":"<дата>", "n":<фильмов с ключом ru>, "f": {"<норм-название>": [рейтинг, idКП, тип, жанры, страны]}}
Ключи: нормализованное русское название + оригинальное (если есть и отличается).
Также: data/ids.json (жанры/страны id->название) и data/manifest.json.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kp_crawl import norm, STATE, DATA

from datetime import date


def better(cur, new):
    """Коллизия норм-ключа (два разных фильма с одинаковым названием в одном
    году — например, «Курьер» 2026): приоритет записи с рейтингом КП;
    0 — «в каталоге есть, рейтинга нет», такую запись вытесняет рейтинг."""
    if (cur[0] or 0) == 0 and (new[0] or 0) > 0:
        return new
    return cur


def put(f, key, item):
    if key in f:
        f[key] = better(f[key], item)
    else:
        f[key] = item


def main():
    os.makedirs(DATA, exist_ok=True)
    years = {}
    ids = {'genres': {}, 'countries': {}}
    for fn in sorted(os.listdir(STATE)):
        if not fn.endswith('.jsonl'):
            continue
        year = int(fn.replace('year_', '').replace('.jsonl', ''))
        f = {}
        n = 0
        with open(os.path.join(STATE, fn), encoding='utf-8') as fh:
            for line in fh:
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                kid, ru, en, r, typ, gids, cids, yr = rec
                item = [r, kid, typ, gids, cids]
                kru = norm(ru) if ru else ''
                ken = norm(en) if en else ''
                if kru:
                    put(f, kru, item)
                    n += 1
                if ken and ken != kru:
                    put(f, ken, item)
        if not f:
            continue
        yf = year  # файл года собираем из записей, отнесённых кроулером к этому году
        out = {'v': 1, 'u': date.today().isoformat(), 'n': n, 'f': f}
        path = os.path.join(DATA, '%d.json' % yf)
        old = None
        if os.path.exists(path):
            try:
                with open(path, encoding='utf-8') as fh:
                    old = json.load(fh)
            except (ValueError, OSError):
                old = None
        if old and old.get('n') == n and old.get('f') == f:
            # рейтинг не изменился — не переписываем файл и не обновляем u,
            # иначе каждый recent-прогон переписывает все 140 годов в гите
            out = old
            print('%d: без изменений' % yf)
        else:
            with open(path, 'w', encoding='utf-8') as fh:
                json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
            print('%d: %d фильмов, %d ключей' % (yf, n, len(f)))
        years[str(yf)] = {'u': out['u'], 'n': n}
    mpath = os.path.join(DATA, 'manifest.json')
    manifest = {'v': 1, 'u': date.today().isoformat(), 'years': years}
    old_manifest = None
    if os.path.exists(mpath):
        try:
            with open(mpath, encoding='utf-8') as fh:
                old_manifest = json.load(fh)
        except (ValueError, OSError):
            old_manifest = None
    if old_manifest and old_manifest.get('years') == years:
        manifest = old_manifest
    data = json.dumps(manifest, ensure_ascii=False, separators=(',', ':'))
    existing = ''
    if os.path.exists(mpath):
        with open(mpath, encoding='utf-8') as fh:
            existing = fh.read()
    if data != existing:
        with open(mpath, 'w', encoding='utf-8') as fh:
            fh.write(data)
    print('manifest.json: %d годов (изменён: %s)' % (len(years), data != existing))


if __name__ == '__main__':
    main()
