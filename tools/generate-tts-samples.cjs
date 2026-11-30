"use strict";
const {app,net,safeStorage}=require("electron");
const fs=require("node:fs");
const path=require("node:path");
const {register}=require("../app/tts.cjs");
const {voices,samples,model}=require("../app/tts-samples.cjs");
const root=path.resolve(__dirname,"..");
const directory=path.join(root,"validation","tts-test-profile");
app.setPath("userData",directory);
app.disableHardwareAcceleration();
app.setAppUserModelId("local.subtitleeraser.desktop");

app.whenReady().then(async()=>{
  const destination=path.join(root,"app","tts-samples");
  const handlers=new Map();
  register({directory,safeStorage,handle:(name,action)=>handlers.set(name,action),fetcher:(url,options)=>net.fetch(url,options)});
  if(!handlers.get("tts:config")().googleHasKey)throw new Error("测试版尚未配置 Google Key。");
  fs.mkdirSync(destination,{recursive:true});
  const order=["en-US",...Object.keys(samples).filter(locale=>locale!=="en-US")];
  let lastStart=0;
  for(const locale of order){
    for(const voice of Object.keys(voices)){
      const target=path.join(destination,locale+"-"+voice+".wav");
      if(fs.existsSync(target)&&fs.statSync(target).size>44)continue;
      const wait=Math.max(0,15000-(Date.now()-lastStart));
      if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
      lastStart=Date.now();
      const result=await handlers.get("tts:generate")({provider:"google",model,locale,voice,text:samples[locale],rate:0,style:"Natural and clear"});
      fs.writeFileSync(target,result.bytes);
      console.log(locale+" "+voice+" saved ("+result.bytes.length+" bytes)");
    }
  }
  app.exit(0);
}).catch(error=>{console.error(error.message);app.exit(1);});
