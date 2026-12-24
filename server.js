require('dotenv').config();
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
  db, uid, hashPassword, verifyPassword, hashToken, dateKey, slugify
} = require('./db');
const {
  HEALTH_QNA_SCHEMA, computeTargets, summarizeDayTotals
} = require('./lib/nutrition');
const {
  getGeminiStatus, analyzeMealPhoto, answerHealthQnA, generateAiMealPlan
} = require('./lib/gemini');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SESSION_COOKIE = 'thirdawai_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

// Security & JSON parsing (larger body limit strictly for /api/analyze-meal)
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/api/analyze-meal', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '512kb' }));

// Cookie parser helper (zero extra dependency)
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function setSessionCookie(res, rawToken) {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function createSession(userId, res) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(tokenHash, userId, expiresAt, now);
  setSessionCookie(res, rawToken);
}

// Attach authenticated user if cookie valid
app.use((req, res, next) => {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw) {
    req.user = null;
    return next();
  }
  const tokenHash = hashToken(raw);
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.role, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    req.user = null;
    return next();
  }
  req.user = { id: row.id, email: row.email, name: row.name, role: row.role };
  req.sessionTokenHash = tokenHash;
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
  next();
}

function getUserContext(userId) {
  const user = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(userId);
  if (!user) return null;

  let profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  if (!profile) {
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO profiles (user_id, age, sex, height_cm, weight_kg, goal_weight_kg, activity, goal_pace, unit_system, updated_at)
                VALUES (?, 35, 'female', 170, 72, 67, 'light', 'gentle', 'imperial', ?)`).run(userId, now);
    profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  }
  profile = { ...profile, name: user.name };

  let stats = db.prepare('SELECT meals_rescued, money_saved, food_waste_oz, calories_balanced FROM user_stats WHERE user_id = ?').get(userId);
  if (!stats) {
    db.prepare('INSERT INTO user_stats (user_id) VALUES (?)').run(userId);
    stats = { meals_rescued: 0, money_saved: 0, food_waste_oz: 0, calories_balanced: 0 };
  }

  const qnaRows = db.prepare('SELECT question_key, answer FROM health_qna WHERE user_id = ?').all(userId);
  const healthQnA = {};
  for (const r of qnaRows) healthQnA[r.question_key] = r.answer;

  const healthChat = db.prepare('SELECT id, role, content, source_mode, created_at FROM health_qna_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 40').all(userId);
  const meals = db.prepare('SELECT * FROM meals WHERE user_id = ? ORDER BY date DESC, created_at ASC').all(userId);
  const lunchbox = db.prepare('SELECT * FROM lunchbox WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  const weightHistory = db.prepare('SELECT date, weight_kg FROM weight_history WHERE user_id = ? ORDER BY date ASC').all(userId);
  const ownedEateries = db.prepare('SELECT * FROM eateries WHERE owner_user_id = ? ORDER BY created_at DESC').all(userId)
    .map(e => ({
      ...e,
      menu: db.prepare('SELECT * FROM menu_items WHERE eatery_id = ? ORDER BY category ASC, name ASC').all(e.id),
      orderCounts: db.prepare(`SELECT status, COUNT(*) as count FROM eatery_orders WHERE eatery_id = ? GROUP BY status`).all(e.id)
    }));
  const myOrders = db.prepare(`
    SELECT o.*, e.name as eatery_name, e.cuisine, m.name as item_name, m.image_url
    FROM eatery_orders o
    JOIN eateries e ON e.id = o.eatery_id
    JOIN menu_items m ON m.id = o.menu_item_id
    WHERE o.user_id = ?
    ORDER BY o.created_at DESC
    LIMIT 25
  `).all(userId);

  const targets = computeTargets(profile);
  const todayConsumed = summarizeDayTotals(meals.filter(m => m.date === dateKey(0)));

  return {
    user,
    profile,
    targets,
    todayConsumed,
    healthQnA,
    healthChat,
    meals,
    lunchbox,
    weightHistory,
    stats,
    ownedEateries,
    myOrders
  };
}

function getAllEateries(cuisineFilter = '', search = '') {
  const rows = db.prepare('SELECT * FROM eateries ORDER BY is_verified DESC, created_at ASC').all();
  return rows
    .filter(e => {
      if (cuisineFilter && cuisineFilter !== 'All' && !e.cuisine.toLowerCase().includes(cuisineFilter.toLowerCase())) return false;
      if (search) {
        const q = search.toLowerCase();
        const hitEatery = e.name.toLowerCase().includes(q) || e.cuisine.toLowerCase().includes(q) || e.neighborhood.toLowerCase().includes(q);
        if (!hitEatery) {
          const itemHit = db.prepare('SELECT 1 FROM menu_items WHERE eatery_id = ? AND (lower(name) LIKE ? OR lower(description) LIKE ?) LIMIT 1').get(e.id, `%${q}%`, `%${q}%`);
          if (!itemHit) return false;
        }
      }
      return true;
    })
    .map(e => ({
      id: e.id,
      slug: e.slug,
      name: e.name,
      cuisine: e.cuisine,
      neighborhood: e.neighborhood,
      address: e.address,
      phone: e.phone,
      description: e.description,
      awai_perk: e.awai_perk,
      prep_note: e.prep_note,
      eco_box_fee: e.eco_box_fee,
      is_verified: e.is_verified,
      is_owner: false,
      menu: db.prepare('SELECT * FROM menu_items WHERE eatery_id = ? ORDER BY awai_enabled DESC, category ASC, name ASC').all(e.id)
    }));
}

function getAllPartnerMenuItems() {
  return db.prepare(`
    SELECT m.*, e.name as eatery_name, e.cuisine as eatery_cuisine
    FROM menu_items m JOIN eateries e ON e.id = m.eatery_id
  `).all();
}

function buildKitchenInstruction(split, diningMode, eatery) {
  const modeLabel = diningMode === 'pickup' ? 'PICKUP ORDER' : 'DINE-IN TABLE';
  if (split === 'whole') {
    return `${modeLabel}: Standard full plate (${eatery.name}). No split box requested.`;
  }
  if (split === 'half') {
    return `${modeLabel} — AWAI 1/2 BOX: Split meal 50/50 at the kitchen pass. Serve half now, pack other half separately for tomorrow’s lunch.`;
  }
  return `${modeLabel} — THIRD-AWAI 1/3 BOX: Plate 2/3 to eat now; box 1/3 separately with lid for tomorrow’s lunch.`;
}

// --- PUBLIC STATUS & SCHEMA ---
app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    app: 'thirdawai.com',
    gemini: getGeminiStatus(),
    healthQnASchema: HEALTH_QNA_SCHEMA,
    eateryCount: db.prepare('SELECT COUNT(*) as c FROM eateries').get().c,
    awaiDishCount: db.prepare('SELECT COUNT(*) as c FROM menu_items WHERE awai_enabled = 1').get().c,
    authenticated: Boolean(req.user)
  });
});

// --- AUTH ---
app.post('/api/auth/register', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = ['diner', 'eatery', 'both'].includes(req.body.role) ? req.body.role : 'diner';

  if (!name || !email || !email.includes('@')) {
    return res.status(400).json({ error: 'Please provide your name and a valid email address.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) {
    return res.status(409).json({ error: 'An account with that email already exists. Please sign in.' });
  }

  const userId = uid('usr');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO users (id, email, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, email, hashPassword(password), role, name, now);
  db.prepare(`INSERT INTO profiles (user_id, age, sex, height_cm, weight_kg, goal_weight_kg, activity, goal_pace, unit_system, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      userId,
      Number(req.body.age) || 35,
      ['female', 'male', 'other'].includes(req.body.sex) ? req.body.sex : 'female',
      Number(req.body.height_cm) || 170,
      Number(req.body.weight_kg) || 74,
      Number(req.body.goal_weight_kg) || 68,
      ['sedentary', 'light', 'moderate', 'active'].includes(req.body.activity) ? req.body.activity : 'light',
      ['gentle', 'steady', 'maintain'].includes(req.body.goal_pace) ? req.body.goal_pace : 'gentle',
      req.body.unit_system === 'metric' ? 'metric' : 'imperial',
      now
    );
  db.prepare('INSERT INTO user_stats (user_id) VALUES (?)').run(userId);
  db.prepare('INSERT INTO weight_history (id, user_id, date, weight_kg, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(uid('w'), userId, dateKey(0), Number(req.body.weight_kg) || 74, now);

  if (req.body.healthQnA && typeof req.body.healthQnA === 'object') {
    const up = db.prepare(`INSERT INTO health_qna (id, user_id, question_key, answer, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, question_key) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`);
    for (const [k, v] of Object.entries(req.body.healthQnA)) {
      if (String(v || '').trim()) up.run(uid('qa'), userId, k, String(v).trim().slice(0, 600), now);
    }
  }

  db.prepare('INSERT INTO health_qna_messages (id, user_id, role, content, source_mode, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uid('msg'), userId, 'assistant', `Welcome to thirdawai, ${name}! Your profile and Health Q&A are saved on the backend. Log a meal, ask me anything about your USDA-guided targets, or browse partner eateries with one-tap **awai** kitchen boxing.`, 'demo', now);

  createSession(userId, res);
  res.status(201).json(getUserContext(userId));
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  createSession(user.id, res);
  res.json(getUserContext(user.id));
});

app.post('/api/auth/logout', (req, res) => {
  if (req.sessionTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json(getUserContext(req.user.id));
});

// --- PROFILE & HEALTH Q&A ---
app.put('/api/profile', requireAuth, (req, res) => {
  const now = new Date().toISOString();
  const name = String(req.body.name || req.user.name).trim().slice(0, 60) || req.user.name;
  const age = Math.min(110, Math.max(18, Number(req.body.age) || 35));
  const sex = ['female', 'male', 'other'].includes(req.body.sex) ? req.body.sex : 'female';
  const heightCm = Math.min(240, Math.max(110, Number(req.body.height_cm) || 170));
  const weightKg = Math.min(350, Math.max(30, Number(req.body.weight_kg) || 74));
  const goalWeightKg = Math.min(350, Math.max(30, Number(req.body.goal_weight_kg) || 68));
  const activity = ['sedentary', 'light', 'moderate', 'active'].includes(req.body.activity) ? req.body.activity : 'light';
  const goalPace = ['gentle', 'steady', 'maintain'].includes(req.body.goal_pace) ? req.body.goal_pace : 'gentle';
  const unitSystem = req.body.unit_system === 'metric' ? 'metric' : 'imperial';

  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  db.prepare(`
    INSERT INTO profiles (user_id, age, sex, height_cm, weight_kg, goal_weight_kg, activity, goal_pace, unit_system, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      age = excluded.age, sex = excluded.sex, height_cm = excluded.height_cm,
      weight_kg = excluded.weight_kg, goal_weight_kg = excluded.goal_weight_kg,
      activity = excluded.activity, goal_pace = excluded.goal_pace,
      unit_system = excluded.unit_system, updated_at = excluded.updated_at
  `).run(req.user.id, age, sex, heightCm, weightKg, goalWeightKg, activity, goalPace, unitSystem, now);

  res.json(getUserContext(req.user.id));
});

app.put('/api/health-qna', requireAuth, (req, res) => {
  const answers = req.body.answers;
  if (!answers || typeof answers !== 'object') {
    return res.status(400).json({ error: 'Answers object is required.' });
  }
  const allowedKeys = new Set(HEALTH_QNA_SCHEMA.map(q => q.key));
  const now = new Date().toISOString();
  const up = db.prepare(`
    INSERT INTO health_qna (id, user_id, question_key, answer, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, question_key) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at
  `);
  for (const [k, v] of Object.entries(answers)) {
    if (!allowedKeys.has(k)) continue;
    up.run(uid('qa'), req.user.id, k, String(v ?? '').trim().slice(0, 600), now);
  }
  res.json(getUserContext(req.user.id));
});

app.post('/api/health-qna/ask', requireAuth, async (req, res) => {
  const question = String(req.body.question || '').trim().slice(0, 600);
  if (!question) return res.status(400).json({ error: 'Please enter a health or meal question.' });

  const ctx = getUserContext(req.user.id);
  const now = new Date().toISOString();
  const userMsgId = uid('msg');
  db.prepare('INSERT INTO health_qna_messages (id, user_id, role, content, source_mode, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userMsgId, req.user.id, 'user', question, 'user', now);

  const result = await answerHealthQnA({
    question,
    history: ctx.healthChat,
    profile: ctx.profile,
    targets: ctx.targets,
    consumed: ctx.todayConsumed,
    qnaMap: ctx.healthQnA,
    lunchboxItems: ctx.lunchbox,
    overrideApiKey: req.headers['x-gemini-key']
  });

  const botNow = new Date(Date.now() + 5).toISOString();
  db.prepare('INSERT INTO health_qna_messages (id, user_id, role, content, source_mode, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uid('msg'), req.user.id, 'assistant', result.reply, result.sourceMode || 'demo', botNow);

  res.json({
    reply: result.reply,
    sourceMode: result.sourceMode,
    warning: result.warning || '',
    healthChat: db.prepare('SELECT id, role, content, source_mode, created_at FROM health_qna_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 40').all(req.user.id)
  });
});

app.delete('/api/health-qna/messages', requireAuth, (req, res) => {
  db.prepare('DELETE FROM health_qna_messages WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

app.post('/api/weight', requireAuth, (req, res) => {
  const weightKg = Number(req.body.weight_kg);
  if (!weightKg || weightKg < 30 || weightKg > 350) {
    return res.status(400).json({ error: 'Invalid weight value.' });
  }
  const t0 = req.body.date || dateKey(0);
  const now = new Date().toISOString();
  db.prepare('UPDATE profiles SET weight_kg = ?, updated_at = ? WHERE user_id = ?').run(weightKg, now, req.user.id);
  db.prepare(`
    INSERT INTO weight_history (id, user_id, date, weight_kg, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET weight_kg = excluded.weight_kg
  `).run(uid('w'), req.user.id, t0, weightKg, now);
  res.json(getUserContext(req.user.id));
});

// --- MEALS & LUNCHBOX ---
app.post('/api/meals', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 120);
  const calories = Math.max(0, Math.round(Number(req.body.calories) || 0));
  if (!name || calories <= 0) return res.status(400).json({ error: 'Meal name and positive calories are required.' });
  const date = req.body.date || dateKey(0);
  const type = String(req.body.type || 'Lunch').slice(0, 30);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO meals (id, user_id, date, type, name, calories, protein, carbs, fat, sat_fat, fiber, sodium, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uid('m'), req.user.id, date, type, name, calories,
    Number(req.body.protein) || 0,
    Number(req.body.carbs) || 0,
    Number(req.body.fat) || 0,
    Number(req.body.satFat ?? req.body.sat_fat) || 0,
    Number(req.body.fiber) || 0,
    Number(req.body.sodium) || 0,
    String(req.body.source || 'logged'),
    now
  );

  // Optionally save boxed thirdawai leftover in same action
  if (req.body.lunchboxItem) {
    const lb = req.body.lunchboxItem;
    const savedCal = Math.max(0, Math.round(Number(lb.calories) || 0));
    const savedMoney = Math.max(0, +(Number(lb.moneySaved) || 0).toFixed(2));
    const savedOz = Math.max(0, +(Number(lb.weightOz) || 5).toFixed(1));
    db.prepare(`
      INSERT INTO lunchbox (id, user_id, name, fraction_label, calories, protein, carbs, fat, sat_fat, fiber, sodium, money_saved, weight_oz, saved_date, storage_tip, image_url, eatery_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid('lb'), req.user.id, String(lb.name || name).slice(0, 120),
      String(lb.fractionLabel || '1/3 boxed'),
      savedCal,
      Number(lb.protein) || 0, Number(lb.carbs) || 0, Number(lb.fat) || 0,
      Number(lb.satFat) || 0, Number(lb.fiber) || 0, Number(lb.sodium) || 0,
      savedMoney, savedOz, dateKey(0),
      String(lb.storageTip || '').slice(0, 300),
      String(lb.imageUrl || '').slice(0, 250),
      String(lb.eateryName || '').slice(0, 80),
      now
    );
    db.prepare(`
      UPDATE user_stats SET
        meals_rescued = meals_rescued + 1,
        money_saved = ROUND(money_saved + ?, 2),
        food_waste_oz = ROUND(food_waste_oz + ?, 1),
        calories_balanced = calories_balanced + ?
      WHERE user_id = ?
    `).run(savedMoney, savedOz, savedCal, req.user.id);
  }

  res.status(201).json(getUserContext(req.user.id));
});

app.delete('/api/meals/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM meals WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json(getUserContext(req.user.id));
});

app.post('/api/lunchbox/:id/eat', requireAuth, (req, res) => {
  const item = db.prepare('SELECT * FROM lunchbox WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!item) return res.status(404).json({ error: 'Lunchbox item not found.' });
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO meals (id, user_id, date, type, name, calories, protein, carbs, fat, sat_fat, fiber, sodium, source, created_at)
    VALUES (?, ?, ?, 'Lunch', ?, ?, ?, ?, ?, ?, ?, ?, 'lunchbox', ?)
  `).run(
    uid('m'), req.user.id, dateKey(0),
    `${item.name} (${item.fraction_label})`,
    item.calories, item.protein, item.carbs, item.fat, item.sat_fat, item.fiber, item.sodium, now
  );
  db.prepare('DELETE FROM lunchbox WHERE id = ? AND user_id = ?').run(item.id, req.user.id);
  res.json(getUserContext(req.user.id));
});

app.delete('/api/lunchbox/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM lunchbox WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json(getUserContext(req.user.id));
});

// --- SERVER-SIDE GEMINI ANALYSIS & MEAL PLAN ---
app.post('/api/analyze-meal', async (req, res) => {
  let profile = { name: 'Guest', age: 36, sex: 'female', height_cm: 170, weight_kg: 75, goal_weight_kg: 70, activity: 'light', goal_pace: 'gentle' };
  let qnaMap = {};
  let lunchboxItems = [];
  let consumed = { calories: 940, protein: 56, carbs: 94, fat: 36, satFat: 9, fiber: 14, sodium: 955 };

  if (req.user) {
    const ctx = getUserContext(req.user.id);
    profile = ctx.profile;
    qnaMap = ctx.healthQnA;
    lunchboxItems = ctx.lunchbox;
    consumed = ctx.todayConsumed;
  }
  const targets = computeTargets(profile);

  const result = await analyzeMealPhoto({
    imageDataUrl: req.body.imageDataUrl,
    sampleId: req.body.sampleId,
    mealType: req.body.mealType,
    menuPrice: req.body.menuPrice,
    userNote: req.body.userNote,
    profile,
    targets,
    consumed,
    qnaMap,
    lunchboxItems,
    overrideApiKey: req.headers['x-gemini-key']
  });
  res.json(result);
});

app.post('/api/meal-plan', async (req, res) => {
  let profile = { name: 'Guest', age: 36, sex: 'female', height_cm: 170, weight_kg: 75, goal_weight_kg: 70, activity: 'light', goal_pace: 'gentle' };
  let qnaMap = {};
  let lunchboxItems = [];
  let consumed = { calories: 0, protein: 0, carbs: 0, fat: 0, satFat: 0, fiber: 0, sodium: 0 };

  if (req.user) {
    const ctx = getUserContext(req.user.id);
    profile = ctx.profile;
    qnaMap = ctx.healthQnA;
    lunchboxItems = ctx.lunchbox;
    consumed = ctx.todayConsumed;
  }
  const targets = computeTargets(profile);
  const partnerItems = getAllPartnerMenuItems();
  const plan = await generateAiMealPlan({
    profile,
    targets,
    consumed,
    qnaMap,
    lunchboxItems,
    diningOut: String(req.body.diningOut || 'Italian'),
    partnerItems,
    overrideApiKey: req.headers['x-gemini-key']
  });
  res.json(plan);
});

// --- PARTNER EATERIES & SIMPLIFIED ORDER + AWAI OPTION ---
app.get('/api/eateries', (req, res) => {
  const list = getAllEateries(String(req.query.cuisine || ''), String(req.query.q || ''));
  if (req.user) {
    const ownedIds = new Set(
      db.prepare('SELECT id FROM eateries WHERE owner_user_id = ?').all(req.user.id).map(r => r.id)
    );
    for (const e of list) e.is_owner = ownedIds.has(e.id);
  }
  res.json({ eateries: list });
});

app.post('/api/eateries/join', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const cuisine = String(req.body.cuisine || '').trim().slice(0, 40);
  const neighborhood = String(req.body.neighborhood || '').trim().slice(0, 50);
  if (!name || !cuisine) {
    return res.status(400).json({ error: 'Eatery name and cuisine are required.' });
  }
  const eateryId = uid('eat');
  const baseSlug = slugify(name);
  const exists = db.prepare('SELECT id FROM eateries WHERE slug = ?').get(baseSlug);
  const slug = exists ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO eateries (id, owner_user_id, slug, name, cuisine, neighborhood, address, phone, description, awai_perk, prep_note, eco_box_fee, is_verified, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    eateryId, req.user.id, slug, name, cuisine,
    neighborhood || 'Local',
    String(req.body.address || '').slice(0, 120),
    String(req.body.phone || '').slice(0, 40),
    String(req.body.description || 'Partner eatery proudly offering effortless kitchen-boxed awai portions.').slice(0, 320),
    String(req.body.awai_perk || 'Free eco-box when you choose thirdawai at order time').slice(0, 160),
    String(req.body.prep_note || 'Kitchen plates 2/3 to enjoy now & seals 1/3 for tomorrow’s lunch').slice(0, 200),
    Math.max(0, Number(req.body.eco_box_fee) || 0),
    now
  );

  // Upgrade role cleanly so user can act as both diner and eatery owner
  if (req.user.role === 'diner') {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run('both', req.user.id);
  }

  // Optional starter signature dish if provided
  if (req.body.starterDish?.name) {
    const d = req.body.starterDish;
    db.prepare(`
      INSERT INTO menu_items (id, eatery_id, name, description, category, price, calories, protein, carbs, fat, sat_fat, fiber, sodium, weight_oz, awai_enabled, default_split, reheat_tip, image_url, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, '', ?)
    `).run(
      uid('mi'), eateryId,
      String(d.name).trim().slice(0, 100),
      String(d.description || '').slice(0, 240),
      String(d.category || 'Entrée').slice(0, 30),
      Math.max(1, Number(d.price) || 18),
      Math.max(50, Math.round(Number(d.calories) || 920)),
      Number(d.protein) || 34, Number(d.carbs) || 82, Number(d.fat) || 38,
      Number(d.sat_fat) || 10, Number(d.fiber) || 6, Number(d.sodium) || 1120,
      Number(d.weight_oz) || 15,
      d.default_split === 'half' ? 'half' : 'third',
      String(d.reheat_tip || 'Reheat gently tomorrow with a splash of water.').slice(0, 220),
      now
    );
  }

  res.status(201).json({
    eatery: {
      ...db.prepare('SELECT * FROM eateries WHERE id = ?').get(eateryId),
      menu: db.prepare('SELECT * FROM menu_items WHERE eatery_id = ?').all(eateryId)
    },
    account: getUserContext(req.user.id)
  });
});

function assertEateryOwner(eateryId, userId, res) {
  const e = db.prepare('SELECT * FROM eateries WHERE id = ?').get(eateryId);
  if (!e) { res.status(404).json({ error: 'Eatery not found.' }); return null; }
  if (e.owner_user_id !== userId) { res.status(403).json({ error: 'Only the eatery owner can manage this kitchen.' }); return null; }
  return e;
}

app.post('/api/eateries/:id/menu', requireAuth, (req, res) => {
  const eatery = assertEateryOwner(req.params.id, req.user.id, res);
  if (!eatery) return;
  const name = String(req.body.name || '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: 'Dish name is required.' });
  const now = new Date().toISOString();
  const itemId = uid('mi');
  db.prepare(`
    INSERT INTO menu_items (id, eatery_id, name, description, category, price, calories, protein, carbs, fat, sat_fat, fiber, sodium, weight_oz, awai_enabled, default_split, reheat_tip, image_url, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
  `).run(
    itemId, eatery.id, name,
    String(req.body.description || '').slice(0, 260),
    String(req.body.category || 'Entrée').slice(0, 30),
    Math.max(1, Number(req.body.price) || 18),
    Math.max(50, Math.round(Number(req.body.calories) || 850)),
    Number(req.body.protein) || 30,
    Number(req.body.carbs) || 75,
    Number(req.body.fat) || 34,
    Number(req.body.sat_fat) || 9,
    Number(req.body.fiber) || 5,
    Number(req.body.sodium) || 1050,
    Number(req.body.weight_oz) || 14,
    req.body.awai_enabled === false || req.body.awai_enabled === 0 ? 0 : 1,
    req.body.default_split === 'half' ? 'half' : 'third',
    String(req.body.reheat_tip || 'Box sealed with lid; reheat gently for tomorrow’s lunch.').slice(0, 220),
    now
  );
  res.status(201).json({ item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(itemId), account: getUserContext(req.user.id) });
});

app.patch('/api/eateries/:id/menu/:itemId', requireAuth, (req, res) => {
  const eatery = assertEateryOwner(req.params.id, req.user.id, res);
  if (!eatery) return;
  const item = db.prepare('SELECT * FROM menu_items WHERE id = ? AND eatery_id = ?').get(req.params.itemId, eatery.id);
  if (!item) return res.status(404).json({ error: 'Menu item not found.' });

  const awaiEnabled = req.body.awai_enabled !== undefined ? (req.body.awai_enabled ? 1 : 0) : item.awai_enabled;
  const defaultSplit = req.body.default_split ? (req.body.default_split === 'half' ? 'half' : 'third') : item.default_split;
  const price = req.body.price !== undefined ? Math.max(1, Number(req.body.price) || item.price) : item.price;

  db.prepare('UPDATE menu_items SET awai_enabled = ?, default_split = ?, price = ? WHERE id = ?')
    .run(awaiEnabled, defaultSplit, price, item.id);
  res.json({ item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(item.id), account: getUserContext(req.user.id) });
});

app.delete('/api/eateries/:id/menu/:itemId', requireAuth, (req, res) => {
  const eatery = assertEateryOwner(req.params.id, req.user.id, res);
  if (!eatery) return;
  db.prepare('DELETE FROM menu_items WHERE id = ? AND eatery_id = ?').run(req.params.itemId, eatery.id);
  res.json({ ok: true, account: getUserContext(req.user.id) });
});

app.post('/api/eateries/:id/orders', (req, res) => {
  const eatery = db.prepare('SELECT * FROM eateries WHERE id = ?').get(req.params.id);
  if (!eatery) return res.status(404).json({ error: 'Eatery not found.' });
  const item = db.prepare('SELECT * FROM menu_items WHERE id = ? AND eatery_id = ?').get(req.body.menu_item_id, eatery.id);
  if (!item) return res.status(404).json({ error: 'Menu item not found.' });

  const requestedSplit = ['whole', 'third', 'half'].includes(req.body.split) ? req.body.split : 'third';
  const split = item.awai_enabled ? requestedSplit : 'whole';
  const diningMode = req.body.dining_mode === 'pickup' ? 'pickup' : 'dine_in';
  const dinerName = String(req.body.diner_name || req.user?.name || 'Guest Diner').trim().slice(0, 60);
  const dinerPhone = String(req.body.diner_phone || '').trim().slice(0, 30);
  const notes = String(req.body.notes || '').trim().slice(0, 260);

  const boxFrac = split === 'whole' ? 0 : split === 'third' ? 1 / 3 : 0.5;
  const eatFrac = 1 - boxFrac;
  const perkDiscount = (split !== 'whole' && eatery.awai_perk.includes('$1')) ? 1 : 0;
  const priceTotal = Math.max(1, +(item.price - perkDiscount + (split !== 'whole' ? eatery.eco_box_fee : 0)).toFixed(2));
  const savedValue = +(item.price * boxFrac + perkDiscount).toFixed(2);
  const eatCalories = Math.round(item.calories * eatFrac);
  const boxCalories = Math.round(item.calories * boxFrac);
  const kitchenInstruction = buildKitchenInstruction(split, diningMode, eatery);

  const orderId = uid('ord');
  const now = new Date().toISOString();
  const shouldLog = Boolean(req.user && req.body.logToJournal !== false);

  db.prepare(`
    INSERT INTO eatery_orders (id, eatery_id, menu_item_id, user_id, diner_name, diner_phone, split, dining_mode, notes, kitchen_instruction, price_total, saved_value, eat_calories, box_calories, status, logged_to_diner, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)
  `).run(
    orderId, eatery.id, item.id, req.user ? req.user.id : null,
    dinerName, dinerPhone, split, diningMode, notes, kitchenInstruction,
    priceTotal, savedValue, eatCalories, boxCalories, shouldLog ? 1 : 0, now, now
  );

  // Sync directly into the signed-in diner's meal log & tomorrow's lunchbox
  if (shouldLog) {
    const label = split === 'whole' ? '' : split === 'third' ? ' (2/3 via awai)' : ' (1/2 via awai)';
    db.prepare(`
      INSERT INTO meals (id, user_id, date, type, name, calories, protein, carbs, fat, sat_fat, fiber, sodium, source, eatery_order_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid('m'), req.user.id, dateKey(0),
      String(req.body.mealType || 'Dinner').slice(0, 20),
      `${item.name} — ${eatery.name}${label}`,
      eatCalories,
      Math.round(item.protein * eatFrac),
      Math.round(item.carbs * eatFrac),
      Math.round(item.fat * eatFrac),
      +(item.sat_fat * eatFrac).toFixed(1),
      +(item.fiber * eatFrac).toFixed(1),
      Math.round(item.sodium * eatFrac),
      split === 'whole' ? 'logged' : 'thirdawai',
      orderId, now
    );

    if (boxFrac > 0) {
      const savedOz = +(item.weight_oz * boxFrac).toFixed(1);
      db.prepare(`
        INSERT INTO lunchbox (id, user_id, name, fraction_label, calories, protein, carbs, fat, sat_fat, fiber, sodium, money_saved, weight_oz, saved_date, storage_tip, image_url, eatery_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uid('lb'), req.user.id, item.name,
        split === 'third' ? '1/3 kitchen-boxed' : '1/2 kitchen-boxed',
        boxCalories,
        Math.round(item.protein * boxFrac),
        Math.round(item.carbs * boxFrac),
        Math.round(item.fat * boxFrac),
        +(item.sat_fat * boxFrac).toFixed(1),
        +(item.fiber * boxFrac).toFixed(1),
        Math.round(item.sodium * boxFrac),
        savedValue, savedOz, dateKey(0),
        item.reheat_tip || 'Boxed at the kitchen for tomorrow’s lunch.',
        item.image_url || '',
        eatery.name, now
      );
      db.prepare(`
        UPDATE user_stats SET
          meals_rescued = meals_rescued + 1,
          money_saved = ROUND(money_saved + ?, 2),
          food_waste_oz = ROUND(food_waste_oz + ?, 1),
          calories_balanced = calories_balanced + ?
        WHERE user_id = ?
      `).run(savedValue, savedOz, boxCalories, req.user.id);
    }
  }

  const order = db.prepare('SELECT * FROM eatery_orders WHERE id = ?').get(orderId);
  res.status(201).json({
    order,
    account: req.user ? getUserContext(req.user.id) : null
  });
});

app.get('/api/eateries/:id/orders', requireAuth, (req, res) => {
  const eatery = assertEateryOwner(req.params.id, req.user.id, res);
  if (!eatery) return;
  const orders = db.prepare(`
    SELECT o.*, m.name as item_name, m.category
    FROM eatery_orders o JOIN menu_items m ON m.id = o.menu_item_id
    WHERE o.eatery_id = ?
    ORDER BY CASE o.status WHEN 'new' THEN 1 WHEN 'prepping' THEN 2 WHEN 'ready' THEN 3 ELSE 4 END, o.created_at DESC
  `).all(eatery.id);
  res.json({ orders });
});

app.patch('/api/eateries/:id/orders/:orderId', requireAuth, (req, res) => {
  const eatery = assertEateryOwner(req.params.id, req.user.id, res);
  if (!eatery) return;
  const status = req.body.status;
  if (!['new', 'prepping', 'ready', 'completed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE eatery_orders SET status = ?, updated_at = ? WHERE id = ? AND eatery_id = ?')
    .run(status, now, req.params.orderId, eatery.id);
  res.json({
    order: db.prepare('SELECT * FROM eatery_orders WHERE id = ? AND eatery_id = ?').get(req.params.orderId, eatery.id)
  });
});

app.get('/api/my-orders', requireAuth, (req, res) => {
  const orders = db.prepare(`
    SELECT o.*, e.name as eatery_name, m.name as item_name
    FROM eatery_orders o JOIN eateries e ON e.id = o.eatery_id JOIN menu_items m ON m.id = o.menu_item_id
    WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 30
  `).all(req.user.id);
  res.json({ orders });
});

// Static frontend
app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API endpoint not found.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error('[thirdawai server error]', err);
  res.status(500).json({ error: 'Unexpected server error.' });
});

app.listen(PORT, () => {
  const g = getGeminiStatus();
  console.log(`thirdawai.com running on http://localhost:${PORT} (Gemini: ${g.mode})`);
});
