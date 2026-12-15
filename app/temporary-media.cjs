"use strict";
const fs = require("node:fs");
const path = require("node:path");

function temporaryMedia(root, clear = false) {
  let bytes = 0, count = 0, failed = 0;
  const directory = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!directory?.isDirectory()) return { bytes, count, failed };
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(entry.name)) continue;
    const folder = path.join(root, entry.name);
    for (const name of ["extracted.mp3", "segment.pcm", "timeline.pcm"]) {
      try {
        const file = path.join(folder, name);
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!stat?.isFile()) continue;
        if (clear) fs.unlinkSync(file);
        bytes += stat.size;
        count++;
      } catch {
        failed++;
      }
    }
  }
  return { bytes, count, failed };
}

module.exports = { temporaryMedia };
