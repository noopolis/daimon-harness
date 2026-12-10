import assert from "node:assert/strict";
import test from "node:test";

import { formatWorldWake, parseWorldWake, WORLD_WAKE_HEADINGS } from "./worldWake.js";

test("a full wake prints the design's example exactly", () => {
  const wake = formatWorldWake({
    time: "16:05 Thursday",
    where: "You are in Brewed Awakening (cafe), at the counter.",
    rules: ["Say your order at the counter.", "Wait until staff call your @name"],
    people: ["Max (staff, next to you)", "Dev (in line since 16:02)", "Gus (table 2)"],
    things: ["menu board", "espresso machine (staff only)"],
    holding: ["cash 12", "phone"],
    reach: ["Internet (phone)", "cafe wifi"],
    news: ["3 lines heard, 1 notice, 2 posts on Internet. Use read."],
    exits: ["street (Alexanderplatz)"]
  });
  assert.equal(wake, [
    "16:05 Thursday. You are in Brewed Awakening (cafe), at the counter.",
    "Rules: Say your order at the counter. Wait until staff call your @name.",
    "People: Max (staff, next to you), Dev (in line since 16:02), Gus (table 2).",
    "Things: menu board, espresso machine (staff only).",
    "Holding: cash 12, phone.",
    "Reach: Internet (phone), cafe wifi.",
    "New: 3 lines heard, 1 notice, 2 posts on Internet. Use read.",
    "Exits: street (Alexanderplatz).",
    "What do you do?"
  ].join("\n"));
  assert.ok(parseWorldWake(wake));
});

test("empty headings print none, so every turn has the same shape", () => {
  const wake = formatWorldWake({ time: "09:00 Monday", where: "You are on Alexanderplatz" });
  const parsed = parseWorldWake(wake);
  assert.ok(parsed);
  assert.equal(parsed.opening, "09:00 Monday. You are on Alexanderplatz.");
  for (const heading of WORLD_WAKE_HEADINGS) assert.equal(parsed.headings[heading], "none");
  assert.equal(wake.split("\n").length, WORLD_WAKE_HEADINGS.length + 2);
});

test("the line that named the agent rides in New", () => {
  const parsed = parseWorldWake(formatWorldWake({ time: "16:07 Thursday", where: "You are in the cafe", news: ["1 line heard.", "Max: \"@dev, flat white\""] }));
  assert.equal(parsed?.headings.New, "1 line heard. Max: \"@dev, flat white\"");
});

test("parse refuses a wake that drops, reorders or empties a heading", () => {
  const good = formatWorldWake({ time: "t", where: "w" }).split("\n");
  assert.equal(parseWorldWake(good.filter((line) => !line.startsWith("Reach:")).join("\n")), undefined);
  const swapped = [...good];
  [swapped[1], swapped[2]] = [swapped[2]!, swapped[1]!];
  assert.equal(parseWorldWake(swapped.join("\n")), undefined);
  assert.equal(parseWorldWake(good.map((line) => line.startsWith("People:") ? "People: " : line).join("\n")), undefined);
  assert.equal(parseWorldWake(good.slice(0, -1).join("\n")), undefined);
});
