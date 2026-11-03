import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();
process.env.DISABLE_HMR = 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);

app.use(express.json());

// Initialize GoogleGenAI client (GEMINI_API_KEY from environment)
const apiKey = process.env.GEMINI_API_KEY || '';
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

// Voice phrases mapping for retro arcade announcements
const VOICE_SCRIPTS: Record<string, { text: string; voice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr'; style: string }> = {
  ready_go: {
    text: "Ready! Go! Welcome to Blocato!",
    voice: "Fenrir",
    style: "Energetic retro video game arcade tournament announcer shouting excitedly",
  },
  tetris: {
    text: "BLOCATO! Quad line clear!",
    voice: "Zephyr",
    style: "Hyped arcade fighting game announcer shouting triumphantly",
  },
  back_to_back: {
    text: "Back to Back! Unstoppable!",
    voice: "Fenrir",
    style: "Loud excited arcade announcer",
  },
  tspin: {
    text: "T-Spin! Brilliant move!",
    voice: "Puck",
    style: "Futuristic energetic arcade voice",
  },
  level_up: {
    text: "Level Up! Speed increasing!",
    voice: "Zephyr",
    style: "Fast-paced video game announcer",
  },
  game_over: {
    text: "Game Over! Insert coin to continue!",
    voice: "Charon",
    style: "Classic 90s arcade cabinet deep dramatic voice",
  },
  new_record: {
    text: "NEW HIGH SCORE! Hall of Fame unlocked!",
    voice: "Zephyr",
    style: "Celebrating victory announcer with extreme excitement",
  },
  combo: {
    text: "Combo Multiplier!",
    voice: "Puck",
    style: "Punchy snappy video game callout",
  },
};

// In-memory cache for generated voice clips to reduce API calls and latency
const voiceCache = new Map<string, string>();

// API Route: AI Voice Announcement Generation using gemini-3.8-flash-lite-tts
app.post('/api/ai-voice', async (req, res) => {
  try {
    const { cue, customText } = req.body;
    const cacheKey = customText ? `custom_${customText}` : cue;

    if (voiceCache.has(cacheKey)) {
      return res.json({ audio: voiceCache.get(cacheKey), fromCache: true });
    }

    if (!ai) {
      return res.status(503).json({ error: 'Gemini API key is not configured.' });
    }

    const script = VOICE_SCRIPTS[cue] || {
      text: customText || "Great job!",
      voice: "Zephyr",
      style: "Energetic video game announcer",
    };

    const textToSay = customText || script.text;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Say with ${script.style}: "${textToSay}"`,
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: script.voice },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!base64Audio) {
      return res.status(500).json({ error: 'Failed to extract generated audio from model.' });
    }

    voiceCache.set(cacheKey, base64Audio);
    return res.json({ audio: base64Audio, fromCache: false });
  } catch (error: unknown) {
    console.error('Error generating AI voice:', error);
    const msg = error instanceof Error ? error.message : 'Voice generation failed';
    return res.status(500).json({ error: msg });
  }
});

// API Route: Generate AI 8-bit Melody / Chiptune themes
app.post('/api/ai-melody', async (req, res) => {
  try {
    const { mood = 'neon_arcade' } = req.body;

    if (!ai) {
      return res.status(503).json({ error: 'Gemini API key is not configured.' });
    }

    const prompt = `You are an 8-bit chiptune sound designer. Generate a sequence of 16 musical notes for a ${mood} Tetris theme.
Return JSON with format:
{
  "name": "string",
  "bpm": 130,
  "notes": [
    {"note": "E5", "freq": 659.25, "duration": 4},
    ...
  ]
}
Include frequencies in Hz. Duration in 16th notes (2 = eighth, 4 = quarter). Keep it catchy, energetic, and loopable.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const text = response.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(500).json({ error: 'Empty melody response' });
    }

    const data = JSON.parse(text);
    return res.json(data);
  } catch (error: unknown) {
    console.error('Error generating AI melody:', error);
    const msg = error instanceof Error ? error.message : 'Melody generation failed';
    return res.status(500).json({ error: msg });
  }
});

// API Route: Generate AI 10x10 Pixel-Art Avatar
app.post('/api/ai-avatar', async (req, res) => {
  try {
    const { prompt = 'retro arcade warrior' } = req.body;

    if (!ai) {
      return res.status(503).json({ error: 'Gemini API key is not configured.' });
    }

    const aiPrompt = `You are an expert 8-bit retro arcade pixel artist.
Create a 10x10 pixel art avatar character based on the prompt: "${prompt}".
Requirements:
1. Return a JSON object with:
{
  "name": "Short character title",
  "grid": [
    // exactly 10 arrays, each containing 10 hex color strings (e.g. "#38bdf8", "#0f172a", "#f43f5e", or "" for transparent)
  ]
}
2. The grid MUST have dimensions 10 rows by 10 columns.
3. Use vibrant, high-contrast arcade colors. Use "" (empty string) for transparent outer background. Ensure character features (eyes, face/mask, silhouette) are recognizable in pixel art.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: aiPrompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const text = response.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(500).json({ error: 'Empty avatar response' });
    }

    const data = JSON.parse(text);
    return res.json(data);
  } catch (error: unknown) {
    console.error('Error generating AI avatar:', error);
    const msg = error instanceof Error ? error.message : 'Avatar generation failed';
    return res.status(500).json({ error: msg });
  }
});

// Setup Vite middleware in dev or static files in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Blocato® Arcade server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch(console.error);
