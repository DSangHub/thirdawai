// SQLite database setup via Node 22 built-in node:sqlite (zero native compilation)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, 'data', 'thirdawai.db'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function dateKey(offsetDays = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function slugify(str) {
  return String(str || 'eatery')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'eatery';
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'diner',
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY,
      age INTEGER NOT NULL DEFAULT 36,
      sex TEXT NOT NULL DEFAULT 'female',
      height_cm REAL NOT NULL DEFAULT 170,
      weight_kg REAL NOT NULL DEFAULT 75,
      goal_weight_kg REAL NOT NULL DEFAULT 70,
      activity TEXT NOT NULL DEFAULT 'light',
      goal_pace TEXT NOT NULL DEFAULT 'gentle',
      unit_system TEXT NOT NULL DEFAULT 'imperial',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS health_qna (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      question_key TEXT NOT NULL,
      answer TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, question_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS health_qna_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      source_mode TEXT NOT NULL DEFAULT 'demo',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      calories INTEGER NOT NULL,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      sat_fat REAL NOT NULL DEFAULT 0,
      fiber REAL NOT NULL DEFAULT 0,
      sodium REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'logged',
      eatery_order_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lunchbox (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      fraction_label TEXT NOT NULL,
      calories INTEGER NOT NULL,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      sat_fat REAL NOT NULL DEFAULT 0,
      fiber REAL NOT NULL DEFAULT 0,
      sodium REAL NOT NULL DEFAULT 0,
      money_saved REAL NOT NULL DEFAULT 0,
      weight_oz REAL NOT NULL DEFAULT 5,
      saved_date TEXT NOT NULL,
      storage_tip TEXT,
      image_url TEXT,
      eatery_name TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS weight_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      weight_kg REAL NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, date),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS eateries (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      neighborhood TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      awai_perk TEXT NOT NULL DEFAULT '',
      prep_note TEXT NOT NULL DEFAULT 'Kitchen plates 2/3 & boxes 1/3 with vented lid',
      eco_box_fee REAL NOT NULL DEFAULT 0,
      is_verified INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      eatery_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Entrée',
      price REAL NOT NULL,
      calories INTEGER NOT NULL,
      protein REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      sat_fat REAL NOT NULL DEFAULT 0,
      fiber REAL NOT NULL DEFAULT 0,
      sodium REAL NOT NULL DEFAULT 0,
      weight_oz REAL NOT NULL DEFAULT 14,
      awai_enabled INTEGER NOT NULL DEFAULT 1,
      default_split TEXT NOT NULL DEFAULT 'third',
      reheat_tip TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (eatery_id) REFERENCES eateries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS eatery_orders (
      id TEXT PRIMARY KEY,
      eatery_id TEXT NOT NULL,
      menu_item_id TEXT NOT NULL,
      user_id TEXT,
      diner_name TEXT NOT NULL,
      diner_phone TEXT NOT NULL DEFAULT '',
      split TEXT NOT NULL DEFAULT 'third',
      dining_mode TEXT NOT NULL DEFAULT 'dine_in',
      notes TEXT NOT NULL DEFAULT '',
      kitchen_instruction TEXT NOT NULL,
      price_total REAL NOT NULL,
      saved_value REAL NOT NULL,
      eat_calories INTEGER NOT NULL,
      box_calories INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      logged_to_diner INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (eatery_id) REFERENCES eateries(id) ON DELETE CASCADE,
      FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_stats (
      user_id TEXT PRIMARY KEY,
      meals_rescued INTEGER NOT NULL DEFAULT 0,
      money_saved REAL NOT NULL DEFAULT 0,
      food_waste_oz REAL NOT NULL DEFAULT 0,
      calories_balanced INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
}

function seedIfEmpty() {
  const existingUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (existingUsers > 0) return;

  const now = new Date().toISOString();
  const t0 = dateKey(0);
  const t1 = dateKey(-1);
  const t2 = dateKey(-2);
  const t3 = dateKey(-3);
  const t4 = dateKey(-4);
  const t5 = dateKey(-5);
  const t6 = dateKey(-6);

  // Demo diner: alex@thirdawai.com / thirdawai123
  const alexId = 'usr_demo_alex';
  db.prepare('INSERT INTO users (id, email, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(alexId, 'alex@thirdawai.com', hashPassword('thirdawai123'), 'diner', 'Alex', now);

  db.prepare(`INSERT INTO profiles (user_id, age, sex, height_cm, weight_kg, goal_weight_kg, activity, goal_pace, unit_system, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(alexId, 38, 'female', 170.2, 78.0, 71.7, 'light', 'gentle', 'imperial', now);

  db.prepare('INSERT INTO user_stats (user_id, meals_rescued, money_saved, food_waste_oz, calories_balanced) VALUES (?, ?, ?, ?, ?)')
    .run(alexId, 9, 68.5, 51.4, 3140);

  const seedQnA = [
    ['primary_goal', 'Gentle sustainable weight loss (anti-yo-yo)'],
    ['glp1_history', 'Tired of GLP-1 yo-yo / tapering off'],
    ['dining_frequency', '3–4 times/week'],
    ['dietary_prefs', 'Mediterranean-leaning'],
    ['health_focus', 'Sodium / blood pressure (<2,300 mg/day)'],
    ['portion_challenge', 'Awkward asking for a box mid-meal'],
    ['allergies', 'None'],
    ['favorite_cuisines', 'Italian pasta, grilled salmon, burgers'],
    ['conditions_notes', 'Want realistic habits that stick while still enjoying dinners out with friends.']
  ];
  const insertQ = db.prepare('INSERT INTO health_qna (id, user_id, question_key, answer, updated_at) VALUES (?, ?, ?, ?, ?)');
  for (const [k, a] of seedQnA) insertQ.run(uid('qa'), alexId, k, a, now);

  db.prepare('INSERT INTO health_qna_messages (id, user_id, role, content, source_mode, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(
      uid('msg'), alexId, 'assistant',
      "Welcome back, Alex! Based on your profile (**1,700 kcal/day**, sodium focus) and **940 kcal** logged earlier today, you have **760 kcal** left. Try ordering an **awai 1/3 boxed** entrée from Osteria Verde or snapping a photo of your plate!",
      'demo', now
    );

  const insertMeal = db.prepare(`
    INSERT INTO meals (id, user_id, date, type, name, calories, protein, carbs, fat, sat_fat, fiber, sodium, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const seedMeals = [
    [t0, 'Breakfast', 'Greek Yogurt Parfait, Berries & Granola', 360, 22, 46, 10, 3, 6, 135, 'logged'],
    [t0, 'Lunch', 'Turkey Avocado Wrap & Side Salad', 580, 34, 48, 26, 6, 8, 820, 'logged'],
    [t1, 'Breakfast', 'Avocado Toast & Eggs', 420, 18, 36, 22, 5, 7, 490, 'logged'],
    [t1, 'Lunch', 'Leftover Thai Curry (thirdawai)', 380, 19, 44, 14, 5, 4, 540, 'lunchbox'],
    [t1, 'Dinner', 'Grilled Chicken Fajitas (2/3 portion)', 690, 46, 64, 26, 7, 9, 880, 'thirdawai'],
    [t2, 'Breakfast', 'Oatmeal & Berries', 360, 12, 58, 9, 1.5, 8, 110, 'logged'],
    [t2, 'Lunch', 'Mediterranean Quinoa Bowl', 560, 22, 62, 24, 4, 10, 610, 'logged'],
    [t2, 'Dinner', 'Margherita Pizza (2/3 via awai)', 740, 28, 86, 30, 11, 5, 1120, 'thirdawai'],
    [t3, 'Breakfast', 'Berry Smoothie Bowl', 390, 20, 52, 11, 2, 8, 150, 'logged'],
    [t3, 'Lunch', 'Roast Beef Sandwich & Apple', 590, 32, 62, 21, 6, 6, 890, 'logged'],
    [t3, 'Dinner', 'Herb Baked Cod & Sweet Potato', 640, 42, 58, 22, 4, 9, 520, 'logged'],
    [t4, 'Breakfast', 'Veggie Scramble & Wheat Toast', 410, 24, 32, 20, 5, 6, 470, 'logged'],
    [t4, 'Lunch', 'Leftover Pizza Slice & Salad (thirdawai)', 450, 18, 46, 20, 7, 5, 610, 'lunchbox'],
    [t4, 'Dinner', 'Steak Stir-Fry w/ Broccoli', 780, 48, 72, 28, 8, 8, 960, 'logged'],
    [t5, 'Breakfast', 'Protein Pancakes & Fruit', 440, 26, 56, 12, 3, 6, 390, 'logged'],
    [t5, 'Lunch', 'Lentil Soup & Sourdough', 520, 22, 78, 12, 2, 14, 790, 'logged'],
    [t5, 'Dinner', 'Pad Thai Shrimp (2/3 portion)', 710, 30, 94, 22, 4, 5, 1090, 'thirdawai'],
    [t6, 'Breakfast', 'Yogurt & Almonds', 330, 20, 26, 15, 3, 4, 110, 'logged'],
    [t6, 'Lunch', 'Chicken Burrito Bowl', 670, 44, 70, 22, 6, 12, 980, 'logged'],
    [t6, 'Dinner', 'Pasta Marinara & Meatballs (whole)', 920, 38, 102, 38, 12, 7, 1340, 'logged']
  ];
  for (const m of seedMeals) insertMeal.run(uid('m'), alexId, ...m, now);

  db.prepare(`
    INSERT INTO lunchbox (id, user_id, name, fraction_label, calories, protein, carbs, fat, sat_fat, fiber, sodium, money_saved, weight_oz, saved_date, storage_tip, image_url, eatery_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('lb_demo_1', alexId, 'Thai Green Curry & Jasmine Rice', '1/3 boxed', 320, 16, 38, 12, 4.5, 3, 480, 7.5, 5.8, t1, 'Reheat gently with 1 tbsp water and fresh lime.', '', 'Siam Garden', now);

  const insertWeight = db.prepare('INSERT INTO weight_history (id, user_id, date, weight_kg, created_at) VALUES (?, ?, ?, ?, ?)');
  const weights = [[-49, 81.2], [-42, 80.7], [-35, 80.3], [-28, 79.8], [-21, 79.4], [-14, 78.9], [-7, 78.4], [0, 78.0]];
  for (const [offset, kg] of weights) insertWeight.run(uid('w'), alexId, dateKey(offset), kg, now);

  // Demo eatery partner account: chef@osteriaverde.com / kitchen123
  const chefId = 'usr_demo_chef';
  db.prepare('INSERT INTO users (id, email, password_hash, role, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(chefId, 'chef@osteriaverde.com', hashPassword('kitchen123'), 'eatery', 'Chef Marco', now);
  db.prepare(`INSERT INTO profiles (user_id, age, sex, height_cm, weight_kg, goal_weight_kg, activity, goal_pace, unit_system, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(chefId, 44, 'male', 178, 82, 78, 'moderate', 'maintain', 'imperial', now);
  db.prepare('INSERT INTO user_stats (user_id) VALUES (?)').run(chefId);

  // Partner eateries
  const insertEatery = db.prepare(`
    INSERT INTO eateries (id, owner_user_id, slug, name, cuisine, neighborhood, address, phone, description, awai_perk, prep_note, eco_box_fee, is_verified, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertEatery.run(
    'eat_osteria', chefId, 'osteria-verde', 'Osteria Verde', 'Italian', 'Midtown',
    '412 Elm St, Suite B', '(555) 204-8812',
    'Handmade pasta, wood-fired sauces, and crisp garlic bread — plated generously with effortless kitchen-boxed awai portions.',
    'Free compostable lunch box + $1 off every thirdawai pre-order',
    'Plate 2/3 (or 1/2) hot for table; seal remaining portion in vented eco-box with parmesan packet',
    0, 1, now
  );
  insertEatery.run(
    'eat_harbor', chefId, 'harbor-and-grain', 'Harbor & Grain', 'Salmon / Coastal', 'Waterfront',
    '88 Pier Ave', '(555) 391-4420',
    'Sustainable wild & Atlantic seafood bowls built over warm whole grains, avocado, and bright sesame-ginger dressings.',
    'Complimentary sauce-on-the-side cup so boxed portions stay crisp tomorrow',
    'Pack sauce & cold avocado separately when boxing 1/3 for tomorrow',
    0, 1, now
  );
  insertEatery.run(
    'eat_bramble', chefId, 'bramble-and-bun', 'Bramble & Bun', 'Burger', 'Westside',
    '1209 Market Blvd', '(555) 618-2390',
    'Neighborhood diner serving juicy brioche burgers and crispy rosemary fries — built for sharing or saving half for tomorrow.',
    'Vented parchment fry sleeve + zero-fee split boxing straight from the pass',
    'Wrap burger wedge separately from lettuce/tomato; box fries in vented kraft carton',
    0, 1, now
  );

  const insertItem = db.prepare(`
    INSERT INTO menu_items (id, eatery_id, name, description, category, price, calories, protein, carbs, fat, sat_fat, fiber, sodium, weight_oz, awai_enabled, default_split, reheat_tip, image_url, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertItem.run('mi_pasta', 'eat_osteria', 'Fettuccine Bolognese & Garlic Bread', 'Slow-simmered beef-tomato ragù over egg fettuccine with aged parmesan and toasted garlic bread.', 'Pasta', 22.5, 1080, 42, 112, 48, 18, 7, 1480, 17.5, 1, 'third', 'Add 1 tbsp water before reheating tomorrow so the ragù stays silky.', '/assets/pasta.jpg', now);
  insertItem.run('mi_chkparm', 'eat_osteria', 'Chicken Parmesan & Side Spaghetti', 'Crisp herb-breaded chicken breast, marinara, fresh mozzarella, and spaghetti.', 'Entrée', 24.0, 1190, 58, 96, 56, 19, 6, 1690, 18.0, 1, 'half', 'Reheat chicken in a toaster oven or air fryer for 5 min to keep the crust crisp.', '/assets/pasta.jpg', now);
  insertItem.run('mi_branzino', 'eat_osteria', 'Lemon Herb Grilled Branzino', 'Whole fillet with roasted broccolini and lemon caper olive oil.', 'Seafood', 26.0, 560, 44, 18, 32, 6, 5, 620, 12.0, 0, 'third', 'Best enjoyed fresh at the table.', '', now);

  insertItem.run('mi_salmon', 'eat_harbor', 'Grilled Salmon Grain Bowl', 'Grilled salmon fillet, brown rice, avocado, edamame, cucumber ribbons, pickled ginger, and sesame vinaigrette.', 'Bowl', 19.0, 590, 36, 48, 27, 4.5, 9, 680, 14.0, 1, 'third', 'Enjoy chilled or gently warmed; add dressing right before eating tomorrow.', '/assets/salmon.jpg', now);
  insertItem.run('mi_tofu', 'eat_harbor', 'Crispy Sesame Tofu Bowl', 'Baked sesame tofu, quinoa-brown rice blend, pickled carrots, and peanut-lime drizzle.', 'Bowl', 16.5, 640, 26, 68, 28, 4, 11, 790, 13.5, 1, 'third', 'Store peanut-lime cup separately until lunch tomorrow.', '/assets/salmon.jpg', now);
  insertItem.run('mi_poke', 'eat_harbor', 'Seared Ahi Poke Crunch', 'Large shareable poke bowl with sushi rice, wakame, avocado, crispy shallots, and soy-yuzu sauce.', 'Bowl', 21.0, 860, 42, 82, 34, 5, 7, 1320, 16.0, 1, 'third', 'Keep crispy shallots dry and top just before eating tomorrow.', '/assets/salmon.jpg', now);

  insertItem.run('mi_burger', 'eat_bramble', 'Brioche Cheeseburger & Seasoned Fries', 'Half-pound cheddar burger on buttered brioche with lettuce, tomato, house sauce, and crispy seasoned fries.', 'Burger', 18.5, 1240, 46, 98, 72, 24, 6, 1720, 16.0, 1, 'half', 'Re-crisp fries in an air fryer or skillet for 4 minutes tomorrow.', '/assets/burger.jpg', now);
  insertItem.run('mi_nash', 'eat_bramble', 'Nashville Hot Chicken Sandwich & Slaw', 'Crispy spicy thigh, house pickles, cooling cabbage slaw, and side of fries.', 'Sandwich', 17.5, 1090, 44, 86, 62, 14, 5, 1640, 15.0, 1, 'third', 'Keep pickles & slaw separate for crunchiest lunch tomorrow.', '/assets/burger.jpg', now);
  insertItem.run('mi_club', 'eat_bramble', 'Garden Harvest Turkey Club', 'Herb turkey, avocado, crisp bacon, tomato, and sprouts on toasted multigrain.', 'Sandwich', 15.5, 680, 38, 52, 34, 7, 8, 980, 12.5, 1, 'third', 'Wrap tightly in parchment and enjoy cold tomorrow.', '/assets/burger.jpg', now);

  // Sample incoming kitchen orders for Chef Marco's Osteria Verde dashboard
  const insertOrder = db.prepare(`
    INSERT INTO eatery_orders (id, eatery_id, menu_item_id, user_id, diner_name, diner_phone, split, dining_mode, notes, kitchen_instruction, price_total, saved_value, eat_calories, box_calories, status, logged_to_diner, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertOrder.run(
    'ord_demo_1', 'eat_osteria', 'mi_pasta', alexId, 'Jordan M.', '(555) 890-1122',
    'third', 'dine_in', 'Extra basil please, light parmesan on the boxed portion.',
    'THIRD-AWAI 1/3 BOX: Plate 2/3 hot for dining room, box 1/3 with vented lid for tomorrow’s lunch.',
    21.5, 7.5, 720, 360, 'new', 0, now, now
  );
  insertOrder.run(
    'ord_demo_2', 'eat_osteria', 'mi_chkparm', null, 'Priya S.', '(555) 443-9081',
    'half', 'pickup', 'Sauce on the side for boxed half.',
    'AWAI 1/2 BOX: Split chicken & spaghetti evenly into two containers (eat now + tomorrow).',
    23.0, 12.0, 595, 595, 'prepping', 0, now, now
  );
}

initSchema();
seedIfEmpty();

module.exports = {
  db,
  uid,
  hashPassword,
  verifyPassword,
  hashToken,
  dateKey,
  slugify
};
