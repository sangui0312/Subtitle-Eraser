"use strict";
const {randomUUID}=require("node:crypto");
const model="doubao-seed-tts-3.0";
const locales={"zh-CN":"zh","zh-TW":"zh-CN-x-taiwan","zh-HK":"yue","th-TH":"th","id-ID":"id","vi-VN":"vi","es-ES":"es","es-MX":"es-MX","pt-BR":"pt-BR","pt-PT":"pt","en-US":"en","en-GB":"en-GB","ms-MY":"ms"};
const voices=[
  {name:"multi_female_tuanzi_v3_uranus_bigtts",label:"团子 · 通用",gender:"Female",sampleLocale:"zh-CN"},
  {name:"multi_female_zhixingnv_v3_uranus_bigtts",label:"知性女声 · 解说",gender:"Female",sampleLocale:"zh-CN"},
  {name:"multi_female_huoliyingxiao_nv_v3_uranus_bigtts",label:"活力小满 · 营销",gender:"Female",sampleLocale:"zh-CN"},
  {name:"multi_female_sarah_v3_uranus_bigtts",label:"Sarah · 英语",gender:"Female",sampleLocale:"en-US"},
  {name:"multi_male_taocheng_v3_uranus_bigtts",label:"小天 · 通用",gender:"Male",sampleLocale:"zh-CN"},
  {name:"multi_male_m191_v3_uranus_bigtts",label:"云舟 · 通用",gender:"Male",sampleLocale:"zh-CN"},
  {name:"multi_male_yangguangqingnian_v3_uranus_bigtts",label:"阳光青年 · 亲切",gender:"Male",sampleLocale:"zh-CN"},
  {name:"multi_male_jamie_v3_uranus_bigtts",label:"Jamie · 英语",gender:"Male",sampleLocale:"en-US"}
];
function decodeStream(text){
  const chunks=[],alignment=[];
  let completed=false;
  for(const line of text.split(/\r?\n/)){
    if(!line.trim())continue;
    let event;
    try{event=JSON.parse(line);}catch{throw Error("豆包返回了无效的音频事件。");}
    if(event.event==="error")throw Error("豆包合成失败："+String(event.error?.code||"未知错误")+" "+String(event.error?.message||"").slice(0,250));
    if(event.event==="audio"&&typeof event.audio==="string")chunks.push(Buffer.from(event.audio,"base64"));
    if(event.event==="alignment"&&Array.isArray(event.words))alignment.push(...event.words);
    if(event.event==="final"&&event.is_final===true&&event.reason==="TTS_STREAM_FINAL_REASON_CLOSED")completed=true;
  }
  const pcm=Buffer.concat(chunks);
  if(!completed||!pcm.length||pcm.length%2)throw Error("豆包音频响应未完整结束，请重试。");
  return {pcm,alignment};
}
async function synthesize(fetcher,key,input){
  if(!key)throw Error("请先配置豆包语音 API Key。");
  if(!Object.hasOwn(locales,input.locale)||!voices.some(v=>v.name===input.voice))throw Error("豆包语种或音色无效。");
  const body={text:input.text,model_id:model,language_code:locales[input.locale],output_format:{format:"pcm",sample_rate:24000},voice_settings:{speed:1+input.rate/100,instructions:input.style?[input.style]:[]},enable_subtitle:!["zh-CN","zh-TW","zh-HK"].includes(input.locale)};
  let response,raw;
  try{
    response=await fetcher("https://voice.cn-beijing.volces.com/api/v3/text-to-speech/"+encodeURIComponent(input.voice)+"/streaming",{method:"POST",headers:{"X-Api-Key":key,"Content-Type":"application/json","X-Request-Id":randomUUID()},body:JSON.stringify(body),signal:AbortSignal.timeout(120000),redirect:"error"});
    raw=await response.text();
  }catch{throw Error("豆包语音连接失败或超时，请检查网络后重试。");}
  if(!response.ok){
    let detail="";
    try{const event=JSON.parse(raw.trim().split(/\r?\n/)[0]);detail=String(event.error?.message||"").slice(0,250);}catch{}
    throw Error("豆包请求失败（HTTP "+response.status+"）。"+(response.status===401||response.status===403?"请检查语音 API Key 和模型权限。":response.status===429?"请检查额度或限流。":detail.replaceAll(key,"[已隐藏]")||"请检查请求参数。"));
  }
  try{return decodeStream(raw);}catch(error){throw Error(error.message.replaceAll(key,"[已隐藏]"));}
}
module.exports={model,locales,voices,synthesize,decodeStream};
