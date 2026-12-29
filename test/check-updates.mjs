import {setup} from "./fixture-ui.mjs";
import {chromium} from "playwright";
import {preview} from "vite";
import assert from "node:assert/strict";
const srv=await preview({configFile:false,preview:{host:"127.0.0.1",port:0},build:{outDir:"dist"}});
const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined});
try{
 const p=await browser.newPage({locale:"en",userAgent:"Mozilla/5.0 (Windows NT 10.0; Win64; x64)",viewport:{width:1200,height:820}});
 p.setDefaultTimeout(6500);
 await p.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
 await setup(p);
 await p.addInitScript(()=>{
  sessionStorage.session=sessionStorage.admin="yes";localStorage.language="en";window.requests=[];
  window.results=["offline","current","2.0.0","2.0.0","changed","failed"];
  const original=window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke=async(op,args)=>{
   if(op!=="updates")return original(op,args);
   window.requests.push(args.expected);
   const value=window.results.shift();if(["changed","failed"].includes(value))throw value;
   return value;
  };
 });
 await p.goto("http://127.0.0.1:"+srv.httpServer.address().port);
 const click=name=>p.getByRole("button",{name,exact:true}).first().click();
 await click("Settings");
 const check=()=>click("Check for updates");
 await check();await p.getByText("This build has no update feed.",{exact:false}).waitFor();
 await check();await p.getByText("Up to date.",{exact:true}).waitFor();
 await check();await click("Later");
 await check();await click("Install 2.0.0");
 await p.getByText("The version changed.",{exact:false}).waitFor();
 await check();await p.getByText("Could not verify",{exact:false}).waitFor();
 assert.deepEqual(await p.evaluate(()=>window.requests),[null,null,null,null,"2.0.0",null]);
 console.log("Update consent, changed version, disabled channel, failure and retry OK");
}finally{await browser.close();srv.httpServer.close()}
