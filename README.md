# PitchLab Coach

[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)

Frontend-only singing pitch trainer and speaking coach with real-time WebAudio autocorrelation pitch detection, 16kHz PCM WAV recording, Whisper transcription, and spoken AI coaching powered by Pollinations (`<polli-connect>`).

**Live App:** [https://brutus88ai.github.io/polli-pitchlab/](https://brutus88ai.github.io/polli-pitchlab/)

![PitchLab Coach Preview](https://raw.githubusercontent.com/Brutus88Ai/polli-pitchlab/main/docs/screenshot.png)

## Free Models Used (`paid_only: false`)

- **Speech-to-Text (`openai/whisper-large-v3`)**: `POST https://gen.pollinations.ai/v1/audio/transcriptions` (`verbose_json`)
- **Vocal & Diction Coaching (`openai/gpt-5.4-nano`)**: `POST https://gen.pollinations.ai/v1/chat/completions`
- **Spoken Practice Drills (`openai/tts-1`)**: `POST https://gen.pollinations.ai/v1/audio/speech`
- **Official BYOP**: `<polli-connect app-key="pk_MGURr39qJEnVNdW5" models="text,audio">`

Built for [Pollinations Quest #20022](https://github.com/pollinations/pollinations/issues/20022).
