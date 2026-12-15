"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { temporaryMedia } = require("../app/temporary-media.cjs");

test("cache cleanup only touches disposable audio in video task directories", context => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dubbing-cache-"));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, randomUUID());
  fs.mkdirSync(folder);
  const saved = ["dubbed.mp4", "timeline.wav", "voice.wav", "ocr-progress.json", "translated.srt"];
  for (const name of [...saved, "segment.pcm", "timeline.pcm", "extracted.mp3"])
    fs.writeFileSync(path.join(folder, name), "keep");
  fs.writeFileSync(path.join(root, "extracted.mp3"), "root");
  assert.deepEqual(temporaryMedia(root), { count: 3, bytes: 12, failed: 0 });
  assert.deepEqual(temporaryMedia(root, true), { count: 3, bytes: 12, failed: 0 });
  assert.deepEqual(fs.readdirSync(folder).sort(), saved.sort());
  assert.equal(fs.readFileSync(path.join(root, "extracted.mp3"), "utf8"), "root");
  assert.equal(temporaryMedia(root, true).count, 0);
});
