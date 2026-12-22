import assert from "node:assert/strict";
import { cleanMessages, modelFor, fallbacksFor, foodInstructions } from "../api/coach.js";
import { fitDimensions, DEFAULT_MAX_EDGE } from "../src/lib/image.js";

const test = (name, fn) => { fn(); console.log("ok  ", name); };

const TINY_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("fitDimensions keeps small photos intact and scales large ones proportionally", () => {
  assert.deepEqual(fitDimensions(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitDimensions(4032, 3024), { width: DEFAULT_MAX_EDGE, height: 1176 });
  assert.deepEqual(fitDimensions(3024, 4032), { width: 1176, height: DEFAULT_MAX_EDGE });
});

test("cleanMessages converts valid meal photos into AI SDK multimodal parts (max 2)", () => {
  const { messages, hasImages } = cleanMessages([
    { role: "user", content: "Double chicken, light oil", images: [TINY_JPEG, TINY_PNG, TINY_JPEG] },
  ], { food: true });

  assert.equal(hasImages, true);
  assert.equal(messages.length, 1);
  assert.ok(Array.isArray(messages[0].content));
  assert.equal(messages[0].content.length, 3); // 1 text + 2 images max
  assert.deepEqual(messages[0].content[0], { type: "text", text: "Double chicken, light oil" });
  assert.equal(messages[0].content[1].type, "image");
  assert.equal(messages[0].content[1].mediaType, "image/jpeg");
  assert.equal(messages[0].content[2].mediaType, "image/png");
});

test("cleanMessages supplies default prompt text when photo has no caption", () => {
  const { messages, hasImages } = cleanMessages([
    { role: "user", content: "", images: [TINY_JPEG] },
  ], { food: true });

  assert.equal(hasImages, true);
  assert.equal(messages[0].content[0].text, "Log the meal shown in this photo.");
});

test("cleanMessages rejects remote http URLs and non-food image attachments", () => {
  const ssrf = cleanMessages([
    { role: "user", content: "lunch", images: ["https://evil.example/meal.jpg", "data:image/svg+xml;base64,PHN2Zz4="] },
  ], { food: true });
  assert.equal(ssrf.hasImages, false);
  assert.equal(ssrf.messages[0].content, "lunch");

  const nonFood = cleanMessages([
    { role: "user", content: "check my squat", images: [TINY_JPEG] },
  ], { food: false });
  assert.equal(nonFood.hasImages, false);
  assert.equal(nonFood.messages[0].content, "check my squat");
});

test("cleanMessages preserves photo on the original turn during follow-up corrections", () => {
  const { messages, hasImages } = cleanMessages([
    { role: "user", content: "Lunch plate", images: [TINY_JPEG] },
    { role: "assistant", content: "Logged Chicken Rice Bowl." },
    { role: "user", content: "Make it 8 oz chicken" },
  ], { food: true });

  assert.equal(hasImages, true);
  assert.ok(Array.isArray(messages[0].content));
  assert.equal(messages[2].content, "Make it 8 oz chicken");
});

test("photo routing never falls back to Flash-Lite and honors PHOTO_MODEL override", () => {
  const prev = process.env.PHOTO_MODEL;
  try {
    delete process.env.PHOTO_MODEL;
    const m = modelFor("food", { hasImages: true });
    assert.equal(m, "openai/gpt-5.2");
    const fb = fallbacksFor(m, { hasImages: true });
    assert.ok(!fb.some((x) => x.includes("flash-lite")), `unexpected flash-lite in ${fb}`);
    assert.ok(fb.includes("google/gemini-2.5-pro"));

    process.env.PHOTO_MODEL = "anthropic/claude-sonnet-5.5";
    assert.equal(modelFor("food", { hasImages: true }), "anthropic/claude-sonnet-5.5");
    assert.equal(modelFor("food", { hasImages: false }), "openai/gpt-5.2");
  } finally {
    if (prev === undefined) delete process.env.PHOTO_MODEL;
    else process.env.PHOTO_MODEL = prev;
  }
});

test("foodInstructions includes photo label & visual scale guidance when hasImages is true", () => {
  const textPrompt = foodInstructions("", "tank", { hasImages: false });
  const photoPrompt = foodInstructions("", "tank", { hasImages: true });
  assert.ok(!textPrompt.includes("Nutrition Facts label in the photo"));
  assert.ok(photoPrompt.includes("Nutrition Facts label in the photo"));
  assert.ok(photoPrompt.includes("look_up_food"));
});

console.log("\nfood photo: all checks passed");
