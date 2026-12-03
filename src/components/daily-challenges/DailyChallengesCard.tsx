"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Clock3, Flame, Gift, MoreHorizontal, Users } from 'lucide-react';

type Reward = {
  reward_type: string;
  network?: string | null;
  data_size_mb?: number | null;
  value_kobo?: number | null;
  winner_count: number;
  terms?: string | null;
};
type Challenge = {
  id: string;
  slug?: string | null;
  title: string;
  prompt: string;
  starts_at: string;
  ends_at: string;
  status: string;
  participant_count: number;
  reward?: Reward | null;
};

function countdown(startsAt: string, endsAt: string, now: number) {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  const target = now < start ? start : end;
  const remaining = Math.max(0, target - now);
  if (remaining === 0) return now < start ? 'Starting soon' : 'Challenge ended';
  const totalMinutes = Math.floor(remaining / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const value = days > 0 ? `${days}d ${hours}h ${minutes}m` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  return now < start ? `Starts in ${value}` : `${value} left`;
}

function rewardCopy(reward?: Reward | null) {
  if (!reward) return { amount: 'No reward announced', detail: 'Join the community challenge' };
  const winners = Math.max(1, Number(reward.winner_count) || 1);
  if (reward.reward_type === 'data') {
    return { amount: `${Number(reward.data_size_mb || 0).toLocaleString('en-NG')} MB`, detail: `Data for ${winners} winner${winners === 1 ? '' : 's'} each` };
  }
  const amount = `₦${(Number(reward.value_kobo || 0) / 100).toLocaleString('en-NG')}`;
  const label = reward.reward_type === 'cash' ? 'cash' : 'airtime';
  return { amount, detail: `${label[0].toUpperCase() + label.slice(1)} for ${winners} winner${winners === 1 ? '' : 's'} each` };
}

function challengeHashtag(challenge: Challenge) {
  const source = (challenge.slug || challenge.title).replace(/[^a-zA-Z0-9 -]/g, '').trim();
  const words = source.split(/[-\\s]+/).filter(Boolean);
  return '#' + words.map(word => word[0].toUpperCase() + word.slice(1)).join('');
}

export default function DailyChallengesCard() {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/daily-challenges', { cache: 'no-store' });
        if (!response.ok) throw new Error('Challenges unavailable');
        const list = await response.json();
        const first = list?.challenges?.[0];
        if (!first) {
          if (active) setChallenge(null);
          return;
        }
        const detailResponse = await fetch('/api/daily-challenges?id=' + encodeURIComponent(first.id), { cache: 'no-store' });
        if (!detailResponse.ok) throw new Error('Challenge details unavailable');
        const detail = await detailResponse.json();
        if (active) setChallenge({ ...detail.challenge, participant_count: Number(detail.challenge?.participant_count || 0) });
      } catch {
        if (active) setChallenge(null);
      }
    };
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const reward = useMemo(() => rewardCopy(challenge?.reward), [challenge?.reward]);
  if (!challenge) {
    return <Link href="/challenges" className="mx-4 my-3 flex min-h-12 items-center justify-between rounded-2xl border bg-card px-4 text-sm font-semibold">Explore Daily Challenges <span aria-hidden>→</span></Link>;
  }

  const isUpcoming = Date.parse(challenge.starts_at) > now;
  const timerLabel = countdown(challenge.starts_at, challenge.ends_at, now);
  const open = challenge.status === 'active' && !isUpcoming && Date.parse(challenge.ends_at) > now;
  const entriesHref = `/challenges/${challenge.id}#entries`;

  return (
    <section aria-label="YRDLY Daily Challenge" className="mx-3 my-4 overflow-hidden rounded-[30px] border-2 border-[#9bd7bd] bg-[#1d1d1d] text-white shadow-sm sm:mx-4">
      <div className="flex min-h-[190px] items-center justify-between gap-3 bg-[#07583f] px-5 py-5 sm:px-7 sm:py-6">
        <div className="min-w-0 flex-1">
          <div className="mb-7 flex items-center gap-3">
            <Flame className="h-8 w-8 shrink-0 text-[#f7cf70]" strokeWidth={2.2} />
            <span className="text-base font-extrabold tracking-wide sm:text-xl">YRDLY DAILY CHALLENGE</span>
          </div>
          <p className="text-base text-[#c5e3d7] sm:text-lg">Today's reward</p>
          <p className="mt-1 text-4xl font-black leading-tight tracking-tight sm:text-5xl">{reward.amount}</p>
          <p className="mt-2 text-sm text-[#c5e3d7] sm:text-lg">{reward.detail}</p>
        </div>
        <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-full bg-[#176b51] text-6xl sm:h-36 sm:w-36 sm:text-7xl" aria-hidden>
          🎁
        </div>
        <Link href="/challenges" aria-label="More Daily Challenges" className="absolute sr-only">More challenges</Link>
      </div>

      <div className="space-y-5 px-5 py-6 sm:px-7 sm:py-7">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-extrabold leading-tight sm:text-2xl">{challenge.title}</h2>
          <Link href="/challenges" aria-label="Explore all challenges" className="shrink-0 rounded-full p-1 text-white/80 hover:bg-white/10">
            <MoreHorizontal className="h-6 w-6" />
          </Link>
        </div>
        <p className="whitespace-pre-wrap text-base leading-relaxed text-white/90 sm:text-lg">{challenge.prompt}</p>
        <p className="break-words text-base font-bold text-[#27a77e] sm:text-lg">{challengeHashtag(challenge)}</p>

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-semibold">
          <span className="inline-flex items-center gap-2 text-white/65">
            <Users className="h-5 w-5" />
            {challenge.participant_count.toLocaleString('en-NG')} {challenge.participant_count === 1 ? 'participant' : 'participants'}
          </span>
          <span className={`inline-flex items-center gap-2 ${open || isUpcoming ? 'text-[#f07835]' : 'text-white/45'}`}>
            <Clock3 className="h-5 w-5" />
            {timerLabel}
          </span>
        </div>

        <Link href={`/challenges/${challenge.id}`} className="flex min-h-14 w-full items-center justify-center rounded-full bg-white px-5 py-3 text-center text-base font-extrabold text-[#171717] transition hover:bg-white/90 sm:text-lg">
          {open ? "Join today's challenge" : isUpcoming ? 'View upcoming challenge' : 'View challenge'}
        </Link>
        <Link href={entriesHref} className="block min-h-10 pt-1 text-center text-base font-bold text-white hover:text-white/75 sm:text-lg">
          View challenge entries
        </Link>
      </div>
    </section>
  );
}
