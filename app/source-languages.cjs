"use strict";

// Language hints documented for Gemini 3.5 Transcribe. These codes are
// independent of the smaller set of languages offered for translated dubbing.
const codes = `
af-ZA am-ET ar-EG hy-AM as-IN az-AZ be-BY bn-BD bn-IN bs-BA
bg-BG rup-BG my-MM yue-Hant-HK ca-ES ceb km-KH hr-HR cs-CZ da-DK
nl-NL en-GB en-IN en-US et-EE fa-IR fil-PH fi-FI fr-FR gl-ES
ka-GE de-DE el-GR gu-IN ha-NG he-IL hi-IN hu-HU is-IS id-ID it-IT
ja-JP jv-ID kea-CV kn-IN kk-KZ ko-KR ky-KG lv-LV ln-CD lt-LT
mk-MK ms-MY ml-IN mt-MT cmn-Hans-CN mr-IN mn-MN ne-NP nb-NO
or-IN pl-PL pt-BR pt-PT pa-IN pa-Guru-IN ro-RO ru-RU sr-RS
sd-Arab-IN sk-SK sl-SI es-419 es-US sw-KE sv-SE tg-TJ te-IN
th-TH tr-TR uk-UA uz-UZ vi-VN
`.trim().split(/\s+/);
const supported = new Set(codes);
const common = {
  "cmn-Hans-CN": "普通话（简体中文）",
  "yue-Hant-HK": "粤语（香港）",
  "en-US": "英语（美国）",
  "en-GB": "英语（英国）",
  "th-TH": "泰语",
  "id-ID": "印尼语",
  "vi-VN": "越南语",
  "ms-MY": "马来语",
  "es-419": "西班牙语（拉丁美洲）",
  "es-US": "西班牙语（美国）",
  "pt-BR": "葡萄牙语（巴西）",
  "pt-PT": "葡萄牙语（葡萄牙）",
  "fil-PH": "菲律宾语",
  "ja-JP": "日语",
  "ko-KR": "韩语",
  "fr-FR": "法语",
  "de-DE": "德语",
  "ru-RU": "俄语",
  "ar-EG": "阿拉伯语（埃及）",
};
const names = new Intl.DisplayNames(["zh-CN"], { type: "language" });

function sourceLanguageOptions() {
  const popular = Object.entries(common).map(([code, label]) => ({ code, label, group: "常用语言" }));
  const other = codes.filter(code => !Object.hasOwn(common, code))
    .map(code => ({ code, label: names.of(code), group: "其他语言" }))
    .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  return [{ code: "auto", label: "自动识别", group: "" }, ...popular, ...other];
}

function validateSourceLanguage(value = "auto") {
  if (value !== "auto" && !supported.has(value)) throw Error("请选择受支持的原视频语言。");
  return value;
}

function summarizeSpeechLanguages(words, languageHint) {
  const found = new Map();
  for (const word of words) {
    if (typeof word.language_code !== "string") continue;
    let locale;
    try {
      locale = new Intl.Locale(word.language_code);
    } catch {
      continue;
    }
    const language = locale.language;
    if (!language || ["und", "mul", "zxx"].includes(language)) continue;
    const previous = found.get(language);
    if (previous) {
      previous.count++;
    } else {
      found.set(language, { code: locale.toString(), label: names.of(language), count: 1 });
    }
  }
  const detectedLanguages = [...found.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ code, label }) => ({ code, label }));
  const languageMismatch = languageHint !== "auto" && detectedLanguages.length > 0 &&
    !found.has(new Intl.Locale(languageHint).language);
  return { languageHint, detectedLanguages, languageMismatch };
}

module.exports = { sourceLanguageOptions, validateSourceLanguage, summarizeSpeechLanguages };
