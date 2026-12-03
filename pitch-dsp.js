// Pure WebAudio DSP utilities for PitchLab Coach:
// autocorrelation pitch detection, MIDI/cents mapping, 16kHz PCM WAV encoding, and speaking metrics.

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FILLER_WORDS = new Set(["um", "uh", "er", "ah", "like", "basically", "actually", "literally"]);

export function detectPitchAutocorrelation(samples, sampleRate = 44100) {
    if (!samples || samples.length < 256) return null;

    let rms = 0;
    for (let i = 0; i < samples.length; i++) {
        rms += samples[i] * samples[i];
    }
    rms = Math.sqrt(rms / samples.length);
    if (rms < 0.015) return null;

    // Trim silence boundaries so lag correlation focuses on active waveform.
    const n = samples.length;
    const minLag = Math.floor(sampleRate / 1000); // up to 1000 Hz
    const maxLag = Math.min(Math.floor(sampleRate / 65), Math.floor(n / 2)); // down to 65 Hz
    if (maxLag <= minLag) return null;

    let energy0 = 0;
    for (let i = 0; i < n - maxLag; i++) {
        energy0 += samples[i] * samples[i];
    }
    if (energy0 === 0) return null;

    const correlations = new Float32Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) {
        let sum = 0;
        let energyLag = 0;
        const limit = n - maxLag;
        for (let i = 0; i < limit; i++) {
            const a = samples[i];
            const b = samples[i + lag];
            sum += a * b;
            energyLag += b * b;
        }
        const denom = Math.sqrt(energy0 * energyLag) || 1;
        correlations[lag] = sum / denom;
    }

    // Find first strong local peak above threshold to avoid subharmonic octave errors.
    let bestLag = -1;
    let bestCorr = 0;
    for (let lag = minLag + 1; lag < maxLag; lag++) {
        const c = correlations[lag];
        if (c > 0.72 && c >= correlations[lag - 1] && c >= correlations[lag + 1]) {
            bestLag = lag;
            bestCorr = c;
            break;
        }
    }
    if (bestLag === -1) {
        for (let lag = minLag; lag <= maxLag; lag++) {
            if (correlations[lag] > bestCorr) {
                bestCorr = correlations[lag];
                bestLag = lag;
            }
        }
    }
    if (bestCorr < 0.65 || bestLag <= 0) return null;

    // Parabolic interpolation around bestLag for sub-sample accuracy.
    let refinedLag = bestLag;
    if (bestLag > minLag && bestLag < maxLag) {
        const prev = correlations[bestLag - 1];
        const curr = correlations[bestLag];
        const next = correlations[bestLag + 1];
        const denom = 2 * (2 * curr - prev - next);
        if (Math.abs(denom) > 1e-6) {
            refinedLag += (next - prev) / denom;
        }
    }

    return {
        freq: sampleRate / refinedLag,
        confidence: bestCorr
    };
}

export function freqToNoteInfo(freq) {
    if (!Number.isFinite(freq) || freq <= 0) return null;
    const midiFloat = 69 + 12 * Math.log2(freq / 440);
    const midi = Math.round(midiFloat);
    const cents = Math.round((midiFloat - midi) * 100);
    const note = NOTE_NAMES[((midi % 12) + 12) % 12];
    const octave = Math.floor(midi / 12) - 1;
    const targetFreq = 440 * Math.pow(2, (midi - 69) / 12);
    return {
        freq,
        note,
        octave,
        label: `${note}${octave}`,
        midi,
        cents,
        targetFreq
    };
}

export function encodeMonoWav(float32Samples, sampleRate = 16000) {
    const length = float32Samples.length;
    const buffer = new ArrayBuffer(44 + length * 2);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i++) {
            view.setUint8(offset + i, str.charCodeAt(i));
        }
    };

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + length * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true); // Block align
    view.setUint16(34, 16, true); // Bits per sample
    writeStr(36, "data");
    view.setUint32(40, length * 2, true);

    let offset = 44;
    for (let i = 0; i < length; i++) {
        const clamped = Math.max(-1, Math.min(1, float32Samples[i]));
        view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
        offset += 2;
    }
    return buffer;
}

export function analyzeSpeechMetrics(targetText, transcriptText, durationSec = 1) {
    const tokenize = (s) =>
        String(s || "")
            .toLowerCase()
            .replace(/[^a-z0-9'\s]/g, " ")
            .split(/\s+/)
            .filter(Boolean);

    const targetWords = tokenize(targetText);
    const spokenWords = tokenize(transcriptText);
    const spokenSet = new Set(spokenWords);

    const matchedWords = targetWords.filter((w) => spokenSet.has(w));
    const missedWords = targetWords.filter((w) => !spokenSet.has(w));
    const fillerCount = spokenWords.filter((w) => FILLER_WORDS.has(w)).length;
    const accuracyPct = targetWords.length > 0 ? Math.round((matchedWords.length / targetWords.length) * 100) : 100;
    const safeSec = Math.max(1, durationSec);
    const wpm = Math.round((spokenWords.length / safeSec) * 60);

    return {
        wordCount: spokenWords.length,
        targetCount: targetWords.length,
        accuracyPct,
        wpm,
        fillerCount,
        missedWords
    };
}
