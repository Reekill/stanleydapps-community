import React,{useState} from "react";
import {invoke} from "@tauri-apps/api/core";
export function Updates({ru}:{ru:boolean}){
 const [offer,setOffer]=useState(""),[message,status]=useState(""),[busy,wait]=useState(false);
 const t=(r:string,e:string)=>ru?r:e;
 if(/Android/i.test(navigator.userAgent))return <small>{t("Обновляйте приложение через магазин или источник исходного APK.","Use the original store or APK source for updates.")}</small>;
 const run=async()=>{
  if(busy)return;
  wait(true);status("");
  try{
   const v=await invoke<string>("updates",{expected:offer||null});
   setOffer("");
   if(v==="offline")status(t("У этой сборки нет канала обновлений. Используйте исходный установщик или магазин.","This build has no update feed. Use the original installer or store."));
   else if(v==="current")status(t("Установлена последняя версия.","Up to date."));
   else if(/^\d+\.\d+\.\d+$/.test(v))setOffer(v);
   else throw Error();
  }catch(e){
   setOffer("");status(String(e)==="changed"?t("Версия изменилась. Повторите проверку.","The version changed. Check again."):t("Проверить или установить обновление не удалось. Повторите попытку.","Could not verify or install the update. Try again."));
  }finally{wait(false)}
 };
 return <div aria-busy={busy}>
 {offer&&<p>{t("Сохраните работу. После проверки подписи приложение закроется. Если оно не откроется автоматически, запустите его после установки.","Save your work. The app will close after signature verification. Reopen it after installation if needed.")}</p>}
 <button type="button" disabled={busy} onClick={run}>{busy?t("Подождите…","Please wait…"):offer?t("Установить ","Install ")+offer:t("Проверить обновления","Check for updates")}</button>
 {offer&&<button type="button" disabled={busy} onClick={()=>setOffer("")}>{t("Позже","Later")}</button>}
 <small role="status">{message}</small>
 </div>
}
