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
import { ArrowLeft, Clock, Mail, Phone, CheckCircle, AlertTriangle, Loader2, Trash2, Eye, EyeOff } from 'lucide-react';
import { maskContact } from '@/lib/shared/mask-contact';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

interface DeletionRequest {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
  delete_requested_at: string | null;
  deletion_status: 'pending' | 'blocked' | 'processing' | 'failed';
  retention_reason: string | null;
}

export default function AdminDeletionRequestsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [requests, setRequests] = useState<DeletionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const fetchRequests = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      const { data, error } = await supabase.functions.invoke('process-account-deletion', {
        body: { action: 'list' },
      });
      if (error) throw error;
      setRequests(data?.requests || []);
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

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  const handleFinalize = async (requestId: string) => {
    setProcessingId(requestId);
    try {
      const { data, error } = await supabase.functions.invoke('process-account-deletion', {
        body: { action: 'finalize', user_id: requestId },
      });
      if (error) {
        let message = error.message || 'Account erasure failed.';
        try {
          const payload = await (error as any).context?.json?.();
          if (payload?.error) message = payload.error;
        } catch {}
        throw new Error(message);
      }
      toast({
        title: 'Account erased',
        description: 'Authentication access was removed and non-retained personal data was erased or anonymised.',
      });
      await fetchRequests();
    } catch (error: any) {
      toast({
        title: 'Deletion could not be completed',
        description: error.message || 'The request remains pending for review.',
        variant: 'destructive',
      });
      await fetchRequests();
    } finally {
      setProcessingId(null);
    }
  };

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
            Contact the requester if clarification is required. Users are suspended immediately after requesting deletion. Run the erasure check only after confirming any business ownership, active payments, bookings, payouts or legal holds have been resolved. A blocked case remains in this queue.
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
                        <Badge variant="outline" className={req.deletion_status === 'blocked' ? 'text-rose-500 border-rose-500/30 bg-rose-500/10' : 'text-amber-500 border-amber-500/30 bg-amber-500/10'}>{req.deletion_status === 'blocked' ? 'Retention hold' : req.deletion_status === 'failed' ? 'Retry required' : req.deletion_status === 'processing' ? 'Processing' : 'Pending deletion'}</Badge>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-[var(--yrdly-label)]">
                        <span className="break-all">{(req.email || req.phone) ? (revealed[req.id] ? (req.email || req.phone) : maskContact(req.email || req.phone)) : 'No contact info'}</span>
                        {(req.email || req.phone) && (
                          <button type="button" onClick={() => setRevealed(prev => ({ ...prev, [req.id]: !prev[req.id] }))} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 font-semibold text-primary" aria-label={revealed[req.id] ? 'Hide contact details' : 'Show contact details'}>
                            {revealed[req.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{revealed[req.id] ? 'Hide' : 'Show'}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-xs text-[var(--yrdly-label)] pt-1">
                        <Clock className="h-3 w-3" />
                        <span>Requested {new Date(req.delete_requested_at || req.created_at).toLocaleString()}</span>
                      </div>
                      {req.retention_reason && <p className="max-w-xl text-xs text-rose-400">{req.retention_reason}</p>}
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
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" size="sm" disabled={processingId === req.id}>
                          {processingId === req.id ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Trash2 className="h-4 w-4 mr-1" />}
                          Erase account
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="border border-[var(--yrdly-glass-border)] bg-[var(--yrdly-dark)] text-foreground">
                        <AlertDialogHeader>
                          <AlertDialogTitle className="font-yrdly-display">Permanently erase this account?</AlertDialogTitle>
                          <AlertDialogDescription className="text-[var(--yrdly-label)]">
                            This disables authentication, revokes active sessions, removes account-owned media and redacts personal profile/content data. Required financial, safety, ticketing and audit records remain linked to a pseudonymous Deleted User record. If an unresolved business or payment hold exists, the operation stops and the request remains queued.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel className="border-[var(--yrdly-glass-border)] bg-background/50">Cancel</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleFinalize(req.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                            Permanently erase
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 text-sm text-[var(--yrdly-label)]">
            <p className="font-semibold text-foreground">Completion requires verified erasure</p>
            <p className="mt-1">The server-side erasure operation checks financial and business holds, removes account-owned Storage objects through the Storage API, redacts personal profile and authored content, revokes sessions, and disables the Auth identity while retaining a pseudonymous tombstone for required financial references. Do not manually clear <code>delete_requested</code> to dismiss a request.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
