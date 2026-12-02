"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Trophy, Users, Sparkles } from 'lucide-react';
type Challenge = { id:string; title:string; prompt:string; category:string; format:string };
export default function DailyChallengesCard() {
 const [items,setItems]=useState<Challenge[]>([]);
 useEffect(()=>{let active=true;fetch('/api/daily-challenges',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(active)setItems(d?.challenges||[])}).catch(()=>{});return()=>{active=false}},[]);
 if(!items.length)return <Link href="/challenges" className="mx-4 my-3 flex min-h-12 items-center justify-between rounded-2xl border bg-card px-4 text-sm font-semibold">Explore Daily Challenges <ArrowRight className="h-4 w-4 text-muted-foreground"/></Link>;const c=items[0];
 return <section aria-label="YRDLY community challenges" className="rounded-3xl border border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card p-4 sm:p-5 space-y-3">
 <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-xs font-bold tracking-wide text-primary"><Sparkles className="h-4 w-4"/> YRDLY CHALLENGES</div><Link href="/challenges" className="text-xs font-semibold text-muted-foreground">Explore all</Link></div>
 <div className="flex items-center gap-2 text-xs text-muted-foreground capitalize"><Trophy className="h-4 w-4 text-primary"/>{c.category} · {c.format}</div><h2 className="text-lg sm:text-xl font-bold leading-snug font-yrdly-display">{c.title}</h2><p className="text-sm text-muted-foreground line-clamp-2">{c.prompt}</p>
 <div className="flex items-center justify-between gap-3"><span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Users className="h-4 w-4"/>Join the community</span><Link href={'/challenges/'+c.id} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary text-primary-foreground px-4 py-2 text-sm font-bold">Join challenge <ArrowRight className="h-4 w-4"/></Link></div></section>;
}