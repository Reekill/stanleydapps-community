import {useDeviceBack} from "./deviceBack";
import {useEffect,useState} from "react"
import {open} from '@tauri-apps/plugin-dialog'
import {invoke} from '@tauri-apps/api/core'
import {BaseDirectory,writeFile,remove,readFile} from '@tauri-apps/plugin-fs'
import {sendNotification,isPermissionGranted} from '@tauri-apps/plugin-notification'
import {LockKeyhole,CalendarDays,ArrowDownToLine,ShieldCheck,Plus,History,Check,Trash2} from 'lucide-react'
import {api,mobile,saveFile,str,good,type Service} from './api'
import {derive} from './Vault'
import {ru} from './i18n'
type Row=Record<string,any>
const l=(r:string,e:string)=>ru()?r:e
const stamp=(d:number)=>new Date(d).toLocaleString(ru()?"ru":"en")
const title=(k:string)=>({report:l("Отчёт за 7 дней","7-day report"),backup:l("Напомнить о копии","Backup reminder"),note:l("Напоминание","Reminder")} as Row)[k]
export async function tick(){
 const tasks:Row[]=await api("tick")
 if(!tasks?.length)return
 window.dispatchEvent(new Event("agenda-changed"))
 if(localStorage.alerts==="yes"&&await isPermissionGranted())sendNotification({title:"StanleyDApps",body:l("Откройте календарь. Выполнено задач · ","Check your calendar. Completed tasks · ")+tasks.length})
}
function localDate(t:number){const d=new Date(t);return new Date(t-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
export function Planner({services}:{services:Service[]}){
 const [rows,set]=useState<Row[]>([]),[draft,edit]=useState<Row>(),[kind,choose]=useState("note"),[notice,msg]=useState(""),[day,filter]=useState("")
 async function load(){try{set(await api("agenda"))}catch(e){msg(String(e))}}
 useEffect(()=>{void load();window.addEventListener("agenda-changed",load);return()=>window.removeEventListener("agenda-changed",load)},[])
 useDeviceBack(()=>{if(!draft)return false;edit(undefined);return true},true)
 const eligible=services.filter(s=>!s.demo)
 const change=async(op:string,b:Row)=>{try{await api(op,b);edit(undefined);msg(l("Готово","Saved"));await load()}catch(e){msg(String(e))}}
 return <section className="hub">
 <div className="hubbox"><h2><CalendarDays/>{l("Планировщик","Planner")}</h2>
 <p>{l("Напоминания и автоматические отчёты работают в открытом приложении. Пропущенные повторы объединяются в один. Отчёты записываются в «Файлы» без шифрования.","Reminders and reports run while the app is open. Missed runs are combined. Reports go to Files without encryption.")}</p>
 <div className="hubbar"><button onClick={()=>{choose("note");edit({});msg("")}}><Plus/>{l("Задача","Task")}</button>
 <input type="date" aria-label={l("Фильтр даты","Filter date")} value={day} onChange={e=>filter(e.target.value)}/>{day&&<button onClick={()=>filter("")}>{l("Все","All")}</button>}</div>
 {draft&&<form key={draft.id||"new"} onSubmit={e=>{
 e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget))
 void change("plan",{...d,id:draft.id,kind,due:new Date(String(d.due)).getTime(),repeat:Number(d.repeat)})
 }}>
 <label>{l("Название","Name")}<input required maxLength={100} name="title" defaultValue={draft.title}/></label>
 <label>{l("Тип задачи","Task type")}<select value={kind} onChange={e=>choose(e.target.value)}>{["note","backup","report"].map(k=><option disabled={k==="report"&&!eligible.length} key={k} value={k}>{title(k)}</option>)}</select></label>
 {kind==="report"&&<label>{l("Сервис","Service")}<select name="service" required defaultValue={draft.service}>{eligible.map(s=><option value={s.id} key={s.id}>{s.name} · {s.host}</option>)}</select></label>}
 <label>{l("Местное время","Local time")}<input type="datetime-local" name="due" required defaultValue={localDate(draft.due||Date.now()+3600000)}/></label>
 <label>{l("Повтор","Repeat")}<select defaultValue={draft.repeat||0} name="repeat"><option value="0">{l("Один раз","Once")}</option><option value="60">{l("Каждый час","Hourly")}</option><option value="1440">{l("Раз в сутки","Every 24 hours")}</option><option value="10080">{l("Раз в неделю","Weekly")}</option></select></label>
 <button type="submit">{l("Запланировать","Schedule")}</button>
 <button type="button" onClick={()=>edit(undefined)}>{l("Отмена","Cancel")}</button>
 {draft.id&&<button type="button" className="danger" onClick={()=>{if(window.confirm(l("Удалить задачу «","Delete task “")+draft.title+l("»?","”?")))void change("remove-plan",{id:draft.id})}}><Trash2/>{l("Удалить задачу","Delete task")}</button>}</form>}</div>
 {notice&&<small role="status">{notice}</small>}
 {!rows.length&&!draft&&<small>{l("Добавьте напоминание или подключите сервис для автоматических отчётов.","Add a reminder or connect a service for automated reports.")}</small>}
 {day&&!draft&&!rows.some(r=>day===localDate(r.due).slice(0,10))&&<small>{l("На этот день задач нет","No tasks on this day")}</small>}
 {rows.filter(r=>!day||day===localDate(r.due).slice(0,10)).map(r=><div className="hubrow" key={r.id}>
 <button onClick={()=>{edit(r);choose(r.kind);window.scrollTo(0,0)}}>{r.done?<Check/>:<CalendarDays/>}<span>{r.title}<small>{title(r.kind)} · {r.done?l("Остановлено","Inactive"):stamp(r.due)}</small>{r.last&&<small>{l("Выполнено ","Last run ")}{stamp(r.last)}</small>}</span></button>
 {!r.done&&<button onClick={()=>change("complete-plan",{id:r.id})}>{l("Стоп","Stop")}</button>}</div>)}
 </section>
}
const magic=str("SDA-BACKUP-1\n")
export async function seal(value:Row,pass:string){
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
 const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:magic},await derive(pass,salt),str(JSON.stringify(value)))
 const all=new Uint8Array(magic.length+28+data.byteLength)
 all.set(magic);all.set(salt,magic.length);all.set(iv,magic.length+16);all.set(new Uint8Array(data),magic.length+28)
 return all
}
export async function unseal(bytes:Uint8Array,pass:string){
 const n=magic.length
 if(bytes.length>17*1024**2||!magic.every((v,i)=>bytes[i]===v))throw Error("format")
 const key=await derive(pass,bytes.slice(n,n+16))
 const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(n+16,n+28),additionalData:magic},key,bytes.slice(n+28))
 return JSON.parse(new TextDecoder().decode(data))
}
async function exportCopy(data:Uint8Array){
 if(mobile){
 const name="backup-"+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("")+".sdab"
 const options={baseDir:BaseDirectory.AppCache}
 try{
 await writeFile(name,data,options)
 const result=await invoke<{name?:string}>("publish_backup",{name})
 if(result.name)return result.name
 }finally{await remove(name,options).catch(()=>{})}
 }
 return await saveFile("Workspace-"+localDate(Date.now()).slice(0,10)+".sdab",data)?l("Сохранено","Saved"):""
}
export function Backup({refresh}:{refresh:()=>Promise<void>}){
 const [verified,set]=useState<Row>(),[notice,msg]=useState(""),[busy,lock]=useState(false),[load,mode]=useState(false)
 useEffect(()=>{const clear=()=>{if(document.hidden)set(undefined)};document.addEventListener('visibilitychange',clear);return()=>document.removeEventListener('visibilitychange',clear)},[])
 async function run(fn:()=>Promise<void>){if(busy)return;lock(true);msg("");try{await fn()}catch(e){msg(String(e).includes("too large")?l("Размер копии превышает лимит","Backup exceeds size limit"):l("Проверьте файл, пароль и наличие изменений. Повторите проверку.","Check the file, password and pending changes. Verify again."))}finally{lock(false)}}
 return <section className="hub">
 <div className="hubbox"><h2><LockKeyhole/>{l("Зашифрованная копия","Encrypted backup")}</h2>
 <p>{l("Проекты, сервисы, журнал, сценарии, календарь, сейф и файлы. Без примеров и ключей доступа. До 10 МиБ файлов и 16 МиБ данных в копии. Сохраните отдельно пароль копии и пароль сейфа.","Projects, services, history, sequences, calendar, vault and files. Excludes examples and access keys. Up to 10 MiB of files and 16 MiB total data. Keep both backup and vault passwords.")}</p>
 <div className="hubbar">{[false,true].map(b=><button key={String(b)} disabled={busy} aria-pressed={load===b} onClick={()=>{mode(b);set(undefined);msg("")}}>{b?l("Проверить","Verify"):l("Создать","Create")}</button>)}</div>
 {mobile&&!load&&<small>{l("На Android 10 и новее копия сохраняется в «Загрузки».","On Android 10 or newer, backups are saved to Downloads.")}</small>}
 <form key={String(load)} onSubmit={e=>{e.preventDefault();const f=e.currentTarget;const v=new FormData(f);const pass=String(v.get("pass"));set(undefined)
 void run(async()=>{
 if(load){
 const path=await open({multiple:false,directory:false});if(!path)return
 const snapshot=await unseal(await readFile(path),pass)
 const check=await api("check-backup",{snapshot});set({snapshot,...check});f.reset()
 }else{
 if(pass!==v.get("again")){msg(l("Пароли не совпадают","Passwords do not match"));return}
 const encrypted=await seal(await api("snapshot"),pass)
 await api("check-backup",{snapshot:await unseal(encrypted,pass)})
 const dest=await exportCopy(encrypted)
 if(dest){msg(l("Копия проверена и сохранена","Backup verified and saved")+" · "+dest);f.reset()}
 }
 })}}>
 <label>{l("Пароль копии","Backup password")}<input required type="password" name="pass" autoComplete="off" minLength={12} placeholder={l("Пароль от 12 символов","Password, 12 characters minimum")}/></label>
 {!load&&<label>{l("Подтверждение пароля","Confirm password")}<input required name="again" type="password" autoComplete="off" placeholder={l("Повторите пароль","Repeat password")}/></label>}
 <button type="submit" disabled={busy}>{load?<ShieldCheck/>:<ArrowDownToLine/>}{load?l("Выбрать и проверить копию","Choose and verify backup"):l("Зашифровать и сохранить","Encrypt and save")}</button></form></div>
 {notice&&<p role="status">{notice}</p>}
 {verified&&<div className="hubbox"><h2><ShieldCheck/>{l("Проверено","Verified")}</h2>
 <small>{l("Проекты","Projects")} {verified.projects} · {l("Сервисы","Services")} {verified.services} · {l("Файлы","Files")} {verified.files} · {l("Сценарии","Sequences")} {verified.runs} · {l("События","Events")} {verified.history}</small>
 <p>{l("Восстановление заменит все текущие данные этого пространства, включая сейф и файлы. Ключи агента будут отозваны. Проверки и задачи останутся на паузе. Для замены введите RESTORE.","Restore replaces this workspace including vault and files. Agent keys are revoked. Services and tasks stay paused. Type RESTORE to replace.")}</p>
 <form onSubmit={e=>{e.preventDefault();const confirmation=new FormData(e.currentTarget).get("confirm");void run(async()=>{await api("restore-backup",{snapshot:verified.snapshot,before:verified.before,confirmation});set(undefined);msg(l("Восстановлено","Restored"));await refresh()})}}>
 <input required name="confirm" pattern="RESTORE" placeholder="RESTORE"/><button type="submit" disabled={busy}>{l("Заменить локальные данные","Replace local data")}</button>
 <button type="button" onClick={()=>set(undefined)}>{l("Отмена","Cancel")}</button></form></div>}
 </section>
}
export function Analytics({services}:{services:Service[]}){
 const real=services.filter(s=>!s.demo),samples=real.flatMap(s=>s.samples),delay=samples.map(c=>c.ms).sort((x,y)=>x-y)
 return <section className="hub"><div className="hubbox"><h2><History/>{l("Результаты проверок","Check results")}</h2><p>{l("Последние 60 проверок каждого сервиса. Примеры исключены.","Last 60 checks per service. Example data excluded.")}</p>
 <div className="stats">{[[l("Сервисы","Services"),real.length],[l("Проверки","Checks"),samples.length],[l("Успешно","Success"),samples.length?(100*samples.filter(good).length/samples.length).toFixed(1)+"%":"—"],[l("Задержка p95","Latency p95"),delay.length?delay[Math.ceil(delay.length*.95)-1]+l(" мс"," ms"):"—"]].map(([label,value])=><div key={label} className="hubbox"><small>{label}</small><span className="summaryValue">{value}</span></div>)}</div></div>
 {real.slice().sort((a,b)=>b.samples.filter(c=>!good(c)).length-a.samples.filter(c=>!good(c)).length).map(s=><div className="hubbox" key={s.id}><strong>{s.name}</strong><small>{s.host} · {s.samples.filter(good).length}/{s.samples.length}</small><div className="strip">{s.samples.map((c,i)=><i key={i} style={{background:good(c)?"#55dec0":"#ff896d",flex:1,height:16}}/>)}</div></div>)}</section>
}