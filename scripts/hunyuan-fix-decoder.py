"""Apply a recorded local fix for integer grid coordinates in Hunyuan's hierarchy."""
import hashlib
import json
import os
from pathlib import Path

root = Path(__file__).resolve().parents[1]
runtime = root / 'build/hunyuan3d-runtime'
relative = 'hy3dgen/shapegen/models/autoencoders/volume_decoders.py'
target = runtime / 'source' / relative
raw = target.read_bytes()
source = raw.decode('utf8')
before = 'next_points = torch.stack(nidx, dim=1)'
after = 'next_points = torch.stack(nidx, dim=1).to(dtype=dtype)'
start, end = source.index('class HierarchicalVolumeDecoding:'), source.index('class FlashVDMVolumeDecoding:')
section = source[start:end]
record_path = runtime / 'source-patches.json'
if after in section:
    print('Floating grid-coordinate fix already applied')
else:
    manifest_path = runtime / 'source-commit.json'
    if not manifest_path.exists():
        models = Path(os.environ.get('VA_MODEL_ASSETS', root.parent / 'VA-models'))
        manifest_path = models / 'assets/optional-models/deepseek-hunyuan-v3/runtime-source.json'
    manifest = json.loads(manifest_path.read_text())
    expected = next(file['sha'] for file in manifest['files'] if file['path'] == relative)
    actual = hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest()
    if actual != expected or section.count(before) != 1:
        raise ValueError('Unexpected upstream decoder source; inspect before patching')
    patched = source[:start] + section.replace(before, after) + source[end:]
    target.write_text(patched, encoding='utf8', newline='')
    record = {'path': relative, 'upstreamCommit': manifest['commit'], 'originalGitSha': expected,
              'patchedSha256': hashlib.sha256(target.read_bytes()).hexdigest(),
              'reason': 'Keep refinement coordinates floating point before multiplying voxel spacing',
              'before': before, 'after': after}
    record_path.write_text(json.dumps([record], indent=2), encoding='utf8')
    print('Recorded local floating-coordinate fix:', target)
