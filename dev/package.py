#!/usr/bin/env python3
"""Builds the installable packages, one per browser.

    python3 dev/package.py

Both come from the same source tree. What differs is the manifest, because
the two browsers disagree about how a background script is declared and
each warns about the other's spelling:

  * Chrome wants background.service_worker, and does not recognise
    background.scripts or browser_specific_settings
  * Firefox wants background.scripts, and does not recognise
    service_worker

The checked-in manifest.json carries both so that loading the folder
unpacked works in either browser while developing. The packages get a
manifest with only the keys their browser knows, so a published build
produces no warnings.

Only what the manifest actually references is included, so the tests,
harnesses and notes stay out of what people install.

An unsigned .xpi cannot be installed permanently in release Firefox; it
loads through about:debugging and goes away when Firefox quits. Signing
through addons.mozilla.org lifts that, and needs an AMO account.
"""
import copy
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')

# Pages the extension opens itself, which nothing in the manifest points at.
EXTRA_PAGES = ['popup.html']

# Anything that would reach the network. The whole promise of this extension
# is that it does not, so a build that picks one up is a failed build rather
# than a warning to scroll past.
#
# Matched on the name, not on a particular way of calling it: the earlier
# pattern wanted a word character straight after "fetch(", so fetch('...')
# with a quoted address, which is the usual way to write one, went through.
# Any absolute address counts too, which covers an image or a script pointed
# somewhere else.
NETWORK = re.compile(
    r'\bfetch\b|XMLHttpRequest|sendBeacon|navigator\.connection|'
    r'EventSource|WebSocket|WebTransport|RTCPeerConnection|importScripts|'
    r'\bimport\s*\(|new\s+Image\b|https?://')


def wanted_files(manifest):
    files = {'manifest.json'}

    for script in manifest.get('content_scripts', []):
        files.update(script.get('js', []))
        files.update(script.get('css', []))

    background = manifest.get('background', {})
    if background.get('service_worker'):
        files.add(background['service_worker'])
    files.update(background.get('scripts', []))

    files.update(manifest.get('icons', {}).values())
    action = manifest.get('action', {})
    files.update((action.get('default_icon') or {}).values())
    if action.get('default_popup'):
        files.add(action['default_popup'])
    if manifest.get('options_ui', {}).get('page'):
        files.add(manifest['options_ui']['page'])

    # Whatever those pages pull in.
    for page in set(EXTRA_PAGES) | {f for f in files if f.endswith('.html')}:
        path = os.path.join(ROOT, page)
        if not os.path.exists(path):
            continue
        files.add(page)
        source = open(path, encoding='utf-8').read()
        files.update(re.findall(r'src="([^"?]+)', source))
        files.update(re.findall(r'href="([^"?#]+\.css)', source))

    return sorted(files)


def for_firefox(manifest):
    out = copy.deepcopy(manifest)
    out['background'].pop('service_worker', None)
    return out


def for_chrome(manifest):
    out = copy.deepcopy(manifest)
    out.pop('browser_specific_settings', None)
    out['background'].pop('scripts', None)
    return out


def check_offline(files):
    offenders = []
    for name in files:
        if not name.endswith(('.js', '.html')):
            continue
        source = open(os.path.join(ROOT, name), encoding='utf-8').read()
        for line_number, line in enumerate(source.splitlines(), 1):
            if NETWORK.search(line) and 'NETWORK' not in line:
                offenders.append(f'{name}:{line_number}: {line.strip()[:70]}')
    return offenders


# A zip normally records when it was made, so building the same source twice
# gives two different files. That would make every test run show up as a
# change to the packages, and leaves nobody able to check that a published
# build matches the source it claims to come from. Fixed here, so the same
# input always produces the same bytes.
BUILD_TIME = (1980, 1, 1, 0, 0, 0)


def add(z, name, data):
    info = zipfile.ZipInfo(name, date_time=BUILD_TIME)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    z.writestr(info, data)


def build(name, manifest, files):
    path = os.path.join(DIST, name)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for member in files:
            if member == 'manifest.json':
                add(z, 'manifest.json', json.dumps(manifest, indent=2) + '\n')
            else:
                add(z, member, open(os.path.join(ROOT, member), 'rb').read())

    # Read it back rather than trusting what was just written.
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None, f'{name} is corrupt'
        written = sorted(z.namelist())
        assert written == sorted(files), f'{name} holds {written}, wanted {sorted(files)}'
        json.loads(z.read('manifest.json'))

    print(f'  {name}  {os.path.getsize(path)} bytes, {len(files)} files')
    return path


def main():
    base = json.load(open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8'))
    files = wanted_files(base)

    missing = [f for f in files if not os.path.exists(os.path.join(ROOT, f))]
    if missing:
        raise SystemExit(f'the manifest points at files that are not there: {missing}')

    offenders = check_offline(files)
    if offenders:
        print('this build would reach the network:', file=sys.stderr)
        for line in offenders:
            print(f'  {line}', file=sys.stderr)
        raise SystemExit(1)

    os.makedirs(DIST, exist_ok=True)
    print(f'version {base["version"]}, {len(files)} files, no network calls')
    build('connections-helper.xpi', for_firefox(base), files)
    build('connections-helper-chrome.zip', for_chrome(base), files)
    for member in files:
        print(f'    {member}')


if __name__ == '__main__':
    main()
