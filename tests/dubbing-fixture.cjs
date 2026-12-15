"use strict";
const fs=require("node:fs");
const path=require("node:path");
async function fetcher(url,options){
  if(/\/models\/gemini-[\w.-]+$/.test(url))return Response.json({name:url.split("/").at(-1)});
  if(url.endsWith("/interactions")){
    const body=JSON.parse(options.body);
    if(body.model==="gemini-3.5-transcribe"){
      const languages=body.generation_config.transcription_config.language_codes?["en"]:["en","vi"];
      return Response.json({steps:[{type:"model_output",content:[{annotations:languages.map((language_code,index)=>({type:"word_info",text:"Test"+index,language_code,start_offset:index+"s",end_offset:(index+0.5)+"s"}))}]}]});
    }
    const wav=fs.readFileSync(path.join(__dirname,"../app/tts-samples/en-US-Kore.wav"));
    return Response.json({steps:[{type:"model_output",content:[{type:"audio",mime_type:"audio/wav",data:wav.toString("base64")}]}]});
  }
  if(url.endsWith(":generateContent")){
    if(module.exports.holdText)await module.exports.holdText;
    const body=JSON.parse(options.body);
    const instruction=body.systemInstruction.parts[0].text;
    if(instruction.includes("画面字幕 OCR")){
      const result=body.contents[0].parts.filter(part=>part.text).map(part=>({id:JSON.parse(part.text).id,text:"画面测试字幕",uncertain:true}));
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]});
    }
    const input=JSON.parse(body.contents[0].parts[0].text);
    if(!Array.isArray(input)&&typeof input.translation==="string"&&instruction.includes("{backTranslation}"))
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({backTranslation:"本地模拟回译"})}]}}]});
    const result=instruction.includes("{id,translated}")?input.map(c=>({id:c.id,translated:c.original??c.text})):input.map(c=>({id:c.id,issues:c.translation==="Hello"?["漏译 world"]:[]}));
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]});
  }
  throw Error("Unexpected smoke model request");
}
module.exports={fetcher};
