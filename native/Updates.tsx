import React,{useEffect,useSyncExternalStore} from "react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {isPermissionGranted,sendNotification} from "@tauri-apps/plugin-notification";
import "./updates.css";

const messages:Record<string,[string,string]>={
  offline:["У этой сборки нет канала обновлений. Используйте исходный магазин или установщик.","This build has no update feed. Use the original installer or store."],
  current:["Установлена последняя версия.","Up to date."],
  permission:["Разрешите установку для этого приложения в настройках Android. Затем повторите проверку.","Allow installs from this app in Android settings, then check again."],
  installer:["Подтвердите установку в Android. Если вы её отменили, проверку можно повторить.","Confirm installation in Android. If cancelled, check again to retry."],
  changed:["Версия изменилась. Повторите проверку.","The version changed. Check again."],
  invalid:["Не удалось проверить подпись или целостность обновления. Установка остановлена.","Update signature or integrity check failed. Installation stopped."],
  login:["Для обновления требуется вход в аккаунт.","Sign in to update."],
  network:["Сервер обновлений недоступен. Повторите попытку.","Update server unavailable. Try again."],
  install:["Не удалось запустить установку. Проверьте разрешения и свободное место.","Could not start installation. Check permissions and free space."],
  unavailable:["Сборка для вашей системы пока не выпущена.","No build is available for your system yet."],
  failed:["Проверить или установить обновление не удалось. Повторите попытку.","Could not verify or install the update. Try again."]
};
const empty={offer:"",message:"",popup:false,busy:false,progress:0};
let state=empty,generation=0,last=0;
const clients=new Set<()=>void>();
function subscribe(f:()=>void){clients.add(f);return ()=>{clients.delete(f)}}
function change(p:Partial<typeof state>){state={...state,...p};clients.forEach(f=>f())}
function snapshot(){return state}
function later(){
  if(state.offer) localStorage.setItem("updateDeferred",JSON.stringify([state.offer,Date.now()]));
  change(empty);
}
function deferred(v:string){
  try{const [version,when]=JSON.parse(localStorage.updateDeferred||"[]");return v===version&&Date.now()>=when&&Date.now()-when<86400000}catch{return false}
}
async function run(ru:boolean,automatic=false,expected:string|null=null){
  if(state.busy||automatic&&(state.offer||state.popup||Date.now()-last<6*3600000||document.hidden))return;
  last=Date.now();
  const epoch=generation;
  const popup=state.popup;
  change({busy:true,message:"",progress:0});
  let unlisten:(()=>void)|undefined;
  try{
    if(expected)unlisten=await listen<number>("update-progress",e=>{if(epoch===generation)change({progress:e.payload})}).catch(()=>undefined);
    if(epoch!==generation)return;
    const v=await invoke<string>("updates",{expected});
    if(epoch!==generation)return;
    if(/^\d+\.\d+\.\d+$/.test(v)){
      if(automatic&&deferred(v))return;
      change({offer:v,popup:automatic||popup});
      if(automatic&&localStorage.alerts==="yes"){
        try{if(await isPermissionGranted()&&epoch===generation)sendNotification({title:"StanleyDApps Community",body:(ru?"Доступна версия ":"Update available · ")+v})}catch{/* The in-app prompt stays visible. */}
      }
    }else if(!automatic)change({offer:"",message:Object.hasOwn(messages,v)?v:"failed",popup});
  }catch(error){
    if(epoch===generation){
      if(automatic)last=Date.now()-5*3600000;
      else change({offer:"",message:Object.hasOwn(messages,String(error))?String(error):"failed",popup});
    }
  }finally{unlisten?.();if(epoch===generation)change({busy:false})}
}
export function UpdateNotice({ru}:{ru:boolean}){
  const s=useSyncExternalStore(subscribe,snapshot);
  useEffect(()=>{
    const check=()=>void run(ru,true);
    const timer=setTimeout(check,8000),interval=setInterval(check,15*60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearTimeout(timer);clearInterval(interval);document.removeEventListener("visibilitychange",check)};
  },[ru]);
  useEffect(()=>()=>{generation++;last=0;change(empty)},[]);
  return s.popup?<div role="region" className="update-notice" aria-live="polite"><Updates ru={ru} notice/></div>:null;
}
export function Updates({ru,notice=false}:{ru:boolean;notice?:boolean}){
  const {busy,offer,message,progress,popup}=useSyncExternalStore(subscribe,snapshot);
  const t=(r:string,e:string)=>ru?r:e;
  if(popup&&!notice)return null;
  return <div className="update-controls" aria-busy={busy}>
    {offer&&<>
      <strong>{t("Доступна версия ","Update available · ")}{offer}</strong>
      <small>{/Android/i.test(navigator.userAgent)?t("После загрузки и проверки подписи Android запросит подтверждение установки.","After download and signature verification, Android will ask you to confirm installation."):t("Сохраните работу. После загрузки и проверки подписи приложение закроется для установки.","Save your work. The app will close for installation after the download and signature check.")}</small>
    </>}
    {message&&<small role="status">{messages[message][ru?0:1]}</small>}
    {busy&&offer&&<progress max="100" value={progress}/>}
    <div>
      <button type="button" disabled={busy} onClick={()=>run(ru,false,offer||null)}>{busy?(offer?(progress===100?t("Проверка подписи…","Verifying signature…"):t("Загрузка · ","Downloading · ")+progress+"%"):t("Проверка…","Checking…")):offer?t("Установить ","Install ")+offer:t("Проверить обновления","Check for updates")}</button>
      {(offer||notice)&&<button type="button" disabled={busy} onClick={later}>{offer?t("Позже","Later"):t("Закрыть","Close")}</button>}
    </div>
  </div>
}
