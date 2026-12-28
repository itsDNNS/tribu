"""Publish both multi-platform images under the workflow's shared lock."""

import os
import re
import subprocess
from pathlib import Path


def current_tags(tags, ref, sha, branch, refs):
    head = refs[f'refs/heads/{branch}']
    if not re.fullmatch('[0-9a-f]{40}', head):
        raise ValueError('Invalid default branch revision')
    if ref == f'refs/heads/{branch}':
        return tags if sha == head else set()

    # For annotated tags, compare the peeled commit instead of the tag object.
    if not ref.startswith('refs/tags/v') or refs.get(ref + '^{}', refs.get(ref)) != sha:
        return set()

    # Git supplies newest versions first. Keep exact versions on backfills.
    versions = [name.removeprefix('refs/tags/v') for name in refs if re.fullmatch(
        r'refs/tags/v(?:\d{4}-\d{2}-\d{2}(?:\.\d+)?|\d+\.\d+\.\d+)', name)]
    version = ref.removeprefix('refs/tags/v')
    if sha != head:
        tags = tags - {'latest'}
    if not versions or versions[0] != version:
        tags = tags - {'stable'}
    if re.fullmatch(r'\d+\.\d+\.\d+', version):
        minor = version.rsplit('.', 1)[0]
        if next(v for v in versions if v.startswith(minor + '.')) != version:
            tags = tags - {minor}
    return tags


def main(root=Path('/tmp/image')):
    owner = os.environ['GITHUB_REPOSITORY_OWNER'].lower()
    images = {}
    tags = None
    for component in ('backend', 'frontend'):
        image = f'ghcr.io/{owner}/tribu-{component}'
        images[image] = []
        for arch in ('amd64', 'arm64'):
            folder = root / f'image-{component}-{arch}'
            digest = (folder / f'digest-{arch}').read_text().strip()
            names = {line.removeprefix(image + ':') for line in (folder / 'tags').read_text().splitlines() if line}
            if not re.fullmatch(r'sha256:[a-f0-9]{64}', digest):
                raise ValueError(f'Invalid digest in {folder}')
            if not names or (tags is not None and tags != names):
                raise ValueError(f'Missing or inconsistent tags in {folder}')
            images[image].append(f'{image}@{digest}')
            tags = names

    branch = os.environ['DEFAULT_BRANCH']
    # Read live refs inside the lock. The checked-out revision may be an old rerun.
    output = subprocess.check_output(
        ['git', 'ls-remote', '--sort=-v:refname', 'origin', f'refs/heads/{branch}', 'refs/tags/v*'],
        text=True,
    )
    refs = {name: sha for sha, name in (line.split() for line in output.splitlines())}
    tags = current_tags(tags, os.environ['GITHUB_REF'], os.environ['GITHUB_SHA'], branch, refs)
    if not tags:
        print('Skipping superseded Docker publication')
        return
    for image, sources in images.items():
        targets = [f'{image}:{tag}' for tag in sorted(tags)]
        args = [arg for target in targets for arg in ('-t', target)]
        subprocess.run(['docker', 'buildx', 'imagetools', 'create', *args, *sources], check=True)
        subprocess.run(['docker', 'buildx', 'imagetools', 'inspect', targets[0]], check=True)


if __name__ == '__main__':
    main()
