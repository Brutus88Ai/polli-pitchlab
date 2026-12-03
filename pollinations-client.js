export const API_BASE = "https://gen.pollinations.ai";

export class PitchCoachClient {
    getApiKey() {
        const widget = typeof document !== "undefined" ? document.querySelector("polli-connect") : null;
        return widget?.apiKey || localStorage.getItem("polli:key") || null;
    }

    async transcribeAudio(wavBuffer) {
        const key = this.getApiKey();
        if (!key) throw new Error("Connect via <polli-connect> to transcribe audio (BYOP).");

        const form = new FormData();
        form.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "practice.wav");
        form.append("model", "openai/whisper-large-v3");
        form.append("response_format", "verbose_json");

        const res = await fetch(`${API_BASE}/v1/audio/transcriptions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}` },
            body: form
        });
        if (!res.ok) {
            throw new Error(`Transcription failed (${res.status}): ${await res.text()}`);
        }
        return await res.json();
    }

    async getCoachFeedback({ mode, summary }) {
        const key = this.getApiKey();
        if (!key) throw new Error("Connect via <polli-connect> for AI coaching (BYOP).");

        const system = mode === "singing"
            ? "You are a warm, practical vocal coach. Give 3 concise, actionable tips based on the user's measured pitch accuracy, average cents offset, and flat/sharp notes, plus one 1-sentence spoken drill."
            : "You are a clear speaking and pronunciation coach. Give 3 concise, actionable tips based on the user's target script, Whisper transcript, WPM, and missed words, plus one short spoken practice sentence.";

        const res = await fetch(`${API_BASE}/v1/chat/completions`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${key}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "openai/gpt-5.4-nano",
                messages: [
                    { role: "system", content: system },
                    { role: "user", content: summary }
                ]
            })
        });
        if (!res.ok) {
            throw new Error(`Coaching failed (${res.status}): ${await res.text()}`);
        }
        const data = await res.json();
        return data.choices?.[0]?.message?.content?.trim() || "No coaching text returned.";
    }

    async synthesizeDrillSpeech(text) {
        const key = this.getApiKey();
        if (!key) throw new Error("Connect via <polli-connect> to play spoken audio drills.");

        const res = await fetch(`${API_BASE}/v1/audio/speech`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${key}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "openai/tts-1",
                voice: "alloy",
                input: text.slice(0, 600)
            })
        });
        if (!res.ok) {
            throw new Error(`Speech synthesis failed (${res.status}): ${await res.text()}`);
        }
        const blob = await res.blob();
        return URL.createObjectURL(blob);
    }
}
