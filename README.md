# thirdawai.com

**Take a third away when eating out. Save tomorrow's lunch — don't throw it away.**

`thirdawai.com` is an AI-assisted meal planning and restaurant portion-guidance web app built to support sustainable, realistic eating habits without rigid food bans or GLP-1 yo-yo dieting.

## Key Features

- **Profile & Health Chart**: Age, height, approximate weight, goal weight, activity level, and pace (`Gentle loss`, `Steady loss`, `Maintain`), with automatic Mifflin-St Jeor + **USDA 2020–2025 Dietary Guidelines** targets (calories, protein, carbs, fat, fiber, sodium, saturated fat). Includes interactive **Weight Trend** and **7-Day Calorie Balance** charts.
- **Snap & Ask Gemini**: Upload a photo of any restaurant meal (or test the 3 included sample dishes) and ask whether to enjoy the whole plate or take a third/half away. Compares the meal against what you've already logged today and USDA limits, visualizes the split on an interactive plate diagram, and logs both today's eaten portion and tomorrow's lunchbox item in one click.
- **Live Gemini AI + Instant Demo Mode**: Works immediately out of the box with a smart local USDA engine, or plug in a Gemini API key in **Settings** to call `gemini-2.5-flash` vision directly on your own photos.
- **Meals & Tomorrow's Lunchbox**: Daily food log with quick-add presets plus cumulative impact counters for **money saved**, **lunches rescued**, **food waste avoided (lbs)**, and **calories paced**.
- **AI Meal Plan**: Automatically slots your saved leftovers into tomorrow's lunch and balances breakfast, snack, and dinner around dining out.

## Deploying to thirdawai.com

This is a zero-build static web app. Deploy the contents of this directory (`index.html` and `assets/`) directly to any static host:

- **Cloudflare Pages** / **Netlify** / **Vercel**: drag & drop this folder or connect a Git repo and point custom domain `thirdawai.com`.
- **Local preview**:

```bash
python3 -m http.server 8080
```

> **Security note for production**: Before opening `thirdawai.com` to public users without bring-your-own API keys, move the `gemini-2.5-flash` API call behind a lightweight server endpoint (e.g., Cloudflare Worker or Next.js API route) so your Gemini API key stays server-side.

## Disclaimer

thirdawai provides educational nutrition and portion-pacing guidance informed by the USDA 2020–2025 Dietary Guidelines. It is not medical advice.
