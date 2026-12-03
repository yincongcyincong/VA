"""Decode a completed body checkpoint with the original full-precision VAE."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--outfit', choices=['swimwear', 'pearl-lace'], required=True)
    parser.add_argument('--resolution', type=int, default=256)
    parser.add_argument('--threads', type=int, default=2)
    parser.add_argument('--dense', action='store_true')
    args = parser.parse_args()
    runtime = ROOT / 'build/hunyuan3d-runtime'
    os.environ['HF_HOME'] = str(runtime / 'cache/huggingface')
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['HY3DGEN_DEBUG'] = '0'
    sys.path.insert(0, str(runtime / 'source'))
    import numpy as np
    import torch
    import yaml
    from safetensors import safe_open
    from hy3dgen.shapegen.pipelines import instantiate_from_config, export_to_trimesh
    from hy3dgen.shapegen.models.autoencoders import HierarchicalVolumeDecoding, VanillaVolumeDecoder
    output = ROOT / 'build/deepseek-hunyuan-v3'
    destination = output / f'{args.outfit}-body-raw.glb'
    if destination.exists():
        raise FileExistsError(destination)
    checkpoint = torch.load(output / f'{args.outfit}-latest-latents.pt', map_location='cpu', weights_only=True)
    if not isinstance(checkpoint, dict) or checkpoint['step'] != checkpoint['steps']:
        raise ValueError('A complete, self-contained sampler checkpoint is required')
    if checkpoint['outfit'] != args.outfit:
        raise ValueError('Checkpoint outfit mismatch')
    torch.set_num_threads(args.threads)
    started = time.monotonic()
    weights = ROOT / 'build/hunyuan3d-2mv/hunyuan3d-dit-v2-mv'
    config = yaml.safe_load((weights / 'config.yaml').read_text())
    print('Loading original full-precision VAE only; preserving completed sampling', flush=True)
    vae = instantiate_from_config(config['vae'])
    with safe_open(str(weights / 'model.fp16.safetensors'), framework='pt', device='cpu') as tensor_file:
        state = {key[4:]: tensor_file.get_tensor(key) for key in tensor_file.keys() if key.startswith('vae.')}
    loaded = vae.load_state_dict(state, strict=False)
    if loaded.unexpected_keys or any(not key.startswith(('encoder.', 'pre_kl.')) for key in loaded.missing_keys):
        raise ValueError(f'Unexpected VAE checkpoint mismatch: {loaded}')
    del state
    vae.eval().float()
    latent = checkpoint['latents'].float()
    if not torch.isfinite(latent).all():
        raise ValueError('Nonfinite sampler checkpoint')
    calls = 0
    def query(**kwargs):
        nonlocal calls
        logits = vae.geo_decoder(**kwargs)
        calls += 1
        if calls == 1 or calls % 32 == 0:
            report = {'outfit': args.outfit, 'queriesCompleted': calls,
                      'elapsedSeconds': time.monotonic() - started,
                      'logitMin': float(logits.min()), 'logitMax': float(logits.max()),
                      'nearSurface': int((logits.abs() < .95).sum())}
            (output / f'{args.outfit}-decode-progress.json').write_text(json.dumps(report), encoding='utf8')
            print(json.dumps(report), flush=True)
        return logits
    with torch.inference_mode():
        decoded = vae(latent / vae.scale_factor)
        decoder = VanillaVolumeDecoder() if args.dense else HierarchicalVolumeDecoding()
        grid = decoder(decoded, query, bounds=1.01, num_chunks=4000,
                       mc_level=0, octree_resolution=args.resolution, enable_pbar=True)
        surfaces = vae.surface_extractor(grid, bounds=1.01, mc_level=0,
                                         octree_resolution=args.resolution)
        mesh = export_to_trimesh(surfaces)[0]
    if mesh is None or not len(mesh.faces) or not np.isfinite(mesh.vertices).all():
        raise ValueError('No valid finite body mesh decoded')
    mesh.export(destination)
    settings = checkpoint['settings']
    manifest = {'model': 'Tencent-Hunyuan/Hunyuan3D-2mv', **settings,
                'resolution': args.resolution, 'vaePrecision': 'float32',
                'decoder': 'dense' if args.dense else 'hierarchical',
                'vertices': len(mesh.vertices), 'faces': len(mesh.faces),
                'elapsedSeconds': checkpoint['elapsedSeconds'] + time.monotonic() - started,
                'sha256': hashlib.sha256(destination.read_bytes()).hexdigest(),
                'status': 'unrigged-intermediate'}
    destination.with_suffix('.json').write_text(json.dumps(manifest, indent=2), encoding='utf8')
    print(f'Generated {destination}: {len(mesh.vertices)} vertices, {len(mesh.faces)} faces', flush=True)


if __name__ == '__main__':
    main()
