"""CPU audio tagging for Windows. Only captures after an explicit launch flag."""
import argparse
import base64
import json
from pathlib import Path
import queue
import subprocess
import sys
import threading
import wave


def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def load(folder):
    import sherpa_onnx
    config = sherpa_onnx.AudioTaggingConfig(
        model=sherpa_onnx.AudioTaggingModelConfig(zipformer=sherpa_onnx.OfflineZipformerAudioTaggingModelConfig(
            model=str(folder / 'model.int8.onnx')), num_threads=2, provider='cpu'),
        labels=str(folder / 'class_labels_indices.csv'), top_k=527)
    return sherpa_onnx.AudioTagging(config)


def score(tagger, samples, rate=16000):
    stream = tagger.create_stream()
    stream.accept_waveform(sample_rate=rate, waveform=samples)
    events = tagger.compute(stream)
    # AudioSet's explicit Music parent class; speech/alarms are separate classes.
    return max((float(event.prob) for event in events if event.name.lower() == 'music'), default=0.0)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('model_directory', type=Path)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--test-wav', type=Path)
    parser.add_argument('--capture')
    parser.add_argument('--system-output', action='store_true')
    args = parser.parse_args()
    if not (args.check or args.test_wav) and not (args.capture and args.system_output):
        raise ValueError('请明确开启系统音乐检测后再采音。')
    import numpy as np
    tagger = load(args.model_directory)
    if args.check:
        emit({'type': 'check', 'ok': True})
        return
    if args.test_wav:
        with wave.open(str(args.test_wav), 'rb') as audio:
            if audio.getsampwidth() != 2:
                raise ValueError('测试文件需要 PCM16 WAV。')
            samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype='<i2').astype(np.float32)
            samples = samples.reshape(-1, audio.getnchannels()).mean(axis=1) / 32768
            emit({'type': 'score', 'music': score(tagger, samples, audio.getframerate())})
        return
    child = subprocess.Popen([args.capture, '--system-output', '--pcm-output'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    stopped = threading.Event()
    events = queue.Queue(maxsize=256)

    def close():
        stopped.set()
        if child.poll() is None:
            child.terminate()

    def parent():
        for _ in sys.stdin:
            pass
        close()

    def reader():
        try:
            for line in child.stdout:
                if stopped.is_set():
                    break
                event = json.loads(line)
                if event.get('type') in ('pcm', 'error', 'ready'):
                    events.put(event, timeout=1)
        except Exception as error:
            emit({'type': 'error', 'message': '系统音乐输入中断：' + str(error)})
        finally:
            stopped.set()

    threading.Thread(target=parent, daemon=True).start()
    threading.Thread(target=reader, daemon=True).start()
    samples = np.empty(0, dtype=np.float32)
    added = 0
    try:
        while not stopped.is_set() or not events.empty():
            try:
                event = events.get(timeout=0.2)
            except queue.Empty:
                continue
            if event['type'] == 'error':
                emit(event)
                return
            if event['type'] == 'ready':
                emit({'type': 'ready'})
                continue
            block = np.frombuffer(base64.b64decode(event['data'], validate=True), dtype='<i2').astype(np.float32) / 32768
            samples = np.concatenate((samples, block))[-16000 * 4:]
            added += len(block)
            if len(samples) >= 16000 * 3 and added >= 16000:
                added = 0
                music = score(tagger, samples) if np.max(np.abs(samples)) > 0.002 else 0.0
                emit({'type': 'score', 'music': music})
    finally:
        close()
        try:
            child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit({'type': 'error', 'message': '音乐检测失败：' + str(error)})
        sys.exit(1)
