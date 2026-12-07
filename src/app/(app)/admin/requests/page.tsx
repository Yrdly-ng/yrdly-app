"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-supabase-auth';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/lib/supabase/supabase';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ArrowLeft, Clock, Mail, Phone, CheckCircle, AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';

interface DeletionRequest {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
  delete_requested_at: string | null;
}

export default function AdminDeletionRequestsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const [requests, setRequests] = useState<DeletionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const fetchRequests = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('users')
        .select('id, name, email, phone, avatar_url, created_at, delete_requested_at')
        .eq('delete_requested', true)
        .order('delete_requested_at', { ascending: false, nullsFirst: false });
      if (error) throw error;
      setRequests(data || []);
    } catch (error) {
      console.error('Failed to load account deletion requests:', error);
      toast({
        title: 'Unable to load requests',
        description: 'Please refresh and try again. The request queue has not been changed.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  const handleCompleteDeletion = async (request: DeletionRequest) => {
    const confirmed = window.confirm(
      `Permanently erase the personal profile and user-owned uploads for ${request.name || 'this user'}? Financial, escrow, dispute, ticketing and moderation records may be retained. This action cannot be undone.`
    );
    if (!confirmed) return;
    setProcessingId(request.id);
    try {
      const { data, error } = await supabase.functions.invoke('process-account-deletion', {
        body: { userId: request.id },
      });
      if (error) throw error;
      if (!data?.completed) throw new Error(data?.error || 'The erasure operation did not confirm completion.');
      toast({
        title: 'Account erased',
        description: `Profile erased and ${data.storage_objects_deleted ?? 0} owned uploads removed. Required financial and audit records were retained.`,
      });
      await fetchRequests();
    } catch (error: any) {
      toast({
        title: 'Account erasure failed',
        description: error?.message || 'The request remains pending. Resolve the issue and retry.',
        variant: 'destructive',
      });
    } finally {
      setProcessingId(null);
    }
  };

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  return (
    <div className="container max-w-4xl py-6 space-y-6 font-yrdly-body text-foreground">
      <div className="flex items-center space-x-3">
        <Button aria-label="Back" variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight font-yrdly-display text-foreground">Account Deletion Requests</h1>
          <p className="text-sm text-muted-foreground">Review and track user-submitted erasure requests.</p>
        </div>
        <Badge variant="outline" className="ml-auto">{requests.length} pending</Badge>
      </div>

      <Card className="border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-glass-bg)] backdrop-blur-xl shadow-lg">
        <CardHeader>
          <CardTitle className="text-lg font-medium font-yrdly-display flex items-center gap-2 text-foreground">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            Pending Deletion Queue
          </CardTitle>
          <CardDescription className="text-[var(--yrdly-label)]">
            Contact the requester if clarification is required. Contacting a user or clearing a request flag does not delete their account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map(i => (
                <div key={i} className="flex items-center justify-between py-3 border-b border-[var(--yrdly-glass-border)]">
                  <div className="flex items-center space-x-3">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <div className="space-y-1"><Skeleton className="h-4 w-36" /><Skeleton className="h-3 w-24" /></div>
                  </div>
                  <Skeleton className="h-9 w-24" />
                </div>
              ))}
            </div>
          ) : requests.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <CheckCircle className="h-10 w-10 text-emerald-500 mx-auto" />
              <p className="font-medium font-yrdly-display text-foreground">All caught up!</p>
              <p className="text-sm text-[var(--yrdly-label)]">There are no pending account deletion requests.</p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--yrdly-glass-border)]">
              {requests.map(req => (
                <div key={req.id} className="flex flex-col sm:flex-row sm:items-center justify-between py-4 gap-4">
                  <div className="flex items-start space-x-3 min-w-0">
                    <Avatar>
                      <AvatarImage src={req.avatar_url || undefined} alt={req.name || 'User'} />
                      <AvatarFallback className="bg-primary/20 text-primary font-bold">{req.name ? req.name.charAt(0).toUpperCase() : '?'}</AvatarFallback>
                    </Avatar>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-sm text-foreground">{req.name || 'Unknown User'}</p>
                        <Badge variant="outline" className="text-xs text-amber-500 border-amber-500/30 bg-amber-500/10">Pending deletion</Badge>
                      </div>
                      <p className="text-xs text-[var(--yrdly-label)] break-all">{req.email || req.phone || 'No contact info'}</p>
                      <div className="flex items-center gap-1 text-xs text-[var(--yrdly-label)] pt-1">
                        <Clock className="h-3 w-3" />
                        <span>Requested {new Date(req.delete_requested_at || req.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {req.email && (
                      <Button variant="outline" size="sm" asChild className="border-[var(--yrdly-glass-border)] bg-background/50">
                        <a href={`mailto:${req.email}?subject=Account%20Deletion%20Request%20-%20YRDLY`}><Mail className="h-4 w-4 mr-1.5" />Email</a>
                      </Button>
                    )}
                    {req.phone && (
                      <Button variant="outline" size="sm" asChild className="border-[var(--yrdly-glass-border)] bg-background/50">
                        <a href={`tel:${req.phone}`}><Phone className="h-4 w-4 mr-1.5" />Call</a>
                      </Button>
                    )}
                    <Button variant="destructive" size="sm" disabled={processingId !== null} aria-label={`Erase account for ${req.name || 'user'}`} onClick={() => void handleCompleteDeletion(req)}>
                      {processingId === req.id ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Trash2 className="h-4 w-4 mr-1.5" />}
                      {processingId === req.id ? 'Erasing…' : 'Erase account'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 text-sm text-[var(--yrdly-label)]">
            <p className="font-semibold text-foreground">Completion requires verified erasure</p>
            <p className="mt-1">Use the approved deletion operations procedure to assess required record retention, revoke access, erase non-retained profile/content/media data, and verify the account can no longer authenticate. Keep this request pending until those checks are complete and the approved operator has completed the erasure. Do not manually clear <code>delete_requested</code> to dismiss a request.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
