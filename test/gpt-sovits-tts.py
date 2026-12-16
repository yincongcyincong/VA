"""Exercise the adapter without loading PyTorch or using a personal recording."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

spec = spec_from_file_location('adapter', Path(__file__).resolve().parents[1] / 'native/gpt-sovits-tts.py')
adapter = module_from_spec(spec)
spec.loader.exec_module(adapter)


class VoiceTest(unittest.TestCase):
    def test_same_path_replacement(self):
        pipeline = Mock()
        voice = adapter.Voice(pipeline)
        with TemporaryDirectory() as folder:
            file = Path(folder) / 'voice.wav'
            reference = dict(path=str(file), text='原文')
            file.write_bytes(b'first')
            voice.prepare(reference)
            voice.prepare(dict(reference, text='新原文'))
            pipeline.set_ref_audio.assert_called_once_with(str(file))
            file.write_bytes(b'other')
            voice.prepare(reference)
            self.assertEqual(pipeline.set_ref_audio.call_count, 2)

    def test_fragment_order_and_error_placeholder(self):
        pipeline = Mock()
        voice = adapter.Voice(pipeline)
        def generate(inputs):
            self.assertEqual(inputs['speed_factor'], 1.1)
            self.assertEqual(inputs['text_split_method'], 'cut5')
            self.assertTrue(inputs['return_fragment'])
            self.assertEqual(inputs['prompt_lang'], 'en')
            self.assertEqual(inputs['text_lang'], 'zh')
            samples = Mock(ndim=1, dtype='int16', size=1)
            samples.tobytes.return_value = b'aa'
            yield 32000, samples
            yield 16000, samples
        pipeline.run.side_effect = generate
        audio = voice.generate(dict(reference=dict(path='voice.wav', text='Hi'), text='你好', textLang='zh',
                                    promptLang='en', speed=1.1, stream=True))
        self.assertEqual(next(audio), b'aa')
        with self.assertRaises(ValueError):
            next(audio)


if __name__ == '__main__':
    unittest.main()
