"use client";
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {Award,ChevronRight} from 'lucide-react';
export function DailyChallengeQuote({challengeId}:{challengeId?:string|null}){
 const [title,setTitle]=useState('');
 useEffect(()=>{if(!challengeId){setTitle('');return;}let active=true;
  fetch('/api/daily-challenges?id='+encodeURIComponent(challengeId),{cache:'no-store'})
   .then(r=>r.ok?r.json():null).then(d=>{if(active&&d?.challenge?.id===challengeId)setTitle(d.challenge.title)})
   .catch(()=>{});return()=>{active=false};
 },[challengeId]);
 if(!challengeId||!title)return null;
 return <Link href={'/challenges/'+challengeId} onClick={e=>e.stopPropagation()} className="mx-4 my-2 flex items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3 hover:bg-primary/10">
  <Award className="h-4 w-4 shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block text-[10px] font-bold tracking-wide text-primary">YRDLY CHALLENGE ENTRY</span><span className="block truncate text-xs font-semibold text-foreground">{title}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground"/>
 </Link>;
}
