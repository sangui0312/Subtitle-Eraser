"use strict";
const {app, net, safeStorage} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {register} = require("../app/tts.cjs");
const root = path.resolve(__dirname, "..");
const directory = path.join(root, "validation", "tts-test-profile");
const output = path.join(root, "validation", "video-translation-phase1");
const media = process.env.SUBTITLE_TEST_FFMPEG_DIR || path.join(root, "..", "Infinite-Canvas-main", "tools", "ffmpeg");
const sourceText = "大家好，今天介紹一款容量五百毫升的隨行水杯。杯身輕巧，方便放進背包。這款商品有藍色和白色兩種選擇。活動期間第二件半價，每人限購兩件。請確認商品規格與優惠條件後再下單。";
app.setPath("userData", directory);
app.disableHardwareAcceleration();
function ffmpeg(args) {
  execFileSync(path.join(media, "ffmpeg.exe"), ["-hide_banner", "-loglevel", "error", "-y", ...args], {stdio:"pipe"});
}
function duration(file) {
  return Number(execFileSync(path.join(media,"ffprobe.exe"), ["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",file], {encoding:"utf8"}).trim());
}
function save(name, data) {
  fs.writeFileSync(path.join(output,name), JSON.stringify(data,null,2));
}
app.whenReady().then(async () => {
  fs.mkdirSync(output,{recursive:true});
  const handlers = new Map();
  const {googleRequest} = register({directory,safeStorage,handle:(name,fn)=>handlers.set(name,fn),fetcher:(url,opts)=>net.fetch(url,opts)});
  if (!handlers.get("tts:config")().googleHasKey) throw Error("Google Key 尚未配置");
  const post = (endpoint,body) => googleRequest(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const generate = (text,locale) => handlers.get("tts:generate")({provider:"google",model:"gemini-3.8-flash-tts",voice:"Kore",locale,text,style:"自然清晰的商品講解",rate:0});
  const source = path.join(output,"source.wav"), video = path.join(output,"source.mp4"), extracted = path.join(output,"extracted.wav");
  if (!fs.existsSync(source)) fs.writeFileSync(source,(await generate(sourceText,"zh-TW")).bytes);
  const length = Math.max(30,Math.ceil(duration(source)));
  ffmpeg(["-f","lavfi","-i","color=c=0x27445a:s=640x360:r=25","-i",source,"-af","apad","-t",String(length),"-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",video]);
  ffmpeg(["-i",video,"-map","0:a:0","-ar","16000","-ac","1","-c:a","pcm_s16le",extracted]);
  console.log("Audio extraction passed:",duration(extracted),"seconds");
  const transcription = await post("interactions",{model:"gemini-3.5-transcribe",input:[{type:"audio",mime_type:"audio/wav",data:fs.readFileSync(extracted).toString("base64")}],generation_config:{transcription_config:{language_codes:["cmn-Hans-CN"],mode:{type:"verbatim",timestamp_granularities:["word"]}}}});
  const contents = (transcription.steps||[]).filter(step=>step.type==="model_output").flatMap(step=>step.content||[]);
  const transcript = contents.filter(part=>part.type==="text").map(part=>part.text).join("\n");
  const words = contents.flatMap(part=>part.annotations||[]).filter(item=>item.type==="word_info");
  if (!transcript || !words.length || words.some(item=>!/^\d+(\.\d+)?s$/.test(item.start_offset)||!/^\d+(\.\d+)?s$/.test(item.end_offset)||parseFloat(item.end_offset)<parseFloat(item.start_offset)||parseFloat(item.end_offset)>length+0.05)) throw Error("Missing or invalid word timestamps");
  save("transcript.json",{transcript,words,sourceText,duration:duration(video)});
  console.log("Transcription passed:",words.length,"timestamped words");
  const translation = await post("models/gemini-3.5-flash-lite:generateContent",{contents:[{parts:[{text:"Translate the following Chinese product narration to natural Thai. Preserve all quantities, units, promotion conditions, and colors. Return only the translated narration.\n"+transcript}]}]});
  const translated = translation.candidates?.[0]?.content?.parts?.filter(part=>!part.thought).map(part=>part.text||"").join("").trim();
  if (!translated || !/[\u0E00-\u0E7F]/.test(translated)) throw Error("No Thai translation returned");
  save("translation.json",{source:transcript,locale:"th-TH",translated});
  console.log("Translation passed");
  const wav = path.join(output,"th-TH.wav");
  fs.writeFileSync(wav,(await generate(translated,"th-TH")).bytes);
  const spokenDuration = duration(wav);
  if (!Number.isFinite(spokenDuration)||spokenDuration<=0) throw Error("Invalid generated audio duration");
  save("result.json",{videoDuration:duration(video),extractedDuration:duration(extracted),wordCount:words.length,spokenDuration,models:["gemini-3.5-transcribe","gemini-3.5-flash-lite","gemini-3.8-flash-tts"],status:"generated; language review pending"});
  console.log("Thai dubbing passed:",spokenDuration,"seconds");
  app.exit(0);
}).catch(error=>{console.error(error.message);app.exit(1);});
