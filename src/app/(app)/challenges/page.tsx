"use client";
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {ArrowLeft} from 'lucide-react';

type Challenge={id:string;title:string;prompt:string;category:string;format:string;starts_at:string;ends_at:string;status:string};
type Section='active'|'upcoming'|'archive';
async function load(url:string){const response=await fetch(url,{cache:'no-store'});const data=await response.json();if(!response.ok)throw new Error(data.error||'Unable to load challenges');return data}

export default function ChallengesPage(){
 const [items,setItems]=useState<Challenge[]>([]);const [upcoming,setUpcoming]=useState<Challenge[]>([]);const [archive,setArchive]=useState<Challenge[]>([]);
 const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [sort,setSort]=useState<'newest'|'trending'>('newest');const [retry,setRetry]=useState(0);
 const [pages,setPages]=useState<Record<Section,number>>({active:1,upcoming:1,archive:1});
 const [more,setMore]=useState<Record<Section,boolean>>({active:false,upcoming:false,archive:false});
 const [loadingMore,setLoadingMore]=useState<Section|null>(null);const [moreError,setMoreError]=useState('');
 useEffect(()=>{
  let active=true;setLoading(true);setError('');
  Promise.all([load('/api/daily-challenges?sort='+sort+'&page=1'),load('/api/daily-challenges?status=upcoming&page=1'),load('/api/daily-challenges?status=archive&page=1')])
   .then(([a,u,b])=>{if(active){setItems(a.challenges||[]);setUpcoming(u.challenges||[]);setArchive(b.challenges||[]);setMore({active:!!a.has_more,upcoming:!!u.has_more,archive:!!b.has_more});setPages({active:1,upcoming:1,archive:1})}})
   .catch(e=>{if(active)setError(e instanceof Error?e.message:'Could not load challenges.')})
   .finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[sort,retry]);
 const loadMore=async(section:Section)=>{
  if(loadingMore)return;setLoadingMore(section);setMoreError('');
  try{
   const page=pages[section]+1;
   const url=section==='active'?'/api/daily-challenges?sort='+sort+'&page='+page:section==='upcoming'?'/api/daily-challenges?status=upcoming&page='+page:'/api/daily-challenges?status=archive&page='+page;
   const data=await load(url);const rows:Challenge[]=data.challenges||[];
   if(section==='active')setItems(prev=>[...prev,...rows]);else if(section==='upcoming')setUpcoming(prev=>[...prev,...rows]);else setArchive(prev=>[...prev,...rows]);
   setPages(prev=>({...prev,[section]:page}));setMore(prev=>({...prev,[section]:!!data.has_more}));
  }catch(e){setMoreError(e instanceof Error?e.message:'Could not load more challenges.')}finally{setLoadingMore(null)}
 };
 const moreButton=(section:Section)=><button disabled={loadingMore!==null} onClick={()=>void loadMore(section)} className="min-h-10 rounded-full border px-4 text-sm font-semibold disabled:opacity-50">{loadingMore===section?'Loading…':'Load more'}</button>;
 return <main className="mx-auto max-w-3xl p-4 sm:p-7 pb-28 space-y-5">
  <Link href="/home" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/>Home</Link>
  <header><p className="text-xs font-bold uppercase tracking-widest text-primary">YRDLY COMMUNITY</p><h1 className="text-2xl font-bold font-yrdly-display">Daily Challenges</h1><p className="mt-1 text-sm text-muted-foreground">Bring your ideas, stories and creativity to the conversation.</p></header>
  <div className="flex gap-2"><button onClick={()=>setSort('newest')} className={'min-h-10 rounded-full px-4 text-sm font-semibold '+(sort==='newest'?'bg-primary text-primary-foreground':'border')}>Newest</button><button onClick={()=>setSort('trending')} className={'min-h-10 rounded-full px-4 text-sm font-semibold '+(sort==='trending'?'bg-primary text-primary-foreground':'border')}>Trending</button></div>
  {loading?<p className="text-sm text-muted-foreground">Loading challenges…</p>:error?<div role="alert" className="rounded-2xl border p-5 space-y-3"><p className="text-sm text-muted-foreground">{error} Check your connection and try again.</p><button onClick={()=>setRetry(v=>v+1)} className="min-h-11 rounded-full border px-4 text-sm font-semibold">Try again</button></div>:items.length===0?<p className="rounded-2xl border p-5 text-sm text-muted-foreground">No live challenges right now. Check back soon.</p>:<div className="space-y-3">{items.map(c=><Link key={c.id} href={'/challenges/'+c.id} className="block rounded-2xl border bg-card p-4 space-y-2 hover:border-primary/50"><div className="text-xs uppercase font-bold text-primary">{c.category} · {c.format}</div><h2 className="font-bold text-lg">{c.title}</h2><p className="text-sm text-muted-foreground line-clamp-2">{c.prompt}</p><p className="text-xs text-muted-foreground">Closes {new Date(c.ends_at).toLocaleDateString('en-NG',{timeZone:'Africa/Lagos'})}</p></Link>)}{more.active&&moreButton('active')}{moreError&&<p role="alert" className="text-xs text-muted-foreground">{moreError}</p>}</div>}
  {!error&&<><section className="space-y-3 pt-3"><h2 className="font-bold text-lg">Coming up</h2>{upcoming.length===0?<p className="text-sm text-muted-foreground">No scheduled challenges yet.</p>:<>{upcoming.map(c=><Link key={c.id} href={'/challenges/'+c.id} className="block rounded-xl border p-4"><p className="text-xs text-primary capitalize">{c.category} · starts {new Date(c.starts_at).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})} WAT</p><p className="font-semibold mt-1">{c.title}</p></Link>)}{more.upcoming&&moreButton('upcoming')}{moreError&&<p role="alert" className="text-xs text-muted-foreground">{moreError}</p>}</>}</section><section className="space-y-3 pt-3"><h2 className="font-bold text-lg">Past challenges</h2>{archive.length===0?<p className="text-sm text-muted-foreground">Completed challenges will appear here.</p>:<>{archive.map(c=><Link key={c.id} href={'/challenges/'+c.id} className="block rounded-xl border p-4"><p className="text-xs text-muted-foreground capitalize">{c.category} · {c.status}</p><p className="font-semibold mt-1">{c.title}</p></Link>)}{more.archive&&moreButton('archive')}{moreError&&<p role="alert" className="text-xs text-muted-foreground">{moreError}</p>}</>}</section></>}
 </main>
}
