import {NextRequest,NextResponse} from 'next/server';
import {getAuthenticatedUser} from '@/lib/supabase/supabase-server';
import {supabaseAdmin} from '@/lib/supabase/supabase-admin';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
 const {data:{user},error}=await getAuthenticatedUser(request);
 if(error||!user)return NextResponse.json({error:'Unauthorized'},{status:401});
 const {data:profile}=await supabaseAdmin.from('users').select('is_admin').eq('id',user.id).maybeSingle();
 if(profile?.is_admin!==true)return NextResponse.json({error:'Forbidden'},{status:403});
 const since=new Date(Date.now()-30*86400000).toISOString();const sevenDays=new Date(Date.now()-7*86400000).toISOString();
 const {data:challenges,error:challengeError}=await supabaseAdmin.from('daily_challenges')
  .select('id,title,category,format,status,starts_at,ends_at').gte('created_at',since).order('created_at',{ascending:false}).limit(100);
 if(challengeError)return NextResponse.json({error:'Analytics unavailable'},{status:503});
 const ids=(challenges||[]).map(c=>c.id);
 if(!ids.length)return NextResponse.json({period_days:30,summary:{challenges:0,views:0,participants:0,submissions:0,comments:0,likes:0,shares:0,conversion_rate:0,share_rate:0,returning_participants_7d:0,reward_spend_kobo:0,reward_fulfilment_rate:0,cost_per_participant_kobo:0},challenges:[]});
 const [eventsResult,postsResult,rewardsResult,winnersResult]=await Promise.all([
  supabaseAdmin.from('daily_challenge_events').select('challenge_id,user_id,event_type,created_at').in('challenge_id',ids).gte('created_at',since).limit(20000),
  supabaseAdmin.from('posts').select('id,user_id,daily_challenge_id,comment_count,liked_by').in('daily_challenge_id',ids).eq('moderation_status','approved').eq('visibility','public').limit(20000),
  supabaseAdmin.from('daily_challenge_rewards').select('challenge_id,value_kobo,budget_kobo,status,winner_count').in('challenge_id',ids),
  supabaseAdmin.from('daily_challenge_winners').select('challenge_id,delivery_status,selected_at,delivered_at').in('challenge_id',ids),
 ]);
 if(eventsResult.error||postsResult.error||rewardsResult.error||winnersResult.error)return NextResponse.json({error:'Analytics unavailable'},{status:503});
 const events=eventsResult.data||[];const posts=postsResult.data||[];const rewards=rewardsResult.data||[];const winners=winnersResult.data||[];
 const per=(id:string)=>{
  const e=events.filter(x=>x.challenge_id===id);const p=posts.filter(x=>x.daily_challenge_id===id);
  const viewers=new Set(e.filter(x=>x.event_type==='challenge_viewed'&&x.user_id).map(x=>x.user_id));
  const participants=new Set(p.map(x=>x.user_id));
  const shares=e.filter(x=>x.event_type==='challenge_shared').length;
  const comments=p.reduce((n,x)=>n+(Number(x.comment_count)||0),0);
  const likes=p.reduce((n,x)=>n+(Array.isArray(x.liked_by)?x.liked_by.length:0),0);
  const reward=rewards.find(x=>x.challenge_id===id);const win=winners.filter(x=>x.challenge_id===id);
  const delivered=win.filter(x=>x.delivery_status==='delivered').length;
  const spend=(reward?.value_kobo||0)*delivered;
  return {views:viewers.size,view_events:e.filter(x=>x.event_type==='challenge_viewed').length,participants:participants.size,
   submissions:p.length,comments,likes,shares,conversion_rate:viewers.size?Math.round(participants.size/viewers.size*1000)/10:0,
   share_rate:viewers.size?Math.round(shares/viewers.size*1000)/10:0,
   reward_spend_kobo:spend,reward_fulfilment_rate:win.length?Math.round(delivered/win.length*1000)/10:null,
   avg_fulfillment_hours:win.filter(w=>w.delivery_status==='delivered'&&w.delivered_at).length?Math.round(win.filter(w=>w.delivery_status==='delivered'&&w.delivered_at).reduce((sum,w)=>sum+(Date.parse(w.delivered_at)-Date.parse(w.selected_at))/3600000,0)/delivered*10)/10:null,
   reward_status:reward?.status||null};
 };
 const rows=(challenges||[]).map(c=>({...c,...per(c.id)}));
 const uniqueViewers=new Set(events.filter(x=>x.event_type==='challenge_viewed'&&x.user_id).map(x=>x.user_id));
 const uniqueParticipants=new Set(posts.map(x=>x.user_id));
 const seven=events.filter(x=>x.created_at>=sevenDays&&x.user_id&&['challenge_viewed','challenge_submission_created','challenge_shared'].includes(x.event_type));
 const userDays=new Map<string,Set<string>>();for(const e of seven){const days=userDays.get(e.user_id)||new Set<string>();days.add(new Date(e.created_at).toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'}));userDays.set(e.user_id,days)}
 const participantIds=new Set(posts.map(post=>post.user_id));
 const returning=Array.from(userDays.entries()).filter(([userId,days])=>participantIds.has(userId)&&days.size>=2).length;
 const comments=posts.reduce((n,x)=>n+(Number(x.comment_count)||0),0);
 const likes=posts.reduce((n,x)=>n+(Array.isArray(x.liked_by)?x.liked_by.length:0),0);
 const shares=events.filter(x=>x.event_type==='challenge_shared').length;
 const delivered=winners.filter(x=>x.delivery_status==='delivered').length;
 const fulfilledWinners=winners.filter(w=>w.delivery_status==='delivered'&&w.delivered_at);
 const avgFulfillment=fulfilledWinners.length?Math.round(fulfilledWinners.reduce((sum,w)=>sum+(Date.parse(w.delivered_at)-Date.parse(w.selected_at))/3600000,0)/fulfilledWinners.length*10)/10:null;
 const spend=rewards.reduce((n,r)=>n+(r.value_kobo||0)*winners.filter(w=>w.challenge_id===r.challenge_id&&w.delivery_status==='delivered').length,0);
 return NextResponse.json({period_days:30,summary:{challenges:rows.length,views:uniqueViewers.size,participants:uniqueParticipants.size,submissions:posts.length,comments,likes,shares,
  conversion_rate:uniqueViewers.size?Math.round(uniqueParticipants.size/uniqueViewers.size*1000)/10:0,
  share_rate:uniqueViewers.size?Math.round(shares/uniqueViewers.size*1000)/10:0,returning_participants_7d:returning,
  reward_spend_kobo:spend,reward_fulfilment_rate:winners.length?Math.round(delivered/winners.length*1000)/10:null,
  avg_fulfillment_hours:avgFulfillment,cost_per_participant_kobo:uniqueParticipants.size?Math.round(spend/uniqueParticipants.size):0},challenges:rows});
}
