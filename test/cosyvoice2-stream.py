"""Run with the local voice Python environment. No model weights or Metal needed."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

spec = importlib.util.spec_from_file_location('cosy', Path(__file__).resolve().parents[1] / 'native/cosyvoice2-tts.py')
cosy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cosy)


class StreamTest(unittest.TestCase):
    def test_boundary_samples(self):
        # Each synthetic token produces a distinct constant signal, even in overlap.
        cosy.np = np
        cosy.mx = SimpleNamespace(random=SimpleNamespace(state=[np.array([0, 1])], seed=Mock()))
        prompt = dict.fromkeys(['prompt_text', 'prompt_text_len', 'prompt_speech_token', 'prompt_speech_token_len'])
        core = Mock()
        model = SimpleNamespace(_model=core)

        def render(_, __, codes):
            return np.repeat(np.array(codes, dtype=np.float32), cosy.SAMPLES)

        with patch.object(cosy, 'encode', return_value=(None, None)), patch.object(cosy, 'render', render):
            for n in [1, 49, 50, 55, 56, 57, 99, 105, 106, 107, 155, 156, 201]:
                with self.subTest(tokens=n):
                    core.generate_tokens.return_value = iter(range(n))
                    chunks = list(cosy.stream(model, 'text', prompt))
                    np.testing.assert_allclose(np.concatenate(chunks), render(None, None, range(n)), rtol=2e-7)
                    self.assertEqual(len(chunks), 1 + max(0, n - cosy.CONTEXT) // cosy.BLOCK)

    def test_reference_content_and_transcript(self):
        with patch.object(cosy, 'reference', side_effect=lambda *_: object()):
            prepare = cosy.reference_cache(None)
            original = prepare(b'a', 'one')
            self.assertIs(original, prepare(b'a', 'one'))
            self.assertIsNot(original, prepare(b'b', 'one'))
            self.assertIsNot(original, prepare(b'a', 'two'))
            self.assertIsNot(original, prepare(b'a', 'one'))  # oldest entry evicted


if __name__ == '__main__':
    unittest.main()
