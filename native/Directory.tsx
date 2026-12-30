import { ChevronRight, Phone, type LucideIcon } from "lucide-react";
import "./directory.css";

type Entry = {key:string; label:string; icon:LucideIcon; run:()=>void};
const hints:Record<string,[number,string,string]>={
 phone:[0,"Звонки, почта и SMS","Calls, mail and SMS"],
 projects:[0,"Проекты и рабочие файлы","Projects and work files"],
 overview:[0,"Состояние сервисов","Service status"],
 monitor:[0,"Доступность и задержки","Availability and latency"],
 hosts:[0,"Серверы и проверки","Servers and checks"],
 vps:[0,"Серверы и проверки","Servers and checks"],
 drive:[1,"Хранилище и документы","Storage and documents"],
 files:[1,"Папки, документы и S3","Folders, documents and S3"],
 sequences:[0,"Команды и расписания","Commands and schedules"],
 checklists:[0,"Ручные шаги для сервисов","Manual service checklists"],
 automations:[0,"Задания и история","Tasks and history"],
 logs:[0,"Статусы и вывод команд","Status and command output"],
 planner:[0,"Напоминания и расписание","Reminders and schedules"],
 reports:[0,"Сводки за выбранный период","Summaries for a date range"],
 analytics:[0,"Успешность проверок и задержки","Check success and latency"],
 secrets:[1,"Группы, версии и архив","Groups, versions and archive"],
 backups:[1,"Сохранение и восстановление","Export and restore"],
 connections:[2,"Агент и разрешения","Agent access and permissions"],
 integrations:[2,"Почта, телефония и службы","Mail, phone and services"],
 assist:[2,"Открыть приложение помощника","Open the assistant app"],
 settings:[2,"Язык, меню и параметры","Language, navigation and preferences"]
};
export function Directory({items,ru,custom=false,phone=false}:{items:Entry[],ru:boolean,custom?:boolean,phone?:boolean}){
 if(phone) items=[{key:"phone",label:ru?"Телефон":"Phone",icon:Phone,run:()=>window.dispatchEvent(new Event("open-phone"))},...items];
 const groups=custom?[""]:(ru?["Работа","Данные","Подключения и настройки"]:["Workspace","Data","Connections and settings"]);
 return <div className="directory">
 {groups.map((label,index)=>{
 const rows=items.filter(item=>custom||hints[item.key]?.[0]===index);
 if(!rows.length)return null;
 return <section key={index}>
 {label&&<h2>{label}</h2>}
 <div className="directory-list">
 {rows.map(({key,label,icon:Glyph,run})=>
 <button type="button" key={key} aria-label={label} onClick={run}>
 <span className="directory-symbol"><Glyph/></span>
 <span><strong>{label}</strong><small>{hints[key]?.[ru?1:2]}</small></span>
 <ChevronRight/>
 </button>)}
 </div></section>
 })}
 </div>
}