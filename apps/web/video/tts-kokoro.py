"""One spoken line for "See how it works" (decision 0050), read by Kokoro-82M v1.0.

Reads the text on stdin and writes a mono WAV with the silence below -50 dB
trimmed from both ends. Called by audio.ts with the pinned kokoro-onnx and
model files (KOKORO_MODEL, KOKORO_VOICES); see the README, "The voice".

Licences: Kokoro-82M and its voices are Apache-2.0 (hf.co/hexgrad/Kokoro-82M);
kokoro-onnx is MIT; the espeak-ng phonemizer is GPL and runs only here, at
build time.

A line can be read from phonemes instead of text (--phonemes: stdin is
Kokoro's own phoneme string), and its pitch reshaped over one stretch
(--pitch: JSON {"from", "to", "points": [[seconds, hz], ...]}, times in the
trimmed clip) by Praat's PSOLA (praat-parselmouth, GPL-3.0, also build time
only): the hook's question rise (decision 0120), which Kokoro does not make.
"""

import argparse
import json
import os
import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro

SILENCE_DB = -50.0


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--phonemes", action="store_true")
    parser.add_argument("--pitch", default="")
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    if not text:
        sys.exit("tts-kokoro.py: no text on stdin")
    kokoro = Kokoro(os.environ["KOKORO_MODEL"], os.environ["KOKORO_VOICES"])
    samples, rate = kokoro.create(
        text, voice=args.voice, speed=args.speed, lang="en-us", is_phonemes=args.phonemes
    )

    audio = np.asarray(samples, dtype=np.float32)
    loud = np.flatnonzero(np.abs(audio) > 10 ** (SILENCE_DB / 20))
    if loud.size:
        audio = audio[loud[0] : loud[-1] + 1]

    if args.pitch:
        audio = reshape(audio, rate, json.loads(args.pitch))
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(pcm.tobytes())


def reshape(audio: np.ndarray, rate: int, pitch: dict) -> np.ndarray:
    """The clip with its pitch replaced over [from, to] by the given points,
    resynthesised by overlap-add (PSOLA): formants kept, length unchanged."""
    import parselmouth
    from parselmouth.praat import call

    # As a 16-bit file would carry it, so the result is the same either way.
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2") / 32768
    sound = parselmouth.Sound(pcm.astype(np.float64), rate)
    manipulation = call(sound, "To Manipulation", 0.01, 75, 600)
    tier = call(manipulation, "Extract pitch tier")
    call(tier, "Remove points between", pitch["from"], pitch["to"])
    for t, hz in pitch["points"]:
        call(tier, "Add point", t, hz)
    call([tier, manipulation], "Replace pitch tier")
    out = call(manipulation, "Get resynthesis (overlap-add)")
    return np.asarray(out.values[0], dtype=np.float32)


if __name__ == "__main__":
    main()
