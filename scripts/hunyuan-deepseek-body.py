"""Generate clothed replacement bodies; keep the original DeepSeek VRM separate.

Requires the official Hunyuan3D-2 source and the downloaded 2mv FP16 weights.
The generated mesh is an intermediate asset, not an animated/rigged VRM.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
MODEL_ROOT = Path(os.environ.get('VA_MODEL_ASSETS', ROOT.parent / 'VA-models'))
ASSETS = MODEL_ROOT / 'assets/optional-models/deepseek-hunyuan-v3'


def resume_pipeline(pipe, latents, completed):
    """Resume the official Euler flow schedule at the next uncompleted step."""
    original_schedule = pipe.scheduler.set_timesteps
    def schedule(*args, **kwargs):
        original_schedule(*args, **kwargs)
        pipe.scheduler.timesteps = pipe.scheduler.timesteps[completed:]
        pipe.scheduler._step_index = completed
    pipe.scheduler.set_timesteps = schedule
    pipe.prepare_latents = lambda batch_size, dtype, device, generator: latents.to(device=device, dtype=dtype)


def prepare_views():
    import numpy as np
    from PIL import Image
    bounds = {'front': (0, 0, 610, 1024), 'left': (620, 0, 910, 1024),
              'back': (930, 0, 1536, 1024)}
    for outfit in ('swimwear', 'pearl-lace'):
        image = Image.open(ASSETS / f'{outfit}-body-reference.png').convert('RGBA')
        if image.size != (1536, 1024):
            raise ValueError('Reference dimensions changed; review view boundaries')
        destination = ASSETS / 'inputs' / outfit
        destination.mkdir(parents=True, exist_ok=True)
        for view, box in bounds.items():
            pixels = np.array(image.crop(box))
            # Hunyuan treats every nonzero alpha value as foreground. Remove
            # near-transparent generation residue before its recenter operation.
            pixels[..., 3] = np.where(pixels[..., 3] >= 160, pixels[..., 3], 0)
            part = Image.fromarray(pixels)
            bbox = part.getbbox()
            if not bbox:
                raise ValueError(f'Empty {outfit}/{view} input')
            part = part.crop(bbox)
            canvas = Image.new('RGBA', (part.width + 32, part.height + 32))
            canvas.paste(part, (16, 16))
            canvas.save(destination / f'{view}.png')
        print(f'Prepared {outfit} multiview inputs', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--outfit', choices=['swimwear', 'pearl-lace', 'both'], default='both')
    parser.add_argument('--steps', type=int, default=30)
    parser.add_argument('--resolution', type=int, default=256)
    parser.add_argument('--threads', type=int, default=4)
    parser.add_argument('--device', default='cpu', choices=['cpu', 'cuda'])
    parser.add_argument('--encoder-size', type=int, default=518)
    parser.add_argument('--int8', action='store_true', help='Dynamic CPU linear quantization for draft inference')
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--source', type=Path, default=ROOT / 'build/hunyuan3d-runtime/source')
    parser.add_argument('--weights', type=Path, default=ROOT / 'build/hunyuan3d-2mv/hunyuan3d-dit-v2-mv')
    parser.add_argument('--output', type=Path, default=ROOT / 'build/deepseek-hunyuan-v3')
    args = parser.parse_args()
    prepare_views()
    if args.prepare_only:
        return
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'
    os.environ['HY3DGEN_DEBUG'] = '0'
    os.environ['HF_HOME'] = str(ROOT / 'build/hunyuan3d-runtime/cache/huggingface')
    os.environ['TORCH_HOME'] = str(ROOT / 'build/hunyuan3d-runtime/cache/torch')
    sys.path.insert(0, str(args.source))
    import torch
    from PIL import Image
    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
    from hy3dgen.shapegen.models.autoencoders import HierarchicalVolumeDecoding
    torch.set_num_threads(args.threads)
    args.output.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    print(f'Loading verified 2mv weights on {args.device}', flush=True)
    import yaml
    config_path = args.weights / 'config.yaml'
    if args.encoder_size != 518:
        if args.encoder_size % 14 or args.encoder_size < 224:
            raise ValueError('Encoder size must be a multiple of 14 and at least 224')
        config = yaml.safe_load(config_path.read_text())
        config['conditioner']['params']['main_image_encoder']['kwargs']['image_size'] = args.encoder_size
        config_path = args.output / 'inference-config.yaml'
        config_path.write_text(yaml.safe_dump(config), encoding='utf8')
    pipe = Hunyuan3DDiTFlowMatchingPipeline.from_single_file(
        str(args.weights / 'model.fp16.safetensors'), str(config_path),
        use_safetensors=True, device=args.device,
        dtype=torch.float32 if args.device == 'cpu' else torch.float16)
    pipe.vae.volume_decoder = HierarchicalVolumeDecoding()
    print(f'Model loaded in {time.monotonic() - started:.1f}s', flush=True)
    if args.int8:
        if args.device != 'cpu':
            raise ValueError('--int8 is only supported for CPU inference')
        torch.backends.quantized.engine = 'fbgemm'
        for name in ['model', 'conditioner']:
            print(f'Quantizing {name} linear layers for CPU', flush=True)
            torch.ao.quantization.quantize_dynamic(getattr(pipe, name), {torch.nn.Linear}, dtype=torch.qint8, inplace=True)
        import gc
        gc.collect()
        print(f'CPU preparation complete in {time.monotonic() - started:.1f}s', flush=True)
    outfits = ['swimwear', 'pearl-lace'] if args.outfit == 'both' else [args.outfit]
    settings = {'steps': args.steps, 'resolution': args.resolution, 'encoderSize': args.encoder_size,
                'dynamicInt8': args.int8, 'device': args.device, 'seed': 12345}
    original_schedule, original_latents = pipe.scheduler.set_timesteps, pipe.prepare_latents
    for outfit in outfits:
        pipe.scheduler.set_timesteps, pipe.prepare_latents = original_schedule, original_latents
        mesh_path = args.output / f'{outfit}-body-raw.glb'
        if mesh_path.exists():
            if args.resume:
                manifest = json.loads(mesh_path.with_suffix('.json').read_text())
                if any(manifest.get(key) != value for key, value in settings.items()):
                    raise ValueError('Existing mesh settings do not match the requested run')
                if hashlib.sha256(mesh_path.read_bytes()).hexdigest() != manifest['sha256']:
                    raise ValueError('Existing mesh checksum mismatch')
                print(f'Keeping already verified {mesh_path}', flush=True)
                continue
            raise FileExistsError(f'Refusing to overwrite {mesh_path}')
        completed, previous_elapsed = 0, 0
        checkpoint_path = args.output / f'{outfit}-latest-latents.pt'
        if args.resume and checkpoint_path.exists():
            saved = torch.load(checkpoint_path, map_location=args.device, weights_only=True)
            if isinstance(saved, dict):
                if saved['settings'] != settings or saved['outfit'] != outfit:
                    raise ValueError('Checkpoint settings do not match the requested run')
                latents, completed, previous_elapsed = saved['latents'], saved['step'], saved['elapsedSeconds']
            else:
                progress_path = args.output / 'progress.json'
                progress = json.loads(progress_path.read_text())
                if progress['outfit'] != outfit or progress['steps'] != args.steps:
                    raise ValueError('Legacy checkpoint does not match current progress')
                if checkpoint_path.stat().st_mtime < progress_path.stat().st_mtime:
                    raise ValueError('Interrupted legacy checkpoint write; refusing inconsistent resume')
                recorded = json.loads((args.output / 'run-settings.json').read_text())
                if recorded != settings:
                    raise ValueError('Legacy checkpoint run settings do not match')
                latents, completed, previous_elapsed = saved, progress['step'], progress['elapsedSeconds']
            if not torch.isfinite(latents).all() or not 0 < completed <= args.steps:
                raise ValueError('Invalid checkpoint')
            resume_pipeline(pipe, latents, completed)
            print(f'Resuming {outfit} after step {completed}/{args.steps}', flush=True)
        (args.output / 'run-settings.json').write_text(json.dumps(settings), encoding='utf8')
        inputs = {view: Image.open(ASSETS / 'inputs' / outfit / f'{view}.png')
                  for view in ('front', 'left', 'back')}
        inference_start = time.monotonic()
        def progress(step, timestep, outputs):
            elapsed = previous_elapsed + time.monotonic() - inference_start
            state = {'outfit': outfit, 'step': completed + step + 1, 'steps': args.steps,
                     'elapsedSeconds': elapsed, 'device': args.device}
            if not torch.isfinite(outputs.prev_sample).all():
                raise RuntimeError('Nonfinite sampler output')
            temporary = checkpoint_path.with_suffix('.tmp')
            torch.save({**state, 'settings': settings, 'latents': outputs.prev_sample.cpu()}, temporary)
            temporary.replace(checkpoint_path)
            (args.output / 'progress.json').write_text(json.dumps(state), encoding='utf8')
            print(f'{outfit}: step {state["step"]}/{args.steps}, {elapsed:.1f}s', flush=True)
        mesh = pipe(image=inputs, num_inference_steps=args.steps,
                    octree_resolution=args.resolution, num_chunks=4000,
                    generator=torch.Generator(device=args.device).manual_seed(12345),
                    output_type='trimesh', callback=progress, callback_steps=1)[0]
        if mesh is None or not len(mesh.faces):
            raise RuntimeError('No valid body geometry was generated')
        mesh.export(mesh_path)
        manifest = {'model': 'Tencent-Hunyuan/Hunyuan3D-2mv', 'device': args.device,
                    'steps': args.steps, 'seed': 12345, 'resolution': args.resolution,
                    'encoderSize': args.encoder_size, 'dynamicInt8': args.int8,
                    'vaePrecision': 'float32' if args.device == 'cpu' else 'float16',
                    'vertices': len(mesh.vertices), 'faces': len(mesh.faces),
                    'elapsedSeconds': previous_elapsed + time.monotonic() - inference_start,
                    'sha256': hashlib.sha256(mesh_path.read_bytes()).hexdigest(),
                    'status': 'unrigged-intermediate',
                    'preserveFromOriginal': ['head', 'hair', 'expressions', 'tail']}
        mesh_path.with_suffix('.json').write_text(json.dumps(manifest, indent=2), encoding='utf8')
        print(f'Generated {mesh_path}: {len(mesh.vertices)} vertices', flush=True)


if __name__ == '__main__':
    main()
