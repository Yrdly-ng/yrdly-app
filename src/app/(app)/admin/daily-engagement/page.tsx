"use client";
import {useCallback,useEffect,useMemo,useState} from 'react';
import Link from 'next/link';
import {authenticatedFetch} from '@/lib/auth/authenticated-fetch';
import {ArrowLeft,CalendarDays,CheckCircle2,Clock3,XCircle} from 'lucide-react';

type Prompt={id:string;prompt_date:string;question:string;status:string};
type Challenge={id:string;title:string;prompt:string;starts_at:string;ends_at:string;status:string;scope:string};
type Slot={id:string;engagement_date:string;activity_type:'prompt'|'challenge';prompt_id:string|null;challenge_id:string|null;status:string};
type Data={schedule:Slot[];prompts:Prompt[];challenges:Challenge[]};
function lagosToday(){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());return [p.find(x=>x.type==='year')?.value,p.find(x=>x.type==='month')?.value,p.find(x=>x.type==='day')?.value].join('-')}
export default function DailyEngagementAdminPage(){
 const [data,setData]=useState<Data>({schedule:[],prompts:[],challenges:[]});
 const [date,setDate]=useState(lagosToday);const [activityType,setActivityType]=useState<'prompt'|'challenge'>('prompt');
 const [contentId,setContentId]=useState('');const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');const [message,setMessage]=useState('');
 const refresh=useCallback(async()=>{const next=await authenticatedFetch<Data>('/api/daily-engagement/admin',null,'GET');setData(next);},[]);
 useEffect(()=>{let alive=true;void refresh().catch(e=>{if(alive)setError(e instanceof Error?e.message:'Could not load calendar')}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[refresh]);
 const candidates=activityType==='prompt'?data.prompts.filter(p=>p.status==='approved'&&p.prompt_date===date):data.challenges.filter(c=>c.scope==='national'&&['scheduled','active'].includes(c.status)&&new Date(c.starts_at).toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'})<=date&&new Date(c.ends_at).toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'})>=date);
 const selectedContentId=candidates.some(item=>item.id===contentId)?contentId:(candidates[0]?.id??'');
 const save=async()=>{if(!selectedContentId||busy)return;setBusy(true);setError('');setMessage('');try{await authenticatedFetch('/api/daily-engagement/admin',{action:'schedule',date,activityType,contentId:selectedContentId});await refresh();setMessage(activityType==='prompt'?'Daily Prompt scheduled for this date.':'Daily Challenge scheduled for this date.')}catch(e){setError(e instanceof Error?e.message:'Could not save schedule')}finally{setBusy(false)}};
 const cancel=async(slot:Slot)=>{if(busy)return;setBusy(true);setError('');setMessage('');try{await authenticatedFetch('/api/daily-engagement/admin',{action:'cancel',date:slot.engagement_date});await refresh();setMessage('Schedule cancelled. No featured activity will appear on that date.')}catch(e){setError(e instanceof Error?e.message:'Could not cancel schedule')}finally{setBusy(false)}};
 const titleFor=(slot:Slot)=>slot.activity_type==='prompt'?data.prompts.find(p=>p.id===slot.prompt_id)?.question??'Prompt':data.challenges.find(c=>c.id===slot.challenge_id)?.title??'Challenge';
 const sorted=useMemo(()=>data.schedule.slice().sort((a,b)=>a.engagement_date.localeCompare(b.engagement_date)),[data.schedule]);
 return <main className="mx-auto max-w-5xl p-4 sm:p-8 pb-24 space-y-6">
  <Link href="/admin/daily-prompts" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/> Daily Prompts</Link>
  <header className="space-y-2"><div className="flex items-center gap-3"><CalendarDays className="h-6 w-6 text-primary"/><h1 className="text-2xl font-bold font-yrdly-display">Daily Engagement Calendar</h1></div><p className="text-sm text-muted-foreground">Choose exactly one featured activity for each Nigeria-local date. Create and approve content in its existing admin area first, then schedule it here.</p><div className="flex flex-wrap gap-2 text-sm"><Link className="underline" href="/admin/daily-prompts">Manage prompts</Link><Link className="underline" href="/admin/daily-challenges">Manage challenges</Link></div></header>
  <section className="rounded-3xl border bg-card p-5 sm:p-6 space-y-4">
   <h2 className="font-semibold">Schedule a day</h2>
   <div className="grid gap-4 sm:grid-cols-3">
    <label className="text-sm space-y-2">Nigeria-local date<input type="date" value={date} onChange={e=>setDate(e.target.value)} className="block w-full rounded-xl border bg-background px-3 py-3 text-foreground"/></label>
    <label className="text-sm space-y-2">Featured activity<select value={activityType} onChange={e=>setActivityType(e.target.value as 'prompt'|'challenge')} className="block w-full rounded-xl border bg-background px-3 py-3 text-foreground"><option value="prompt">Daily Prompt</option><option value="challenge">Daily Challenge</option></select></label>
    <label className="text-sm space-y-2">Approved content<select value={selectedContentId} onChange={e=>setContentId(e.target.value)} className="block w-full rounded-xl border bg-background px-3 py-3 text-foreground"><option value="">Select content</option>{candidates.map(item=><option key={item.id} value={item.id}>{activityType==='prompt'?(item as Prompt).question:(item as Challenge).title}</option>)}</select></label>
   </div>
   {candidates.length===0&&<p className="text-sm text-amber-600">{activityType==='prompt'?'No approved prompt exists for this exact date. Create and approve one in Manage prompts.':'No nationwide scheduled/active challenge covers this date. Create and approve a nationwide challenge in Manage challenges.'}</p>}
   <button disabled={busy||!selectedContentId||!date} onClick={()=>void save()} className="min-h-11 rounded-full bg-primary px-5 py-2 font-semibold text-primary-foreground disabled:opacity-40">{busy?'Saving…':'Save daily activity'}</button>
   <p className="text-xs text-muted-foreground">Saving replaces the selected activity for future dates. Once a Nigeria-local day begins, its activity choice is locked; admins can still cancel that day as an emergency stop. Only the selected activity is shown as the featured card.</p>
  </section>
  {error&&<p role="alert" className="rounded-xl border border-red-500/30 p-3 text-sm text-red-500">{error}</p>}
  {message&&<p role="status" className="text-sm text-primary">{message}</p>}
  <section className="space-y-3"><div className="flex items-center justify-between"><h2 className="font-semibold">Scheduled days</h2><span className="text-xs text-muted-foreground">Africa/Lagos</span></div>
   {loading?<p className="text-sm text-muted-foreground">Loading calendar…</p>:sorted.length===0?<p className="rounded-2xl border p-5 text-sm text-muted-foreground">No dates scheduled yet.</p>:sorted.map(slot=><article key={slot.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex items-start gap-3"><div className="mt-1 rounded-xl border p-2">{slot.status==='scheduled'?<CheckCircle2 className="h-4 w-4 text-primary"/>:<XCircle className="h-4 w-4 text-muted-foreground"/>}</div><div><p className="text-xs font-semibold text-muted-foreground">{slot.engagement_date} · {slot.activity_type==='prompt'?'DAILY PROMPT':'DAILY CHALLENGE'} · {slot.status.toUpperCase()}</p><p className="mt-1 font-medium">{titleFor(slot)}</p></div></div>
    {slot.status==='scheduled'&&<button disabled={busy} onClick={()=>void cancel(slot)} className="min-h-10 rounded-full border px-4 text-sm font-semibold disabled:opacity-40">Cancel day</button>}
   </article>)}
  </section>
 </main>;
}
