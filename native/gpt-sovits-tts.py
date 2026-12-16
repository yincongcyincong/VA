"""Persistent GPT-SoVITS v2 adapter for VA. Keep model logs off the PCM pipe."""
from base64 import b64encode
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import time

RATE = 32000


def load(root):
    source = root / 'source'
    os.chdir(source)
    sys.path[:0] = [str(source), str(source / 'GPT_SoVITS')]
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', TOKENIZERS_PARALLELISM='false',
                      NLTK_DATA=str(root / 'nltk_data'), MPLCONFIGDIR=str(root / 'matplotlib'),
                      NUMBA_CACHE_DIR=str(root / 'numba'))
    import torch
    from TTS_infer_pack.TTS import TTS, TTS_Config

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    config = TTS_Config('GPT_SoVITS/configs/tts_infer.yaml')
    if config.version != 'v2':
        raise ValueError('Expected GPT-SoVITS v2')
    # The upstream loader persists device and weight choices on every load.
    # This embedded worker must leave an existing server's config intact.
    config.configs_path = os.devnull
    return TTS(config)


class Voice:
    def __init__(self, pipeline):
        self.pipeline = pipeline
        self.recording = None

    def prepare(self, reference):
        path = Path(reference['path'])
        if not 0 < path.stat().st_size <= 16 * 1024 * 1024:
            raise ValueError('Invalid reference size')
        key = (path, sha256(path.read_bytes()).digest())
        # Upstream only compares filenames. Editing a WAV in place must also
        # replace the cached semantic tokens and spectrogram.
        if key != self.recording:
            self.recording = None
            if self.pipeline.cnhuhbert_model is None:
                self.pipeline.init_cnhuhbert_weights(self.pipeline.configs.cnhuhbert_base_path)
            self.pipeline.set_ref_audio(str(path))
            # HuBERT is only used to encode the reference recording.
            self.pipeline.cnhuhbert_model = None
            self.recording = key

    def warm_text(self, reference, lang):
        from TTS_infer_pack.text_segmentation_method import splits

        # Populate the same cache that TTS.run checks before each fragment.
        text = reference['text'].strip('\n')
        if not text:
            return
        if text[-1] not in splits:
            text += '.' if lang == 'en' else '。'
        cache = self.pipeline.prompt_cache
        if cache['prompt_text'] != text or cache['prompt_lang'] != lang:
            phones, features, normalized = self.pipeline.text_preprocessor.segment_and_extract_feature_for_text(
                text, lang, self.pipeline.configs.version)
            cache.update(prompt_text=text, prompt_lang=lang, phones=phones,
                         bert_features=features, norm_text=normalized)

    def generate(self, request):
        ref = request['reference']
        text = request['text']
        # API v2 maps streaming_mode=true to return_fragment with cut5.
        # Preserve its natural boundaries, sampling and trailing pauses.
        inputs = dict(text=text, text_lang=request['textLang'], ref_audio_path=ref['path'],
                      prompt_text=ref['text'], prompt_lang=request['promptLang'],
                      speed_factor=request['speed'], text_split_method='cut5',
                      return_fragment=request['stream'])
        for rate, samples in self.pipeline.run(inputs):
            # The upstream error path yields a silent 16 kHz placeholder.
            if rate != RATE or samples.ndim != 1 or samples.dtype != 'int16' or not samples.size:
                raise ValueError('Invalid v2 PCM')
            yield samples.tobytes()


def main(root):
    output = sys.stdout
    sys.stdout = sys.stderr
    sys.stdin.reconfigure(encoding='utf-8')

    def reply(**fields):
        print(json.dumps(fields), file=output, flush=True)

    voice = Voice(load(root))
    reply(ready=True)
    for line in sys.stdin:
        request = json.loads(line)
        job = request['id']
        try:
            voice.prepare(request['reference'])
            if 'text' not in request:
                voice.warm_text(request['reference'], request['promptLang'])
            else:
                started = time.monotonic()
                for pcm in voice.generate(request):
                    reply(id=job, pcm=b64encode(pcm).decode('ascii'), elapsed=time.monotonic() - started)
            reply(id=job, done=True)
        except Exception as error:
            reply(id=job, error=type(error).__name__)


if __name__ == '__main__':
    main(Path(sys.argv[1]).resolve())
