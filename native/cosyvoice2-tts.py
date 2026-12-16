"""Local MLX CosyVoice2 zero-shot inference for VA. No network model downloads."""
from base64 import b64encode
import json
import time
from functools import lru_cache
from io import BytesIO
from math import gcd
from pathlib import Path
import os
import sys

RATE = 24000
# 25 speech tokens/s, two mel frames per token and 480 samples per frame.
SAMPLES = 960
CONTEXT = 6
BLOCK = 50


def load(root):
    os.environ.update(HF_HOME=str(root / 'hf'), HF_HUB_OFFLINE='1',
                      TRANSFORMERS_OFFLINE='1', TOKENIZERS_PARALLELISM='false')
    sys.path[:0] = [str(root / 'inference-overlay'), str(root / 'pure-deps'),
                    *map(str, sorted((root / 'vendor').glob('*')))]
    global mx, np
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model

    # Repeated sequence lengths otherwise accumulate large reusable Metal buffers.
    mx.set_cache_limit(128 * 1024 * 1024)
    model = load_model(root / 'model', lazy=False)
    model._ensure_model_loaded()
    mx.eval(model.parameters())
    if model.sample_rate != RATE:
        raise ValueError('Expected 24 kHz CosyVoice2')
    return model


def tokens(values):
    return mx.array([values], dtype=mx.int32), mx.array([len(values)], dtype=mx.int32)


def encode(model, text):
    return tokens(model._tokenizer.encode(text, add_special_tokens=False))


def reference_cache(model):
    return lru_cache(maxsize=2)(lambda recording, transcript: reference(model, recording, transcript))


def reference(model, recording, transcript):
    """Match the installed MLX zero-shot frontend, including its RMS gate and token alignment."""
    import soundfile
    from scipy.signal import resample, resample_poly
    from mlx_audio.codec.models.s3tokenizer import log_mel_spectrogram_compat
    from mlx_audio.codec.models.s3gen.mel import mel_spectrogram

    model._ensure_tokenizers_loaded()
    with soundfile.SoundFile(BytesIO(recording)) as src:
        rate = src.samplerate
        if src.frames <= 0 or src.channels > 8:
            raise ValueError('Invalid reference duration or channels')
        # The original frontend keeps the first 30 seconds after resampling.
        data = src.read(frames=rate * 31, dtype='float32', always_2d=True).mean(axis=1)
    if rate != RATE:
        divisor = gcd(rate, RATE)
        data = resample_poly(data, RATE // divisor, rate // divisor)
    data = data[:RATE * 30]
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(data, 300), 600)[::300]
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    active = np.flatnonzero(rms > max(float(rms.max()), 1e-5) * .001)
    if active.size:
        data = data[active[0] * 300:(active[-1] + 1) * 300]
    audio16 = mx.array(resample(data, int(len(data) * 16000 / RATE)), dtype=mx.float32)
    features = log_mel_spectrogram_compat(audio16, n_mels=128)[None]
    speech, length = model._s3_tokenizer(features, mx.array([features.shape[2]]))
    mel = mel_spectrogram(mx.array(data, dtype=mx.float32), n_fft=1920, num_mels=80,
                          sampling_rate=RATE, hop_size=480, win_size=1920, fmin=0, fmax=8000,
                          center=False).swapaxes(1, 2)
    count = min(int(length[0]), mel.shape[1] // 2)
    prompt, prompt_len = encode(model, transcript)
    speaker = model._speaker_encoder(audio16, sample_rate=16000)
    result = dict(prompt_text=prompt, prompt_text_len=prompt_len,
                  prompt_speech_token=speech[:, :count], prompt_speech_token_len=mx.array([count]),
                  prompt_mel=mel[:, :2 * count], prompt_mel_len=mx.array([2 * count]),
                  speaker_embedding=speaker)
    mx.eval(*result.values())
    # These two encoders are only needed on a cache miss. Release their weights
    # before the first autoregressive step on machines with limited unified RAM.
    model._s3_tokenizer = None
    model._speaker_encoder = None
    mx.clear_cache()
    return result


def render(core, prompt, codes):
    ids, length = tokens(codes)
    mel, _ = core.tokens_to_mel(ids, length, prompt['prompt_speech_token'],
                                prompt['prompt_speech_token_len'], prompt['prompt_mel'],
                                prompt['prompt_mel_len'], prompt['speaker_embedding'],
                                finalize=True, n_timesteps=10)
    audio = np.asarray(core.mel_to_audio(mel), dtype=np.float32).reshape(-1)
    if len(audio) != len(codes) * SAMPLES or not np.isfinite(audio).all():
        raise ValueError('Invalid vocoder output')
    return audio


def stream(model, text, prompt, progressive=True):
    core = model._model
    ids, length = encode(model, text)
    if not progressive:
        # Later sentences are prepared while the previous sentence plays.
        audio = core.synthesize_zero_shot(text=ids, text_len=length, **prompt)
        yield np.asarray(audio, dtype=np.float32).reshape(-1)
        return
    codes = core.generate_tokens(ids, length, prompt['prompt_text'], prompt['prompt_text_len'],
                                 prompt['prompt_speech_token'], prompt['prompt_speech_token_len'],
                                 sampling=25, max_token_text_ratio=20., min_token_text_ratio=2.)
    # Keep both sides of the boundary. The upstream streaming helper discards
    # three lookahead tokens on every non-final block and resets its context.
    window = []
    left = 0
    tail = None
    fade = np.linspace(0, 1, SAMPLES, dtype=np.float32)

    def join(audio):
        if tail is None:
            return audio
        mixed = tail * (1 - fade) + audio[:SAMPLES] * fade
        return np.concatenate((mixed, audio[SAMPLES:]))

    for code in codes:
        window.append(code)
        if len(window) < left + BLOCK + CONTEXT:
            continue
        # Vocoder noise must not perturb subsequent language-model sampling.
        high, low = mx.random.state[0].tolist()
        try:
            audio = render(core, prompt, window)[left * SAMPLES:]
        finally:
            mx.random.seed((high << 32) | low)
        audio = join(audio)
        yield audio[:BLOCK * SAMPLES]
        tail = audio[BLOCK * SAMPLES:(BLOCK + 1) * SAMPLES].copy()
        window = window[-2 * CONTEXT:]
        left = CONTEXT
    if not window:
        raise ValueError('No speech tokens')
    audio = render(core, prompt, window)[left * SAMPLES:]
    yield join(audio)


def pcm(audio):
    return np.rint(np.clip(audio, -1, 1) * 32767).astype('<i2').tobytes()


def reply(**fields):
    print(json.dumps(fields), flush=True)


def main(root):
    model = load(root)
    prepare = reference_cache(model)
    reply(ready=True)
    for line in sys.stdin:
        request = json.loads(line)
        job = request['id']
        try:
            ref = request['reference']
            path = Path(ref['path'])
            if not 0 < path.stat().st_size <= 16 * 1024 * 1024:
                raise ValueError('Invalid reference size')
            prompt = prepare(path.read_bytes(), ref['text'])
            if 'text' in request:
                started = time.monotonic()
                for audio in stream(model, request['text'], prompt, request['stream']):
                    reply(id=job, pcm=b64encode(pcm(audio)).decode('ascii'),
                          elapsed=time.monotonic() - started)
            reply(id=job, done=True)
        except Exception as error:
            reply(id=job, error=type(error).__name__)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
