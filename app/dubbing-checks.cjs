"use strict";

const units=[
  ["毫米",["毫米","mm","millimeters?","millimetres?","milímetros?","มิลลิเมตร"]],
  ["厘米",["厘米","公分","cm","centimeters?","centimetres?","centímetros?","xentimét","เซนติเมตร"]],
  ["公里",["公里","千米","km","kilometers?","kilometres?","kilómetros?","กิโลเมตร"]],
  ["米",["米","m","meters?","metres?","metros?","mét","เมตร"]],
  ["毫升",["毫升","ml","milliliters?","millilitres?","mililitros?","mililít","มิลลิลิตร"]],
  ["升",["升","l","liters?","litres?","litros?","lít","ลิตร"]],
  ["千克",["千克","公斤","kg","kilograms?","kilogramos?","quilogramas?","kilôgam","กิโลกรัม"]],
  ["克",["克","g","grams?","gramos?","gramas?","gam","กรัม"]],
  ["英寸",["英寸","吋","inches?","inch","pulgadas?","polegadas?","นิ้ว"]],
  ["件数",["件","个","個","只","pcs?","pieces?","ชิ้น","buah","unidades?","piezas?","chiếc","cái"]],
  ["百分比",["%","percent","por ciento","por cento"]],
  ["瓦",["瓦","w","watts?"]],
  ["伏",["伏","v","volts?"]],
  ["毫安时",["毫安时","mah"]],
  ["GB",["gb"]],["TB",["tb"]],
];
const currencies=[
  ["美元",["美元","美金","usd","us\\$","\\$","dollars?","d[oó]lares?"]],
  ["人民币",["人民币","人民幣","rmb","cny","元","[¥￥]"]],
  ["日元",["日元","日圆","日圓","jpy","yen","円"]],
  ["欧元",["欧元","歐元","eur","euros?","€"]],
  ["英镑",["英镑","英鎊","gbp","pounds?","£"]],
  ["泰铢",["泰铢","泰銖","thb","baht","บาท","฿"]],
  ["印尼盾",["印尼盾","idr","rupiah","rp"]],
  ["越南盾",["越南盾","vnd","đồng","₫"]],
  ["马币",["马币","馬幣","myr","ringgit","rm"]],
];
function normalize(text){
  return String(text||"").normalize("NFKC").replace(/[๐-๙]/g,c=>String(c.charCodeAt(0)-0x0e50)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x0660)).replace(/(?<![\d零〇一二两兩三四五六七八九十百千万萬])[零〇一二两兩三四五六七八九十百千万萬]+?(?=\s*(?:件|个|個|只|元|美元|克|千克|公斤|米|千米|厘米|毫米|毫升|升|英寸))/g,value=>{
    const digits={零:0,〇:0,一:1,二:2,两:2,兩:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
    if(!/[十百千万萬]/.test(value))return [...value].map(char=>digits[char]).join("");
    let total=0,section=0,digit=0;
    for(const char of value){
      if(Object.hasOwn(digits,char)){digit=digits[char];continue;}
      const unit={十:10,百:100,千:1000,万:10000,萬:10000}[char];
      if(unit===10000){total+=(section+digit)*unit;section=0;digit=0;}
      else{section+=(digit||1)*unit;digit=0;}
    }
    return String(total+section+digit);
  });
}
function facts(text,locale){
  const decimalComma=/^(?:es-ES|pt-BR|pt-PT|id-ID|vi-VN)$/.test(locale);
  const numericValue=value=>decimalComma&&/^\d+,\d{1,2}$/.test(value)?value.replace(",","."):value;
  const normalized=normalize(text),found={numbers:[],models:[],units:[],currencies:[],quantities:[]};
  const withoutModels=normalized.replace(/(?<![A-Za-z0-9])[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*(?![A-Za-z0-9])/g,token=>{
    if(!/[A-Za-z]/.test(token)||!/[0-9]/.test(token)||/^(?:\d+(?:[.,]\d+)*(?:mm|cm|km|ml|kg|mah|gb|tb|g|m|l|w|v|usd|cny|rmb|jpy|eur|thb|idr|vnd|myr)|(?:usd|cny|rmb|jpy|eur|thb|idr|vnd|myr)\d+(?:[.,]\d+)*)$/i.test(token))return token;
    found.models.push(token.toUpperCase());return " ";
  });
  found.numbers=(withoutModels.match(/\d+(?:[.,]\d+)*/g)||[]).map(numericValue);
  const collect=(groups,key)=>{
    const patterns=groups.flatMap(([name,aliases])=>aliases.map(alias=>({name,pattern:alias})));
    const pattern=patterns.map(item=>"("+(/^\p{Script=Latin}/u.test(item.pattern)?"(?<![\\p{Script=Latin}])":"")+item.pattern+(/[\p{Script=Latin}?]$/u.test(item.pattern)?"(?![\\p{Script=Latin}])":"")+")").join("|");
    for(const match of normalized.matchAll(new RegExp(pattern,"giu"))){
      const index=match.slice(1).findIndex(value=>value!==undefined);
      const before=normalized.slice(0,match.index).match(/(\d+(?:[.,]\d+)*)\s*$/);
      const after=key==="currencies"?normalized.slice(match.index+match[0].length).match(/^\s*(\d+(?:[.,]\d+)*)/):null;
      const number=before?.[1]||after?.[1];
      if(number){
        found[key].push(patterns[index].name);
        found.quantities.push(numericValue(number)+" "+patterns[index].name);
      }
    }
  };
  collect(units,"units");collect(currencies,"currencies");
  return found;
}
function localTranslationIssues(original,translated,locale){
  const source=facts(original),target=facts(translated,locale),issues=[];
  for(const [key,label] of [["numbers","数字/数量"],["models","型号"],["units","单位"],["currencies","币种"],["quantities","数值与单位/币种对应关系"]]){
    if(key==="quantities"&&issues.length)continue;
    const remaining=[...target[key]];
    for(const value of source[key]){
      const index=remaining.indexOf(value);
      if(index<0)issues.push("本地校验：原文"+label+"「"+value+"」在译文中未找到独立对应项，请核对当地写法及含义。");
      else remaining.splice(index,1);
    }
    for(const value of remaining)issues.push("本地校验：译文"+label+"「"+value+"」在原文中未找到独立对应项，请核对是否新增或改变含义。");
  }
  return [...new Set(issues)];
}
module.exports={localTranslationIssues};
