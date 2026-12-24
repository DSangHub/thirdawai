// Server-side Gemini AI integration (reads process.env.GEMINI_API_KEY — never leaked to clients)
const {
  SAMPLE_MEAL_ESTIMATES,
  decidePortion,
  buildLocalMealPlan,
  buildLocalHealthQnAReply
} = require('./nutrition');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function resolveApiKey(overrideKey) {
  const serverKey = (process.env.GEMINI_API_KEY || '').trim();
  if (serverKey) return { key: serverKey, source: 'server' };
  const devOverride = String(overrideKey || '').trim();
  if (devOverride && devOverride.startsWith('AIza')) return { key: devOverride, source: 'client_override' };
  return { key: '', source: 'none' };
}

function getGeminiStatus() {
  const serverKey = Boolean((process.env.GEMINI_API_KEY || '').trim());
  return {
    serverKeyConfigured: serverKey,
    model: DEFAULT_MODEL,
    mode: serverKey ? 'live_server' : 'demo_fallback'
  };
}

async function callGemini({ apiKey, parts, json = false, temperature = 0.35 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(DEFAULT_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ parts }],
    generationConfig: {
      temperature,
      ...(json ? { responseMimeType: 'application/json' } : {})
    }
  };
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${resp.status}${errText ? ': ' + errText.slice(0, 120) : ''}`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) throw new Error('Empty response from Gemini API');
  return text;
}

function formatHealthContext({ profile, targets, consumed, qnaMap, lunchboxItems }) {
  const qnaLines = Object.entries(qnaMap || {})
    .filter(([, v]) => String(v || '').trim())
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');

  return `User Profile:
- Name: ${profile.name || 'Diner'}, Age: ${profile.age}, Sex basis: ${profile.sex}, Height: ${Math.round(profile.height_cm || 170)} cm, Weight: ${(profile.weight_kg || 75).toFixed(1)} kg, Goal Weight: ${(profile.goal_weight_kg || 70).toFixed(1)} kg, Activity: ${profile.activity}, Pace: ${profile.goal_pace}
- Daily USDA-guided targets: ${targets.calories} kcal, ${targets.protein}g protein, ${targets.carbs}g carbs, ${targets.fat}g fat, <${targets.satFat}g sat fat, ~${targets.fiber}g fiber, <${targets.sodium}mg sodium

Today's intake so far:
- ${consumed.calories} kcal, ${consumed.protein}g protein, ${consumed.carbs}g carbs, ${consumed.fat}g fat, ${consumed.satFat}g sat fat, ${consumed.fiber}g fiber, ${consumed.sodium}mg sodium

Saved in tomorrow's lunchbox (${lunchboxItems.length} item(s)):
${lunchboxItems.slice(0, 3).map(i => `- ${i.name} (${i.calories} kcal)`).join('\n') || '- Empty'}

Health Q&A intake answers:
${qnaLines || '- None provided yet'}`;
}

async function analyzeMealPhoto({
  imageDataUrl,
  sampleId,
  mealType,
  menuPrice,
  userNote,
  profile,
  targets,
  consumed,
  qnaMap,
  lunchboxItems,
  overrideApiKey
}) {
  const { key, source } = resolveApiKey(overrideApiKey);

  if (key && imageDataUrl && imageDataUrl.includes('base64,')) {
    try {
      const [meta, base64Data] = imageDataUrl.split('base64,');
      const mimeMatch = meta.match(/data:(image\/[a-zA-Z0-9.+-]+);/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

      const prompt = `You are the nutrition advisor for thirdawai.com ("Take a third away when eating out, take it home for tomorrow's lunch, don't throw it away").
${formatHealthContext({ profile, targets, consumed, qnaMap, lunchboxItems })}

Meal context: ${mealType || 'Dinner'}, estimated price $${menuPrice || 18}, user note: "${userNote || 'none'}".

Inspect the meal photo carefully and return ONLY valid JSON with these exact keys:
{
  "title": "short dish name",
  "summary": "1 sentence description of portion and visible ingredients",
  "calories": integer whole-meal kcal,
  "protein": integer g,
  "carbs": integer g,
  "fat": integer g,
  "satFat": number g,
  "fiber": number g,
  "sodium": integer mg,
  "weightOz": number estimated food weight in oz,
  "recommended": "whole" | "third" | "half",
  "headline": "Enjoy the whole meal" | "Take a third away" | "Take half away",
  "rationale": "2 concise encouraging sentences referencing today's remaining budget, user's health Q&A focus, and USDA 2020-2025 guidelines",
  "usdaNotes": ["3 concise bullet notes comparing this meal to USDA 2020-2025 guidelines"],
  "storageTip": "1 practical boxing/reheating tip for tomorrow's lunch"
}`;

      const raw = await callGemini({
        apiKey: key,
        json: true,
        temperature: 0.3,
        parts: [
          { text: prompt },
          { inline_data: { mime_type: mimeType, data: base64Data } }
        ]
      });
      const parsed = JSON.parse(raw);
      return {
        ...parsed,
        price: Number(menuPrice) || 18,
        sourceMode: source === 'server' ? 'live_server' : 'live_override'
      };
    } catch (err) {
      const sample = SAMPLE_MEAL_ESTIMATES.find(m => m.id === sampleId) || SAMPLE_MEAL_ESTIMATES[0];
      const fallback = decidePortion(sample, consumed, targets, qnaMap, menuPrice);
      return {
        ...fallback,
        warning: `Gemini API call failed (${err.message}). Showing smart USDA preview estimate.`
      };
    }
  }

  // Fallback local engine
  const sample = SAMPLE_MEAL_ESTIMATES.find(m => m.id === sampleId);
  if (sample) {
    return decidePortion(sample, consumed, targets, qnaMap, menuPrice || sample.price);
  }
  const note = String(userNote || '').toLowerCase();
  let est = {
    title: userNote ? String(userNote).slice(0, 46) : 'Restaurant Entrée Photo',
    summary: 'Estimated from typical U.S. restaurant entrée sizing (Demo Preview). Set GEMINI_API_KEY on the server for live photo recognition.',
    calories: 980, protein: 38, carbs: 88, fat: 48, satFat: 15, fiber: 6, sodium: 1390, weightOz: 15.5, price: Number(menuPrice) || 20,
    storageTip: 'Ask for a box at the start of the meal and set one-third aside before eating.',
    usdaNotes: [
      'Restaurant entrées typically run 25–40% larger than standard USDA serving references.',
      'Boxing a third immediately keeps sodium and saturated fat balanced across the full day.',
      'Add GEMINI_API_KEY to your server .env for live computer-vision analysis.'
    ]
  };
  if (note.includes('salad') || note.includes('poke') || note.includes('salmon') || note.includes('bowl')) {
    est = { ...est, calories: 610, protein: 34, carbs: 50, fat: 26, satFat: 5, fiber: 8, sodium: 740, weightOz: 13.5 };
  } else if (note.includes('burger') || note.includes('fries') || note.includes('pizza') || note.includes('wings')) {
    est = { ...est, calories: 1210, protein: 44, carbs: 102, fat: 68, satFat: 22, fiber: 5, sodium: 1680, weightOz: 16.0 };
  }
  return decidePortion(est, consumed, targets, qnaMap, menuPrice);
}

async function answerHealthQnA({
  question,
  history = [],
  profile,
  targets,
  consumed,
  qnaMap,
  lunchboxItems,
  overrideApiKey
}) {
  const { key, source } = resolveApiKey(overrideApiKey);

  if (key) {
    try {
      const recentHist = history.slice(-6).map(m => `${m.role === 'user' ? 'User' : 'Coach'}: ${m.content}`).join('\n');
      const prompt = `You are the friendly, practical nutrition & portion-pacing coach for thirdawai.com.
Mission: Help diners enjoy the foods they love with sustainable smaller portions (taking a third away when eating out, boxing it for tomorrow's lunch) as an approachable habit—never shaming, never giving medical advice or prescribing/changing medications.

${formatHealthContext({ profile, targets, consumed, qnaMap, lunchboxItems })}

Recent conversation:
${recentHist || '(Start of chat)'}

User's question: ${question}

Respond concisely (3–5 sentences max, plain markdown bullets if helpful). Ground numbers in the user's actual logged intake and USDA 2020–2025 Dietary Guidelines. If medical conditions or GLP-1 medications are mentioned, briefly note to check with their clinician.`;

      const reply = await callGemini({
        apiKey: key,
        json: false,
        temperature: 0.45,
        parts: [{ text: prompt }]
      });
      return {
        reply: reply.trim(),
        sourceMode: source === 'server' ? 'live_server' : 'live_override'
      };
    } catch (err) {
      return {
        reply: buildLocalHealthQnAReply({ question, profile, targets, consumed, qnaMap, lunchboxCount: lunchboxItems.length }),
        sourceMode: 'demo',
        warning: `Gemini API unavailable (${err.message}); answered with USDA local coach.`
      };
    }
  }

  return {
    reply: buildLocalHealthQnAReply({ question, profile, targets, consumed, qnaMap, lunchboxCount: lunchboxItems.length }),
    sourceMode: 'demo'
  };
}

async function generateAiMealPlan({
  profile,
  targets,
  consumed,
  qnaMap,
  lunchboxItems,
  diningOut,
  partnerItems,
  overrideApiKey
}) {
  const { key, source } = resolveApiKey(overrideApiKey);

  if (key) {
    try {
      const partnersText = partnerItems
        .filter(i => i.awai_enabled)
        .slice(0, 8)
        .map(i => `- ${i.name} at ${i.eatery_name} (${i.eatery_cuisine}, ${i.calories} kcal whole, default ${i.default_split} awai)`)
        .join('\n');

      const prompt = `Create a 1-day meal plan for tomorrow for a thirdawai.com diner planning to eat out for ${diningOut}.
${formatHealthContext({ profile, targets, consumed, qnaMap, lunchboxItems })}

Partner eateries offering built-in "awai" boxing:
${partnersText || '- None'}

Return ONLY valid JSON:
{
  "meals": [
    { "type": "Breakfast", "name": "...", "calories": int, "protein": int, "carbs": int, "fat": int, "satFat": number, "fiber": number, "sodium": int, "tip": "..." },
    { "type": "Lunch (Rescued)" or "Lunch", "name": "...", "calories": int, "protein": int, "carbs": int, "fat": int, "satFat": number, "fiber": number, "sodium": int, "tip": "...", "isRescued": boolean },
    { "type": "Afternoon Snack", "name": "...", "calories": int, "protein": int, "carbs": int, "fat": int, "satFat": number, "fiber": number, "sodium": int, "tip": "..." },
    { "type": "Dinner Out (${diningOut})", "name": "...", "calories": int, "protein": int, "carbs": int, "fat": int, "satFat": number, "fiber": number, "sodium": int, "tip": "...", "isDinnerOut": true }
  ]
}
Keep total calories within ±80 kcal of ${targets.calories}, respect dietary preferences/allergies in Health Q&A, and include the saved lunchbox item if one exists.`;

      const raw = await callGemini({
        apiKey: key,
        json: true,
        temperature: 0.5,
        parts: [{ text: prompt }]
      });
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.meals) && parsed.meals.length >= 3) {
        return {
          sourceMode: source === 'server' ? 'live_server' : 'live_override',
          target: targets.calories,
          diningOut,
          meals: parsed.meals
        };
      }
    } catch {
      // Fall through cleanly to local USDA generator
    }
  }

  return buildLocalMealPlan({ targets, lunchboxItems, diningOut, partnerItems, qnaMap });
}

module.exports = {
  getGeminiStatus,
  analyzeMealPhoto,
  answerHealthQnA,
  generateAiMealPlan
};
