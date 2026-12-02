import { NextRequest,NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
 const {data:{user},error}=await getAuthenticatedUser(request);
 if(error||!user)return NextResponse.json({error:'Unauthorized'},{status:401});
 const {data,error:lookupError}=await supabaseAdmin.from('daily_challenge_streaks')
  .select('current_streak,longest_streak,last_participation_date').eq('user_id',user.id).maybeSingle();
 if(lookupError)return NextResponse.json({error:'Streak unavailable'},{status:503});
 const current=data?.current_streak??0;const longest=data?.longest_streak??0;
 const badges=[...(longest>=3?['3-day streak']:[]),...(longest>=7?['7-day streak']:[]),...(longest>=30?['30-day streak']:[])];
 return NextResponse.json({current_streak:current,longest_streak:longest,last_participation_date:data?.last_participation_date??null,badges});
}
