"use strict";

const voices = {
  Kore: {gender:"Female", description:"沉稳有力"},
  Zephyr: {gender:"Female", description:"明亮清脆"},
  Aoede: {gender:"Female", description:"轻松自然"},
  Sulafat: {gender:"Female", description:"温暖柔和"},
  Puck: {gender:"Male", description:"轻快活泼"},
  Charon: {gender:"Male", description:"知性解说"},
  Orus: {gender:"Male", description:"坚定有力"},
  Achird: {gender:"Male", description:"友好亲切"}
};
const samples = {
  "zh-TW":"大家好，今天和你分享一款實用好物。",
  "zh-HK":"大家好，今日同你分享一款實用嘅好物。",
  "th-TH":"วันนี้เรามีสินค้าดี ๆ มาแนะนำให้คุณ",
  "id-ID":"Halo, hari ini kami memperkenalkan produk yang praktis.",
  "vi-VN":"Xin chào, hôm nay chúng tôi giới thiệu một sản phẩm hữu ích.",
  "es-ES":"Hola, hoy te presentamos un producto muy práctico.",
  "es-MX":"Hola, hoy te presentamos un producto muy práctico.",
  "pt-BR":"Olá, hoje apresentamos um produto muito prático.",
  "pt-PT":"Olá, hoje apresentamos um produto muito prático.",
  "en-US":"Hello! Today we have a practical product to share with you.",
  "en-GB":"Hello! Today we have a handy product to share with you.",
  "ms-MY":"Hai, hari ini kami memperkenalkan produk yang praktikal."
};
module.exports = {voices,samples,model:"gemini-3.8-flash-tts"};
