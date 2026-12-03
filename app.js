import { detectPitchAutocorrelation, freqToNoteInfo, encodeMonoWav, analyzeSpeechMetrics } from "./pitch-dsp.js";
import { PitchCoachClient } from "./pollinations-client.js";

const client = new PitchCoachClient();

const SCALES = {
    c_major: [
        { label: "C4", freq: 261.63 }, { label: "D4", freq: 293.66 }, { label: "E4", freq: 329.63 },
        { label: "F4", freq: 349.23 }, { label: "G4", freq: 392.00 }
    ],
    fifth_jump: [
        { label: "C4", freq: 261.63 }, { label: "G4", freq: 392.00 }, { label: "C5", freq: 523.25 }, { label: "G4", freq: 392.00 }
    ],
    minor_arp: [
        { label: "A3", freq: 220.00 }, { label: "C4", freq: 261.63 }, { label: "E4", freq: 329.63 }, { label: "A4", freq: 440.00 }
    ],
    sustain_a4: [
        { label: "A4", freq: 440.00 }, { label: "A4", freq: 440.00 }, { label: "A4", freq: 440.00 }
    ]
};

const SPEAK_SCRIPTS = {
    clear_pitch: "We built PitchLab so anyone can practice clear speaking and steady singing pitch right inside the browser, with instant feedback powered by your own Pollen.",
    tongue_twister: "Crisp clear consonants carry confident communication cleanly across crowded concert halls.",
    storytelling: "When the lighthouse lamp flickered at dusk, every ship along the coast turned toward the steady golden beam."
};

const pitchHistory = [];
let pitchStats = { totalFrames: 0, onPitchFrames: 0, centsSum: 0, notes: new Set() };
let singMicActive = false;
let singAudioCtx = null;
let singStream = null;
let singRaf = null;

let speakRecActive = false;
let speakStream = null;
let speakCtx = null;
let speakChunks = [];
let recordedWavBuffer = null;
let recordedSec = 0;
let lastCoachText = "";

const canvas = document.getElementById("pitch-canvas");
const ctx = canvas.getContext("2d");

function drawPitchCanvas() {
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#060a14";
    ctx.fillRect(0, 0, w, h);

    // Draw reference scale lane bands (MIDI 55..76)
    const minMidi = 55, maxMidi = 76;
    ctx.strokeStyle = "rgba(148,163,184,0.14)";
    ctx.font = "11px monospace";
    ctx.fillStyle = "#64748b";
    for (let m = minMidi; m <= maxMidi; m += 2) {
        const y = h - ((m - minMidi) / (maxMidi - minMidi)) * (h - 24) - 12;
        ctx.beginPath(); ctx.moveTo(42, y); ctx.lineTo(w, y); ctx.stroke();
        const info = freqToNoteInfo(440 * Math.pow(2, (m - 69) / 12));
        if (info) ctx.fillText(info.label, 8, y + 4);
    }

    // Highlight target guide notes
    const scale = SCALES[document.getElementById("scale-select").value] || SCALES.c_major;
    ctx.strokeStyle = "rgba(56,189,248,0.28)";
    ctx.lineWidth = 2;
    scale.forEach((n) => {
        const info = freqToNoteInfo(n.freq);
        if (!info) return;
        const y = h - ((info.midi - minMidi) / (maxMidi - minMidi)) * (h - 24) - 12;
        ctx.beginPath(); ctx.moveTo(42, y); ctx.lineTo(w, y); ctx.stroke();
    });

    // Plot pitch curve
    const pts = pitchHistory.slice(-140);
    if (pts.length > 1) {
        ctx.lineWidth = 3;
        for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1], p1 = pts[i];
            if (!p0 || !p1) continue;
            const x0 = 46 + ((i - 1) / 140) * (w - 56);
            const x1 = 46 + (i / 140) * (w - 56);
            const y0 = h - ((p0.midiFloat - minMidi) / (maxMidi - minMidi)) * (h - 24) - 12;
            const y1 = h - ((p1.midiFloat - minMidi) / (maxMidi - minMidi)) * (h - 24) - 12;
            ctx.strokeStyle = Math.abs(p1.cents) <= 18 ? "#22c55e" : "#f59e0b";
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
    }
}

function playGuideScale() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ac = new AudioCtx();
    const notes = SCALES[document.getElementById("scale-select").value] || SCALES.c_major;
    const now = ac.currentTime;
    notes.forEach((n, idx) => {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = "triangle";
        osc.frequency.value = n.freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.45);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.45 + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.45 + 0.4);
        osc.connect(gain); gain.connect(ac.destination);
        osc.start(now + idx * 0.45);
        osc.stop(now + idx * 0.45 + 0.42);
    });
}

async function toggleSingMic() {
    const btn = document.getElementById("btn-mic-sing");
    if (singMicActive) {
        singMicActive = false;
        if (singRaf) cancelAnimationFrame(singRaf);
        singStream?.getTracks().forEach((t) => t.stop());
        singAudioCtx?.close();
        btn.textContent = "🎤 Start Pitch Mic";
        return;
    }

    singStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    singAudioCtx = new AudioCtx();
    const source = singAudioCtx.createMediaStreamSource(singStream);
    const analyser = singAudioCtx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    singMicActive = true;
    btn.textContent = "⏹ Stop Pitch Mic";

    const step = () => {
        if (!singMicActive) return;
        analyser.getFloatTimeDomainData(buf);
        const det = detectPitchAutocorrelation(buf, singAudioCtx.sampleRate);
        if (det) {
            const info = freqToNoteInfo(det.freq);
            if (info) {
                const midiFloat = 69 + 12 * Math.log2(det.freq / 440);
                pitchHistory.push({ ...info, midiFloat });
                pitchStats.totalFrames += 1;
                if (Math.abs(info.cents) <= 20) pitchStats.onPitchFrames += 1;
                pitchStats.centsSum += info.cents;
                pitchStats.notes.add(info.label);

                document.getElementById("note-val").textContent = info.label;
                document.getElementById("freq-val").textContent = `${det.freq.toFixed(1)} Hz`;
                document.getElementById("cents-val").textContent = `${info.cents >= 0 ? "+" : ""}${info.cents} ¢`;
                const acc = Math.round((pitchStats.onPitchFrames / pitchStats.totalFrames) * 100);
                document.getElementById("accuracy-val").textContent = `${acc}%`;
                const pct = Math.max(5, Math.min(95, 50 + info.cents));
                document.getElementById("cents-needle").style.left = `${pct}%`;
            }
        } else {
            pitchHistory.push(null);
        }
        drawPitchCanvas();
        singRaf = requestAnimationFrame(step);
    };
    step();
}

async function handleVocalCoach() {
    const out = document.getElementById("sing-feedback");
    if (!client.getApiKey()) {
        out.textContent = "Please sign in with <polli-connect> above to request AI vocal coaching (BYOP).";
        return;
    }
    const scaleName = document.getElementById("scale-select").selectedOptions[0].text;
    const acc = pitchStats.totalFrames ? Math.round((pitchStats.onPitchFrames / pitchStats.totalFrames) * 100) : 0;
    const avgCents = pitchStats.totalFrames ? Math.round(pitchStats.centsSum / pitchStats.totalFrames) : 0;
    const summary = `Scale practiced: ${scaleName}. Frames captured: ${pitchStats.totalFrames}. In-tune percentage: ${acc}%. Average pitch offset: ${avgCents} cents. Notes hit: ${[...pitchStats.notes].join(", ") || "none yet"}.`;
    out.textContent = "Requesting personalized vocal coaching from Pollinations...";
    try {
        lastCoachText = await client.getCoachFeedback({ mode: "singing", summary });
        out.textContent = lastCoachText;
        document.getElementById("btn-speak-sing").classList.remove("hidden");
    } catch (e) {
        out.textContent = `Coaching error: ${e.message}`;
    }
}

async function toggleSpeakRecording() {
    const btn = document.getElementById("btn-rec-speak");
    if (speakRecActive) {
        speakRecActive = false;
        speakStream?.getTracks().forEach((t) => t.stop());
        const sr = speakCtx?.sampleRate || 16000;
        await speakCtx?.close();

        // Downsample to 16kHz mono for fast, crisp Whisper uploads
        const total = speakChunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(total);
        let offset = 0;
        speakChunks.forEach((c) => { merged.set(c, offset); offset += c.length; });
        const ratio = sr / 16000;
        const outLen = Math.max(1, Math.floor(merged.length / ratio));
        const down = new Float32Array(outLen);
        for (let i = 0; i < outLen; i++) down[i] = merged[Math.floor(i * ratio)];
        recordedSec = down.length / 16000;
        recordedWavBuffer = encodeMonoWav(down, 16000);
        document.getElementById("speak-dur").textContent = `${recordedSec.toFixed(1)}s`;
        btn.textContent = "⏺ Record Speech";
        return;
    }

    speakChunks = [];
    speakStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    speakCtx = new AudioCtx();
    const src = speakCtx.createMediaStreamSource(speakStream);
    const proc = speakCtx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (e) => {
        if (speakRecActive) speakChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    src.connect(proc); proc.connect(speakCtx.destination);
    speakRecActive = true;
    btn.textContent = "⏹ Stop Recording";
}

async function handleAnalyzeSpeech() {
    const fb = document.getElementById("speak-feedback");
    if (!recordedWavBuffer) return alert("Record your voice first before analyzing.");
    if (!client.getApiKey()) {
        fb.textContent = "Please sign in with <polli-connect> above to transcribe & analyze speech (BYOP).";
        return;
    }
    fb.textContent = "Uploading WAV to Pollinations Whisper (openai/whisper-large-v3)...";
    try {
        const res = await client.transcribeAudio(recordedWavBuffer);
        const transcript = res.text || "";
        document.getElementById("transcript-text").textContent = transcript || "(Empty transcript)";
        const target = document.getElementById("target-script").value;
        const metrics = analyzeSpeechMetrics(target, transcript, recordedSec);
        document.getElementById("speak-acc").textContent = `${metrics.accuracyPct}%`;
        document.getElementById("speak-wpm").textContent = `${metrics.wpm}`;
        document.getElementById("speak-fillers").textContent = `${metrics.fillerCount}`;

        fb.textContent = "Generating AI pronunciation & pacing feedback...";
        const summary = `Target script: "${target}". Transcript: "${transcript}". Accuracy: ${metrics.accuracyPct}%. Pace: ${metrics.wpm} WPM. Fillers: ${metrics.fillerCount}. Missed words: ${metrics.missedWords.join(", ") || "none"}.`;
        lastCoachText = await client.getCoachFeedback({ mode: "speaking", summary });
        fb.textContent = lastCoachText;
        document.getElementById("btn-tts-speak").classList.remove("hidden");
    } catch (e) {
        fb.textContent = `Speech analysis error: ${e.message}`;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    drawPitchCanvas();
    const targetBox = document.getElementById("target-script");
    const promptSel = document.getElementById("prompt-select");
    targetBox.value = SPEAK_SCRIPTS[promptSel.value];
    promptSel.addEventListener("change", () => { targetBox.value = SPEAK_SCRIPTS[promptSel.value]; });

    document.getElementById("tab-singing").addEventListener("click", (e) => {
        e.target.classList.add("active");
        document.getElementById("tab-speaking").classList.remove("active");
        document.getElementById("panel-singing").classList.remove("hidden");
        document.getElementById("panel-speaking").classList.add("hidden");
    });
    document.getElementById("tab-speaking").addEventListener("click", (e) => {
        e.target.classList.add("active");
        document.getElementById("tab-singing").classList.remove("active");
        document.getElementById("panel-speaking").classList.remove("hidden");
        document.getElementById("panel-singing").classList.add("hidden");
    });

    document.getElementById("btn-play-guide").addEventListener("click", playGuideScale);
    document.getElementById("btn-mic-sing").addEventListener("click", () => toggleSingMic().catch((e) => alert(e.message)));
    document.getElementById("btn-coach-sing").addEventListener("click", handleVocalCoach);
    document.getElementById("btn-speak-sing").addEventListener("click", async () => {
        try {
            const url = await client.synthesizeDrillSpeech(lastCoachText || "Hum a steady C major scale with relaxed breath support.");
            const audio = document.getElementById("sing-audio");
            audio.src = url; audio.classList.remove("hidden"); audio.play();
        } catch (e) { alert(e.message); }
    });

    document.getElementById("btn-rec-speak").addEventListener("click", () => toggleSpeakRecording().catch((e) => alert(e.message)));
    document.getElementById("btn-analyze-speak").addEventListener("click", handleAnalyzeSpeech);
    document.getElementById("btn-tts-speak").addEventListener("click", async () => {
        try {
            const url = await client.synthesizeDrillSpeech(document.getElementById("target-script").value);
            const audio = document.getElementById("speak-audio");
            audio.src = url; audio.classList.remove("hidden"); audio.play();
        } catch (e) { alert(e.message); }
    });

    const connectWidget = document.querySelector("polli-connect");
    if (connectWidget) {
        connectWidget.addEventListener("change", () => {
            const key = connectWidget.apiKey;
            if (key) {
                localStorage.setItem("polli:key", key);
                document.getElementById("auth-status").textContent = `BYOP Connected (${key.slice(0, 6)}…)`;
            } else {
                localStorage.removeItem("polli:key");
                document.getElementById("auth-status").textContent = "Local Tuner Ready · Sign in for AI Coaching";
            }
        });
    }
});
