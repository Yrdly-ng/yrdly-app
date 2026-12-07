// Owned, free QA fixtures only. No provider calls; no production target accepted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { readQaEnv, readOutput, createAdminClient, QA_PREFIX } from './qa-common.mjs';

const { env, projectRef } = await readQaEnv();
const seed = await readOutput(), admin = createAdminClient(env);
const communityId = randomUUID(), requestId = randomUUID();
const results = [], actors = {};
const createdFriendLinks = [];
let moderatorId = null;
let mutualFriendLinks = [];
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const anonymous = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
const ok = result => {
  if (result.error) {
    const message = String(result.error.message || 'database request failed').slice(0, 240);
    throw new Error(`QA database operation failed (${result.error.code || 'unknown'}): ${message}`);
  }
  return result.data;
};
const check = async (name, run) => {
  try {
    await run();
    results.push({ name, passed: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    throw new Error(`${name}: ${error.message}`, { cause: error });
  }
};
const role = (client, userId) => client.rpc('is_community_mod_or_admin', { p_community_id: communityId, p_user_id: userId });

try {
  // Give this run its own moderator identity. Shared QA logins race with
  // concurrent workflows because only the newest active session is accepted.
  const moderatorEmail = `${QA_PREFIX}.moderator.${randomUUID()}@example.test`;
  const moderatorPassword = randomUUID();
  const createdModerator = await admin.auth.admin.createUser({
    email: moderatorEmail,
    password: moderatorPassword,
    email_confirm: true,
    user_metadata: { qa_prefix: QA_PREFIX },
  });
  if (createdModerator.error || !createdModerator.data.user)
    throw new Error(`Could not create isolated QA moderator: ${createdModerator.error?.message || 'missing user'}`);
  moderatorId = createdModerator.data.user.id;
  ok(await admin.from('users').insert({ id: moderatorId, name: 'YRDLY QA Moderator', email: moderatorEmail }));
  const moderatorProfile = await admin.from('users').upsert({
    id: moderatorId,
    email: moderatorEmail,
    name: `${QA_PREFIX} moderator`,
    legal_name: `${QA_PREFIX} moderator`,
    username: `yrdly_qa_mod_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
    profile_completed: true,
    onboarding_status: 'completed',
    tour_completed: true,
    is_admin: false,
    role: 'user',
    updated_at: new Date().toISOString(),
  });
  if (moderatorProfile.error)
    throw new Error(`Could not create isolated QA moderator profile: ${moderatorProfile.error.message}`);
  mutualFriendLinks = [
    { follower_id: moderatorId, following_id: seed.users.non_admin },
    { follower_id: seed.users.non_admin, following_id: moderatorId },
  ];
  const moderatorClient = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
  const moderatorLogin = ok(await moderatorClient.auth.signInWithPassword({ email: moderatorEmail, password: moderatorPassword }));
  assert.equal(moderatorLogin.user.id, moderatorId);
  assert.equal(moderatorLogin.user.user_metadata.qa_prefix, QA_PREFIX);
  actors.buyer = moderatorClient;

  for (const name of ['seller', 'organizer', 'non_admin']) {
    const client = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
    const login = ok(await client.auth.signInWithPassword({ email: env[`QA_${name.toUpperCase()}_EMAIL`], password: env[`QA_${name.toUpperCase()}_PASSWORD`] }));
    assert.equal(login.user.id, seed.users[name]);
    assert.equal(login.user.user_metadata.qa_prefix, QA_PREFIX);
    actors[name] = client;
  }
  ok(await admin.from('communities').insert({ id: communityId, name: `${QA_PREFIX} Role privacy`, slug: `yrdly-qa-roles-${communityId}`, type: 'interest', privacy: 'invite', approval_status: 'approved' }));
  ok(await admin.from('community_memberships').insert([
    { community_id: communityId, user_id: moderatorId, role: 'moderator', status: 'active' },
    { community_id: communityId, user_id: seed.users.seller, role: 'member', status: 'active' },
  ]));
  ok(await admin.from('community_join_requests').insert({ id: requestId, community_id: communityId, user_id: seed.users.organizer, status: 'pending' }));
  await check('anonymous cannot infer a private community moderator', async () => {
    const result = await role(anonymous, moderatorId);
    assert.equal(result.error?.code, '42501');
  });
  await check('member cannot infer another private community moderator', async () => assert.equal(ok(await role(actors.seller, moderatorId)), false));
  await check('moderator can check only their own role', async () => {
    assert.equal(ok(await role(actors.buyer, moderatorId)), true);
    assert.equal(ok(await role(actors.buyer, seed.users.seller)), false);
  });
  await check('active members can read the private roster while pending users cannot', async () => {
    assert.equal(ok(await actors.seller.from('community_memberships').select('id').eq('community_id', communityId)).length, 2);
    assert.equal(ok(await actors.buyer.from('community_memberships').select('id').eq('community_id', communityId)).length, 2);
    assert.equal(ok(await actors.organizer.from('community_memberships').select('id').eq('community_id', communityId)).length, 0);
  });
  await check('ordinary member cannot approve a pending community request', async () => {
    assert.ok((await actors.seller.rpc('approve_community_join_request', { p_community_id: communityId, p_user_id: seed.users.organizer })).error);
    assert.equal(ok(await admin.from('community_join_requests').select('status').eq('id', requestId).single()).status, 'pending');
  });
  await check('moderator approval works with trigger RPC grants removed', async () => {
    ok(await actors.buyer.rpc('approve_community_join_request', { p_community_id: communityId, p_user_id: seed.users.organizer }));
    assert.equal(ok(await admin.from('community_memberships').select('role').eq('community_id', communityId).eq('user_id', seed.users.organizer).single()).role, 'member');
    assert.equal(ok(await admin.from('communities').select('member_count').eq('id', communityId).single()).member_count, 3);
  });
  await check('moderator invitation and recipient acceptance preserve authorization', async () => {
    const nonMutualInvite = await actors.buyer.rpc('community_action', {
      p_community_id: communityId,
      p_action: 'invite',
      p_data: { userId: seed.users.organizer },
    });
    assert.ok(nonMutualInvite.error, 'non-mutual users must not receive community invitations');
    for (const link of mutualFriendLinks) {
      const existing = ok(await admin.from('followers').select('id')
        .eq('follower_id', link.follower_id).eq('following_id', link.following_id).maybeSingle());
      if (!existing) {
        ok(await admin.from('followers').insert(link));
        createdFriendLinks.push(link);
      }
    }
    ok(await actors.buyer.rpc('community_action', {
      p_community_id: communityId,
      p_action: 'invite',
      p_data: { userId: seed.users.non_admin },
    }));
    assert.ok((await actors.seller.rpc('accept_community_invite', { p_community_id: communityId })).error);
    ok(await actors.non_admin.rpc('accept_community_invite', { p_community_id: communityId }));
    assert.equal(ok(await admin.from('community_memberships').select('role').eq('community_id', communityId).eq('user_id', seed.users.non_admin).single()).role, 'member');
    assert.equal(ok(await admin.from('communities').select('member_count').eq('id', communityId).single()).member_count, 4);
  });
  await check('members cannot self-promote through legacy membership updates', async () => {
    const update = await actors.seller.from('community_memberships').update({ role: 'admin' })
      .eq('community_id', communityId).eq('user_id', seed.users.seller);
    assert.ok(update.error, 'self-promotion must be rejected by the guarded community action');
    const membership = ok(await admin.from('community_memberships').select('role,status')
      .eq('community_id', communityId).eq('user_id', seed.users.seller).single());
    assert.equal(membership.role, 'member');
    assert.equal(membership.status, 'active');
  });
  await check('members leave through the guarded community action', async () => {
    ok(await actors.non_admin.rpc('community_action', {
      p_community_id: communityId,
      p_action: 'leave',
      p_data: {},
    }));
    const membership = ok(await admin.from('community_memberships').select('status')
      .eq('community_id', communityId).eq('user_id', seed.users.non_admin).maybeSingle());
    assert.equal(membership?.status, 'left');
  });
  await check('anonymous community approval and invitation mutations are denied', async () => {
    for (const [name, args] of [['accept_community_invite', { p_community_id: communityId }], ['approve_community_join_request', { p_community_id: communityId, p_user_id: seed.users.seller }], ['community_toggle_post_like', { p_post_id: randomUUID(), p_user_id: seed.users.seller, p_action: 'like' }]]) {
      assert.equal((await anonymous.rpc(name, args)).error?.code, '42501');
    }
  });
} catch (error) {
  results.push({ name: 'community regression completed', passed: false, reason: error.message.replace(/https?:\/\/\S+/g, '[URL]') });
  console.error('Community regression failed; credential details withheld.');
} finally {
  for (const { follower_id, following_id } of createdFriendLinks) {
    const result = await admin.from('followers').delete().eq('follower_id', follower_id).eq('following_id', following_id);
    if (result.error) results.push({ name: 'cleanup QA mutual-friend fixture', passed: false, reason: result.error.code });
  }
  for (const [table, column, id] of [['community_invites', 'community_id', communityId], ['community_join_requests', 'id', requestId], ['community_memberships', 'community_id', communityId], ['communities', 'id', communityId]]) {
    const result = await admin.from(table).delete().eq(column, id);
    if (result.error) results.push({ name: `cleanup ${table}`, passed: false, reason: result.error.code });
  }
  for (const client of Object.values(actors)) await client.auth.signOut({ scope: 'local' }).catch(() => {});
  if (moderatorId) {
    const profileDeleted = await admin.from('users').delete().eq('id', moderatorId);
    if (profileDeleted.error) results.push({ name: 'cleanup isolated QA moderator profile', passed: false, reason: profileDeleted.error.code || 'delete_failed' });
    const deleted = await admin.auth.admin.deleteUser(moderatorId);
    if (deleted.error) results.push({ name: 'cleanup isolated QA moderator', passed: false, reason: deleted.error.code || 'delete_failed' });
  }
  await mkdir('.qa-artifacts', { recursive: true });
  await writeFile('.qa-artifacts/community-privileges-regression.json', JSON.stringify({ projectRef, checkedAt: new Date().toISOString(), fixtures: { communityId, requestId }, results }, null, 2), { mode: 0o600 });
}
const failed = results.filter(result => !result.passed);
console.log(`Community privileges: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exitCode = 1;
