import {setup} from "./fixture-ui.mjs";
import {chromium} from "playwright";
import {preview} from "vite";
import assert from "node:assert/strict";
const srv=await preview({configFile:false,preview:{host:"127.0.0.1",port:0},build:{outDir:"dist"}});
const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined});
try{
 for(const [width,locale] of [[390,"ru"],[1200,"en"]]){
 const p=await browser.newPage({locale,userAgent:width===390?"Mozilla/5.0 (Linux; Android 16)":"Mozilla/5.0 (Windows NT 10.0; Win64; x64)",viewport:{width,height:760}});
 p.setDefaultTimeout(10000);
 await p.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
 await setup(p);
 await p.addInitScript((lng)=>{
  sessionStorage.session=sessionStorage.admin="yes";localStorage.language="en";window.requests=[];localStorage.language=lng;

  const original=window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke=async(op,args)=>{
   if(op!=="updates")return original(op,args);
   window.requests.push(args.expected);
   if(args.expected && /Android/i.test(navigator.userAgent) && window.requests.length===2)return "permission";
   return args.expected?"installer":"2.0.0";
  };
 },locale);
 const base="http://127.0.0.1:"+srv.httpServer.address().port;
 const banner=p.locator(".update-notice");
 await p.goto(base);
 const resume=()=>p.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await p.waitForTimeout(850);await resume();
 await banner.getByText(/2\.0\.0/).first().waitFor();
 assert.deepEqual(await p.evaluate(()=>window.requests),[null]);
 assert.equal(await banner.evaluate(e=>e.getBoundingClientRect().right<=innerWidth&&e.scrollWidth<=e.clientWidth),true);
 await banner.getByRole("button",{name:/Later|Позже/}).click();
 await p.reload();await p.waitForTimeout(850);await resume();await p.waitForTimeout(500);
 assert.deepEqual(await p.evaluate(()=>window.requests),[null]);
 assert.equal(await banner.count(),0);
 await p.evaluate(()=>localStorage.removeItem("updateDeferred"));
 await p.reload();await p.waitForTimeout(850);await resume();
 await banner.getByRole("button",{name:/Install 2|Установить 2/}).click();
 if(width===390){
   await banner.getByRole("button",{name:/Check for updates|Проверить обновления/}).click();
   await banner.getByRole("button",{name:/Install 2|Установить 2/}).click();
 }
 await banner.getByText(/Confirm installation|Подтвердите установку/).waitFor();
 assert.deepEqual(await p.evaluate(()=>window.requests),width===390?[null,"2.0.0",null,"2.0.0"]:[null,"2.0.0"]);
 console.log(width,locale,"auto-check, defer, explicit confirmation and system handoff OK");
 await p.close();
 }
}finally{await browser.close();srv.httpServer.close()}
