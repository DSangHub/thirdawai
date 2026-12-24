// USDA 2020–2025 Dietary Guidelines & nutrition calculations

const HEALTH_QNA_SCHEMA = [
  {
    key: 'primary_goal',
    label: 'Primary health goal',
    type: 'select',
    options: [
      'Gentle sustainable weight loss (anti-yo-yo)',
      'Maintain weight & build better habits',
      'Lower sodium & support heart health',
      'Steady daily energy & blood sugar balance',
      'Save money & cut restaurant food waste'
    ]
  },
  {
    key: 'glp1_history',
    label: 'Experience with GLP-1s or strict diets',
    type: 'select',
    options: [
      'Tired of GLP-1 yo-yo / tapering off',
      'Considering alternatives before GLP-1',
      'Tried strict diets that were hard to maintain',
      'Never used GLP-1 — just want smaller portions'
    ]
  },
  {
    key: 'dining_frequency',
    label: 'How often do you eat out or order takeout?',
    type: 'select',
    options: ['1–2 times/week', '3–4 times/week', '5–7 times/week', 'More than once a day']
  },
  {
    key: 'dietary_prefs',
    label: 'Dietary preference',
    type: 'select',
    options: [
      'Omnivore (no restrictions)',
      'Mediterranean-leaning',
      'Pescatarian',
      'Vegetarian',
      'Plant-forward / Vegan',
      'Lower-carb',
      'Gluten-free'
    ]
  },
  {
    key: 'health_focus',
    label: 'Key nutrition watch-out',
    type: 'select',
    options: [
      'Overall balanced calories',
      'Sodium / blood pressure (<2,300 mg/day)',
      'Added sugars / blood sugar',
      'Cholesterol / saturated fat (<10% kcal)',
      'Higher protein & fiber for fullness'
    ]
  },
  {
    key: 'portion_challenge',
    label: 'Biggest eating-out challenge',
    type: 'select',
    options: [
      'Oversized restaurant plates',
      'Finishing the whole plate out of habit',
      'Awkward asking for a box mid-meal',
      'Throwing leftovers away later',
      'Social dining / dessert temptation'
    ]
  },
  {
    key: 'allergies',
    label: 'Allergies or foods to avoid',
    type: 'text',
    placeholder: 'e.g., peanuts, shellfish, dairy (or None)'
  },
  {
    key: 'favorite_cuisines',
    label: 'Favorite foods you never want to give up',
    type: 'text',
    placeholder: 'e.g., Italian pasta, burgers, Thai curry, sushi'
  },
  {
    key: 'conditions_notes',
    label: 'Optional health context for AI Q&A',
    type: 'textarea',
    placeholder: 'e.g., borderline high blood pressure, busy work lunches, prefer high-protein breakfasts (not medical advice)'
  }
];

const SAMPLE_MEAL_ESTIMATES = [
  {
    id: 'pasta',
    title: 'Fettuccine Bolognese & Garlic Bread',
    calories: 1080, protein: 42, carbs: 112, fat: 48, satFat: 18, fiber: 7, sodium: 1480, weightOz: 17.5, price: 22.5,
    summary: 'Generous restaurant serving of egg fettuccine in rich beef-tomato ragù, parmesan, and two slices of toasted garlic bread.',
    storageTip: 'Ask for the to-go box when the plate arrives and lift one-third into it before your first bite. Reheat tomorrow with 1 tbsp water and a light cover.',
    usdaNotes: [
      'The full plate supplies 64% of the 2,300 mg USDA daily sodium limit in one sitting.',
      'Refined pasta plus buttered garlic bread push saturated fat above half a typical day’s 10% cap.',
      'Taking a third away saves ~360 kcal and turns tonight’s entrée into tomorrow’s ready-made lunch.'
    ]
  },
  {
    id: 'salmon',
    title: 'Grilled Salmon Grain Bowl',
    calories: 590, protein: 36, carbs: 48, fat: 27, satFat: 4.5, fiber: 9, sodium: 680, weightOz: 14.0, price: 19.0,
    summary: 'Balanced bowl of grilled salmon over brown rice with sliced avocado, edamame, cucumber ribbons, pickled ginger, and sesame vinaigrette.',
    storageTip: 'Keep the vinaigrette on the side if boxing a third so the cucumber and avocado stay crisp for tomorrow.',
    usdaNotes: [
      'Strong alignment with USDA Dietary Guidelines: whole grains, seafood omega-3s, and 9 g fiber.',
      'Saturated fat is just 4.5 g and sodium stays modest at 680 mg (~30% of the daily limit).',
      'Great candidate to eat whole when you have room in your daily budget.'
    ]
  },
  {
    id: 'burger',
    title: 'Brioche Cheeseburger & Seasoned Fries',
    calories: 1240, protein: 46, carbs: 98, fat: 72, satFat: 24, fiber: 6, sodium: 1720, weightOz: 16.0, price: 18.5,
    summary: 'Half-pound cheddar cheeseburger on a buttered brioche bun with house sauce alongside crispy seasoned fries.',
    storageTip: 'Box half the fries and a slice of the burger right away. Re-crisp fries in an air fryer or skillet for 4 minutes tomorrow.',
    usdaNotes: [
      'The whole plate alone hits ~75% of the USDA 2,300 mg daily sodium limit and exceeds most saturated-fat caps.',
      'Saving a third to half satisfies the craving right now without triggering an evening calorie spike.',
      'Pair tomorrow’s boxed portion with a crisp side salad or sliced apple for extra fiber.'
    ]
  }
];

function computeTargets(profile = {}) {
  const w = Number(profile.weight_kg ?? profile.weightKg) || 75;
  const h = Number(profile.height_cm ?? profile.heightCm) || 170;
  const age = Number(profile.age) || 35;
  const sex = profile.sex || 'female';
  const activity = profile.activity || 'light';
  const goalPace = profile.goal_pace ?? profile.goalPace ?? 'gentle';

  const sexOffset = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  const bmr = 10 * w + 6.25 * h - 5 * age + sexOffset;
  const mult = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725 }[activity] || 1.375;
  const tdee = bmr * mult;
  const deficit = { gentle: 350, steady: 500, maintain: 0 }[goalPace] ?? 350;
  const minFloor = sex === 'male' ? 1500 : 1200;
  const calories = Math.round(Math.max(minFloor, tdee - deficit) / 10) * 10;

  const protein = Math.round((calories * 0.22) / 4);
  const carbs = Math.round((calories * 0.50) / 4);
  const fat = Math.round((calories * 0.28) / 9);
  const satFat = Math.round((calories * 0.10) / 9);
  const fiber = Math.round((calories / 1000) * 14);
  const sodium = 2300;
  const addedSugar = Math.round((calories * 0.10) / 4);

  const hm = h / 100;
  const bmi = w / (hm * hm);
  let bmiLabel = 'Healthy range';
  if (bmi < 18.5) bmiLabel = 'Below typical range';
  else if (bmi >= 25 && bmi < 30) bmiLabel = 'Above typical range';
  else if (bmi >= 30) bmiLabel = 'Elevated range';

  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    calories,
    protein,
    carbs,
    fat,
    satFat,
    fiber,
    sodium,
    addedSugar,
    bmi: +bmi.toFixed(1),
    bmiLabel
  };
}

function summarizeDayTotals(meals = []) {
  return meals.reduce((acc, m) => {
    acc.calories += Number(m.calories) || 0;
    acc.protein += Number(m.protein) || 0;
    acc.carbs += Number(m.carbs) || 0;
    acc.fat += Number(m.fat) || 0;
    acc.satFat += Number(m.sat_fat ?? m.satFat) || 0;
    acc.fiber += Number(m.fiber) || 0;
    acc.sodium += Number(m.sodium) || 0;
    return acc;
  }, { calories: 0, protein: 0, carbs: 0, fat: 0, satFat: 0, fiber: 0, sodium: 0 });
}

function decidePortion(mealEst, consumedToday, targets, qnaMap = {}, price = null) {
  const remaining = targets.calories - consumedToday.calories;
  const wholeAfter = consumedToday.calories + mealEst.calories;
  const sodiumAfter = consumedToday.sodium + (mealEst.sodium || 0);
  const satAfter = consumedToday.satFat + (mealEst.satFat || 0);

  const sodiumSensitive = String(qnaMap.health_focus || '').toLowerCase().includes('sodium');
  const satSensitive = String(qnaMap.health_focus || '').toLowerCase().includes('cholesterol');
  const sodiumLimit = sodiumSensitive ? 2000 : targets.sodium;
  const satLimit = satSensitive ? Math.max(12, targets.satFat - 3) : targets.satFat;

  let recommended = 'whole';
  let headline = 'Enjoy the whole meal';
  let rationale = '';

  if (wholeAfter > targets.calories + 320 || sodiumAfter > sodiumLimit + 500 || (mealEst.calories >= 1150 && remaining < mealEst.calories - 120)) {
    recommended = 'half';
    headline = 'Take half away';
    rationale = `Eating the whole dish (~${mealEst.calories} kcal) puts today at ${wholeAfter.toLocaleString()} kcal—${Math.max(0, wholeAfter - targets.calories)} kcal over your ${targets.calories.toLocaleString()} kcal USDA-guided target—and pushes sodium to ${sodiumAfter.toLocaleString()} mg. Enjoy half now and box the other half for tomorrow's lunch!`;
  } else if (wholeAfter > targets.calories + 60 || (mealEst.calories >= 820 && remaining < mealEst.calories) || satAfter > satLimit + 5 || (sodiumSensitive && sodiumAfter > sodiumLimit)) {
    recommended = 'third';
    headline = 'Take a third away';
    rationale = `You've had ${consumedToday.calories.toLocaleString()} kcal so far today, leaving ${Math.max(0, remaining).toLocaleString()} kcal. Boxing one-third right away brings this meal to ~${Math.round(mealEst.calories * 2 / 3)} kcal—keeping your ${sodiumSensitive ? 'sodium-conscious ' : ''}daily target on track while saving tomorrow's lunch.`;
  } else {
    recommended = 'whole';
    headline = 'Enjoy the whole meal';
    rationale = `With ${consumedToday.calories.toLocaleString()} kcal logged earlier today, this balanced ~${mealEst.calories} kcal meal fits comfortably inside your ${targets.calories.toLocaleString()} kcal target (${Math.max(0, targets.calories - wholeAfter)} kcal still to spare). Enjoy every bite guilt-free!`;
  }

  return {
    ...mealEst,
    price: Number(price) || mealEst.price || 18,
    recommended,
    headline,
    rationale,
    sourceMode: 'demo'
  };
}

function buildLocalMealPlan({ targets, lunchboxItems = [], diningOut = 'Italian', partnerItems = [], qnaMap = {} }) {
  const firstLunch = lunchboxItems[0];
  const diningMatch = partnerItems.find(item =>
    item.awai_enabled && item.eatery_cuisine?.toLowerCase().includes(diningOut.toLowerCase().split(' ')[0])
  );

  const fallbackDinners = {
    Italian: { name: 'Fettuccine Bolognese (2/3 portion + side salad)', eatery: 'Osteria Verde', calories: 720, protein: 28, carbs: 74, fat: 32, satFat: 12, fiber: 6, sodium: 980, tip: 'Use the partner awai option when ordering so 1/3 is boxed at the kitchen.' },
    Burger: { name: 'Cheeseburger & Fries (1/2 awai split)', eatery: 'Bramble & Bun', calories: 620, protein: 23, carbs: 49, fat: 36, satFat: 12, fiber: 3, sodium: 860, tip: 'Fries travel best when packed separately in vented parchment.' },
    Salmon: { name: 'Grilled Salmon Grain Bowl (whole bowl)', eatery: 'Harbor & Grain', calories: 590, protein: 36, carbs: 48, fat: 27, satFat: 4.5, fiber: 9, sodium: 680, tip: 'Balanced enough under USDA guidelines to enjoy the entire bowl.' },
    Mexican: { name: 'Chicken Fajita Plate (2/3 portion, extra salsa)', eatery: 'Local Grill', calories: 640, protein: 42, carbs: 56, fat: 24, satFat: 6, fiber: 10, sodium: 890, tip: 'Save one-third of the rice, beans, and chicken for tomorrow’s quick bowl.' }
  };

  let dinner = fallbackDinners[diningOut] || fallbackDinners.Italian;
  if (diningMatch) {
    const splitFrac = diningMatch.default_split === 'half' ? 0.5 : 2 / 3;
    const eatPct = diningMatch.default_split === 'half' ? '1/2' : '2/3';
    const boxPct = diningMatch.default_split === 'half' ? '1/2' : '1/3';
    dinner = {
      name: `${diningMatch.name} (${eatPct} via ${diningMatch.eatery_name})`,
      eatery: diningMatch.eatery_name,
      calories: Math.round(diningMatch.calories * splitFrac),
      protein: Math.round(diningMatch.protein * splitFrac),
      carbs: Math.round(diningMatch.carbs * splitFrac),
      fat: Math.round(diningMatch.fat * splitFrac),
      satFat: +(diningMatch.sat_fat * splitFrac).toFixed(1),
      fiber: +(diningMatch.fiber * splitFrac).toFixed(1),
      sodium: Math.round(diningMatch.sodium * splitFrac),
      tip: `Partner awai-ready item! Order with "${boxPct} boxed at the kitchen" so you skip awkward mid-meal boxing.`,
      partnerItemId: diningMatch.id,
      eateryId: diningMatch.eatery_id
    };
  }

  const lunch = firstLunch ? {
    type: 'Lunch (Rescued)',
    name: `${firstLunch.name} (${firstLunch.fraction_label || 'saved leftover'})`,
    calories: firstLunch.calories,
    protein: firstLunch.protein || 16,
    carbs: firstLunch.carbs || 38,
    fat: firstLunch.fat || 12,
    fiber: firstLunch.fiber || 4,
    sodium: firstLunch.sodium || 480,
    satFat: firstLunch.sat_fat || 4,
    tip: firstLunch.storage_tip || 'Ready in your fridge — $0 spent on lunch tomorrow!',
    isRescued: true
  } : {
    type: 'Lunch',
    name: String(qnaMap.dietary_prefs || '').includes('Vegetarian')
      ? 'Mediterranean Chickpea & Feta Grain Wrap'
      : 'Grilled Chicken & Chickpea Mediterranean Wrap',
    calories: 470,
    protein: 32,
    carbs: 48,
    fat: 16,
    fiber: 9,
    sodium: 610,
    satFat: 3.5,
    tip: 'High fiber and lean protein keeps afternoon energy steady before dinner out.'
  };

  const rem = Math.max(400, targets.calories - dinner.calories - lunch.calories);
  const bfastCal = Math.round((rem * 0.65) / 10) * 10;
  const snackCal = Math.max(120, rem - bfastCal);

  return {
    sourceMode: 'demo',
    target: targets.calories,
    diningOut,
    meals: [
      {
        type: 'Breakfast',
        name: bfastCal >= 380 ? 'Two-Egg Veggie Scramble, Whole Wheat Toast & Berries' : 'Greek Yogurt, Blueberries & Chia Seeds',
        calories: bfastCal,
        protein: bfastCal >= 380 ? 24 : 20,
        carbs: bfastCal >= 380 ? 34 : 26,
        fat: bfastCal >= 380 ? 15 : 8,
        fiber: 6,
        sodium: 270,
        satFat: 3.5,
        tip: 'Starting with protein + fiber steadies appetite so dinner out feels relaxed.'
      },
      lunch,
      {
        type: 'Afternoon Snack',
        name: snackCal >= 210 ? 'Crisp Apple & 1 tbsp Almond Butter' : 'Handful of Almonds & Baby Carrots',
        calories: snackCal,
        protein: 6,
        carbs: snackCal >= 210 ? 24 : 12,
        fat: 10,
        fiber: 4,
        sodium: 70,
        satFat: 1.5,
        tip: 'Prevents arriving at the restaurant overly hungry.'
      },
      {
        type: `Dinner Out (${diningOut})`,
        ...dinner,
        isDinnerOut: true
      }
    ]
  };
}

function buildLocalHealthQnAReply({ question, profile, targets, consumed, qnaMap, lunchboxCount }) {
  const q = String(question || '').toLowerCase();
  const rem = Math.max(0, targets.calories - consumed.calories);
  const focus = qnaMap.health_focus || 'overall balanced calories';
  const glp = qnaMap.glp1_history || '';
  const dining = qnaMap.dining_frequency || 'a few times a week';

  if (q.includes('glp') || q.includes('ozempic') || q.includes('wegovy') || q.includes('yoyo') || q.includes('yo-yo')) {
    return `You don't need an all-or-nothing rule to break the yo-yo cycle. Based on your profile (${targets.calories.toLocaleString()} kcal/day gentle target), consistently taking **one-third away** from restaurant entrées (${dining}) gently removes ~250–400 kcal per meal while letting you keep enjoying your favorite foods (${qnaMap.favorite_cuisines || 'the dishes you love'}). Pair that with ~${targets.protein}g protein and ~${targets.fiber}g fiber daily for natural fullness. *(Educational guidance only — always discuss prescription medications like GLP-1s with your clinician.)*`;
  }

  if (q.includes('sodium') || q.includes('salt') || q.includes('blood pressure') || q.includes('bp')) {
    return `USDA 2020–2025 Dietary Guidelines recommend keeping sodium under **2,300 mg/day**. You've logged **${consumed.sodium.toLocaleString()} mg** so far today, leaving **${Math.max(0, 2300 - consumed.sodium).toLocaleString()} mg**. Many restaurant entrées pack 1,300–1,750 mg on their own—using the **Order & Awai** option to box 1/3 at the kitchen and asking for sauce/dressing on the side is the easiest way to cut sodium by ~35% without losing flavor.`;
  }

  if (q.includes('tonight') || q.includes('dinner') || q.includes('eat out') || q.includes('order') || q.includes('budget')) {
    return `So far today you've eaten **${consumed.calories.toLocaleString()} kcal**, leaving **${rem.toLocaleString()} kcal** in your ${targets.calories.toLocaleString()} kcal target. If you order a lighter dish (~550–700 kcal like Harbor & Grain's Salmon Bowl), you can enjoy the whole thing. For richer dishes (1,000+ kcal pasta or burgers), select **awai 1/3 or 1/2 boxed** at checkout so you stay right on target *and* stock tomorrow's lunch!`;
  }

  if (q.includes('lunch') || q.includes('leftover') || q.includes('waste') || q.includes('save')) {
    return `You currently have **${lunchboxCount}** saved portion${lunchboxCount === 1 ? '' : 's'} in your lunchbox! Reheating restaurant leftovers with a splash of water (pasta/rice) or 4 minutes in an air fryer/skillet (fries/bread) keeps them delicious—making tomorrow's lunch faster, cheaper, and aligned with your **${focus}** goal.`;
  }

  if (q.includes('protein') || q.includes('fiber') || q.includes('macro')) {
    return `Your USDA-guided daily targets are **${targets.protein}g protein**, **${targets.carbs}g carbs**, **${targets.fat}g fat**, and **${targets.fiber}g fiber** (14g per 1,000 kcal). Right now you're at **${consumed.protein}g protein** and **${consumed.fiber}g fiber**. Adding a side salad, edamame, or beans to your boxed leftover easily boosts fullness without pushing calories over budget.`;
  }

  return `Based on your profile (**${targets.calories.toLocaleString()} kcal/day**, focus: *${focus}*${glp ? `, context: *${glp}*` : ''}), you have **${rem.toLocaleString()} kcal**, **${Math.max(0, targets.sodium - consumed.sodium).toLocaleString()} mg sodium**, and **${Math.max(0, targets.protein - consumed.protein)}g protein** remaining today. Try asking me about **tonight's dinner budget**, **sodium swaps**, **GLP-1 habit alternatives**, or **protein & fiber pacing** — or add \`GEMINI_API_KEY\` on the server for live custom Gemini 2.5 Flash answers!`;
}

module.exports = {
  HEALTH_QNA_SCHEMA,
  SAMPLE_MEAL_ESTIMATES,
  computeTargets,
  summarizeDayTotals,
  decidePortion,
  buildLocalMealPlan,
  buildLocalHealthQnAReply
};
