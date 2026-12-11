"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { writeJSON } = require("./store.cjs");

const defaultSettings = Object.freeze({
  region: Object.freeze({ x: 0, y: 0.65, width: 1, height: 0.35 }),
  fps: 2,
});
const OCR_INSTRUCTION = `你是电商视频的画面字幕 OCR。每张图片的前一个文字项包含其 id。图片已裁切到用户指定的字幕区域。
独立识别每张图片中用于视频讲解的可见字幕，逐字抄录原文，保留数字、单位、品牌、大小写、标点和原有语言。
禁止脑补、翻译、概括、纠错、补全文字或推测画面没有显示的内容。不要将商品包装、背景标识、水印、平台界面、装饰文字当成讲解字幕。
如果没有字幕，返回空字符串且 uncertain=false；如果有字幕但模糊、遮挡或只能辨认部分文字，只返回能确定的原文（完全不能辨认时返回空字符串），并设 uncertain=true。
不同图片可能不连续，不要借用其他图片的文字补全当前图片。
按输入 id 原样返回 JSON 数组 [{id,text,uncertain}]，每张图片恰好一项，不得添加、遗漏或修改 id。`;

function normalizeOcrSettings(input = defaultSettings) {
  const region = input?.region;
  if (!region || ![2, 4].includes(input.fps)) throw Error("请选择有效的字幕区域和识别精度。");
  const { x, y, width, height } = region;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
      width < 0.02 || height < 0.02 || x + width > 1.000001 || y + height > 1.000001) {
    throw Error("字幕区域必须位于视频画面内，且宽高至少为画面的 2%。");
  }
  return { region: { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) }, fps: input.fps };
}

function validResult(value) {
  return typeof value?.text === "string" && value.text.length <= 3000 && typeof value.uncertain === "boolean";
}

function groupFrames(frames, fps, duration) {
  const cues = [];
  let current = null;
  for (let i = 0; i < frames.length; i++) {
    const text = frames[i].text.replace(/\r\n/g, "\n").trim();
    const uncertain = frames[i].uncertain;
    const start = i / fps;
    if (start >= duration) break;
    const end = Math.min((i + 1) / fps, duration);
    if (!text && !uncertain) {
      current = null;
      continue;
    }
    if (current && current.text === text) {
      current.end = end;
      current.ocrUncertain ||= uncertain;
    } else {
      current = { id: randomUUID(), start, end, text, translated: "", audio: null, ocrSource: true, ocrUncertain: uncertain };
      cues.push(current);
    }
  }
  return cues;
}

function loadCache(file, key) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (saved.key === key && Array.isArray(saved.results)) {
      return new Map(saved.results.filter(item => Array.isArray(item) && typeof item[0] === "string" && validResult(item[1])));
    }
  } catch {}
  return new Map();
}

async function recognizeVisualSubtitles({ project, settings, directory, ffmpeg, request, report }) {
  const { region, fps } = normalizeOcrSettings(settings);
  const expected = Math.ceil(project.duration * fps);
  const cacheFile = path.join(directory, "ocr-progress.json");
  const cacheKey = createHash("sha256").update(JSON.stringify([1, project.sourceSize, project.sourceMtime, region, fps])).digest("hex");
  const results = loadCache(cacheFile, cacheKey);
  const temporary = fs.mkdtempSync(path.join(directory, "ocr-frames-"));
  try {
    report({ task: "ocr", stage: "extract", done: 0, total: expected });
    const crop = [
      "w=max(2\\,trunc(iw*" + region.width + "/2)*2)",
      "h=max(2\\,trunc(ih*" + region.height + "/2)*2)",
      "x=iw*" + region.x,
      "y=ih*" + region.y,
    ].join(":");
    const filters = [
      "setpts=PTS-STARTPTS",
      "fps=" + fps + ":start_time=0:round=up:eof_action=pass",
      "crop=" + crop,
      "scale=w='min(1600,iw)':h='min(1600,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    ].join(",");
    await ffmpeg(["-i", project.source, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", filters,
      "-frames:v", String(expected), "-fps_mode", "passthrough", "-q:v", "2", "-threads", "1",
      "-start_number", "0", path.join(temporary, "frame-%05d.jpg")]);
    const names = fs.readdirSync(temporary).filter(name => /^frame-\d{5}\.jpg$/.test(name)).sort();
    if (!names.length || names.length < expected - 1) throw Error("视频抽帧不完整，请检查视频文件后重试。");
    const frames = [];
    const unique = new Map();
    for (const name of names) {
      const bytes = fs.readFileSync(path.join(temporary, name));
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (!unique.has(hash)) unique.set(hash, { id: frames.length, name, hash });
      frames.push(hash);
    }

    const pending = [...unique.values()].filter(frame => !results.has(frame.hash));
    let done = unique.size - pending.length;
    report({ task: "ocr", stage: "recognize", done, total: unique.size, frames: frames.length });
    for (let offset = 0; offset < pending.length; offset += 12) {
      const batch = pending.slice(offset, offset + 12);
      const parts = batch.flatMap(frame => [
        { text: JSON.stringify({ id: frame.id }) },
        { inlineData: { mimeType: "image/jpeg", data: fs.readFileSync(path.join(temporary, frame.name)).toString("base64") } },
      ]);
      const response = await request("models/gemini-3.5-flash-lite:generateContent", {
        systemInstruction: { parts: [{ text: OCR_INSTRUCTION }] },
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" },
      });
      let recognized;
      try {
        const raw = response.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text || "").join("");
        recognized = JSON.parse(raw);
      } catch {
        throw Error("画面字幕识别返回了无效结果，请重试。");
      }
      if (!Array.isArray(recognized) || recognized.length !== batch.length ||
          batch.some(frame => recognized.filter(item => item?.id === frame.id && validResult(item)).length !== 1)) {
        throw Error("画面字幕识别结果缺帧或格式异常，请重试。");
      }
      for (const frame of batch) {
        const { text, uncertain } = recognized.find(item => item.id === frame.id);
        results.set(frame.hash, { text, uncertain });
      }
      writeJSON(cacheFile, { key: cacheKey, results: [...results] });
      done += batch.length;
      report({ task: "ocr", stage: "recognize", done, total: unique.size, frames: frames.length });
    }
    const cues = groupFrames(frames.map(hash => results.get(hash)), fps, project.duration);
    if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
    if (!cues.length) throw Error("所选区域未发现画面字幕，请检查字幕位置或调整识别精度后重试。");
    return cues;
  } finally {
    // Only remove files in this invocation's newly created temporary directory.
    for (const name of fs.readdirSync(temporary)) fs.unlinkSync(path.join(temporary, name));
    fs.rmdirSync(temporary);
  }
}

module.exports = { defaultSettings, normalizeOcrSettings, groupFrames, recognizeVisualSubtitles };
