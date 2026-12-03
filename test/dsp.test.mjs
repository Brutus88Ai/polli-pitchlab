import test from "node:test";
import assert from "node:assert/strict";
import { detectPitchAutocorrelation, freqToNoteInfo, encodeMonoWav, analyzeSpeechMetrics } from "../pitch-dsp.js";

function synthSine(freq, sampleRate, seconds) {
    const len = Math.floor(sampleRate * seconds);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) {
        buf[i] = 0.5 * Math.sin(2 * Math.PI * freq * (i / sampleRate));
    }
    return buf;
}

test("detectPitchAutocorrelation identifies A4 (440 Hz) and C4 (261.63 Hz) accurately", () => {
    const a4 = detectPitchAutocorrelation(synthSine(440, 44100, 0.08), 44100);
    assert.ok(a4 && Math.abs(a4.freq - 440) < 3, `Expected ~440 Hz, got ${a4?.freq}`);
    const infoA4 = freqToNoteInfo(a4.freq);
    assert.equal(infoA4.note, "A");
    assert.equal(infoA4.octave, 4);
    assert.ok(Math.abs(infoA4.cents) <= 12);

    const c4 = detectPitchAutocorrelation(synthSine(261.63, 44100, 0.08), 44100);
    assert.ok(c4 && Math.abs(c4.freq - 261.63) < 3, `Expected ~261.63 Hz, got ${c4?.freq}`);
    const infoC4 = freqToNoteInfo(c4.freq);
    assert.equal(infoC4.note, "C");
    assert.equal(infoC4.octave, 4);
});

test("encodeMonoWav produces a valid 16-bit PCM RIFF/WAVE header", () => {
    const samples = synthSine(440, 16000, 0.1);
    const wav = encodeMonoWav(samples, 16000);
    assert.equal(wav.byteLength, 44 + samples.length * 2);
    const view = new DataView(wav);
    const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
    assert.equal(riff, "RIFF");
    assert.equal(wave, "WAVE");
    assert.equal(view.getUint32(24, true), 16000);
});

test("analyzeSpeechMetrics computes WPM, filler words, and missed words", () => {
    const m = analyzeSpeechMetrics(
        "Crisp clear consonants carry confident speech",
        "Crisp clear um consonants carry speech",
        30
    );
    assert.equal(m.fillerCount, 1);
    assert.deepEqual(m.missedWords, ["confident"]);
    assert.equal(m.wpm, 12);
    assert.equal(m.accuracyPct, 83);
});
