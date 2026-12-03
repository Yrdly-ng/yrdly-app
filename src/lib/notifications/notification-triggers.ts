import { NotificationService } from './notification-service';
import { supabase } from '../supabase/supabase';

/**
 * Notification Triggers - Automatically create notifications for app events
 * This ensures all user actions generate appropriate notifications
 */

export class NotificationTriggers {
  /**
   * Trigger notification when a friend request is sent
   */
  static async onFriendRequestSent(fromUserId: string, toUserId: string) {
    try {
      // Get sender's name
      const { data: senderData, error } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', fromUserId)
        .single();

      if (error) throw error;
      if (!senderData) throw new Error('Could not load the friend request sender.');

      await NotificationService.createNotification({
        userId: toUserId,
        type: 'friend_request',
        senderId: fromUserId,
        relatedId: fromUserId,
        relatedType: 'user',
        title: 'New Friend Request',
        message: `New friend request from ${senderData.name}`,
        data: { fromUserName: senderData.name }
      });
    } catch (error) {
      console.error('Error creating friend request notification:', error);
      throw error;
    }
  }

  /**
   * Trigger notification when a friend request is accepted
   */
  static async onFriendRequestAccepted(fromUserId: string, toUserId: string) {
    try {
      // Get acceptor's name
      const { data: acceptorData } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', toUserId)
        .single();

      if (acceptorData) {
        await NotificationService.createNotification({
          userId: fromUserId,
          type: 'friend_request_accepted',
          senderId: toUserId,
          relatedId: toUserId,
          relatedType: 'user',
          title: 'Friend Request Accepted',
          message: `${acceptorData.name} accepted your friend request`,
          data: { acceptorName: acceptorData.name }
        });
      }
    } catch (error) {
      console.error('Error creating friend request accepted notification:', error);
    }
  }

  /** Trigger notification when a friend request is declined. */
  static async onFriendRequestDeclined(fromUserId: string, toUserId: string) {
    try {
      const { data: recipient } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', toUserId)
        .maybeSingle();

      await NotificationService.createNotification({
        userId: fromUserId,
        type: 'friend_request_declined',
        senderId: toUserId,
        relatedId: toUserId,
        relatedType: 'user',
        title: 'Friend Request Declined',
        message: `${recipient?.name || 'A user'} declined your friend request`,
        data: { fromUserId: toUserId, fromUserName: recipient?.name },
      });
    } catch (error) {
      console.error('Error creating friend request declined notification:', error);
    }
  }

  static async onNewFollower(followerId: string, followedId: string) {
    try {
      await NotificationService.createNotification({
        userId: followedId,
        type: 'new_follower',
        relatedId: followerId,
        relatedType: 'user',
        title: 'New Follower',
        message: 'You have a new follower.',
      });
    } catch (error) {
      console.error('Error creating new follower notification:', error);
    }
  }

  static async onMessageSent(
    toUserId: string,
    conversationId: string,
    notificationType: 'message' | 'marketplace_message' = 'message'
  ) {
    try {
      await NotificationService.createNotification({
        userId: toUserId,
        type: notificationType,
        relatedId: conversationId,
        relatedType: 'conversation',
        title: 'New Message',
        message: 'You have a new message.',
      });
    } catch (error) {
      console.error('Error creating message notification:', error);
    }
  }

  static async onGroupMessageSent(conversationId: string, senderId: string) {
    try {
      const [{ data: conversation }, { data: members }] = await Promise.all([
        supabase.from("conversations").select("title").eq("id", conversationId).single(),
        supabase.from("conversation_members").select("user_id, muted_until").eq("conversation_id", conversationId).eq("status", "active"),
      ]);
      const title = conversation?.title || "Group chat";
      const now = Date.now();
      await Promise.all(
        (members || [])
          .filter((member) => member.user_id !== senderId)
          .filter((member) => !member.muted_until || new Date(member.muted_until).getTime() <= now)
          .map((member) => NotificationService.createNotification({
            userId: member.user_id, senderId, type: "message", relatedId: conversationId,
            relatedType: "conversation", title, message: `New message in ${title}.`,
          })),
      );
    } catch (error) {
      console.error("Error creating group message notifications:", error);
    }
  }

  static async onGroupMembersAdded(conversationId: string, memberIds: string[], senderId: string) {
    try {
      const { data: conversation } = await supabase.from("conversations").select("title").eq("id", conversationId).single();
      const title = conversation?.title || "a group chat";
      await Promise.all(memberIds.map((userId) => NotificationService.createNotification({
        userId, senderId, type: "group_invite", relatedId: conversationId, relatedType: "conversation",
        title: `Added to ${title}`, message: `You were added to ${title}.`,
      })));
    } catch (error) {
      console.error("Error creating group invitation notifications:", error);
    }
  }

  /**
   * Trigger notification when a post is liked
   */
  static async onPostLiked(postId: string, likerId: string) {
    try {
      // Get post details and owner
      const { data: postData } = await supabase
        .from('posts')
        .select('user_id')
        .eq('id', postId)
        .single();

      if (postData && postData.user_id !== likerId) {
        await NotificationService.createNotification({
          userId: postData.user_id,
          type: 'post_like',
          senderId: likerId,
          relatedId: postId,
          relatedType: 'post',
          title: 'Post activity',
          message: 'Someone liked your post.',
        });
      }
    } catch (error) {
      console.error('Error creating post like notification:', error);
    }
  }

  /**
   * Trigger removal of like actor when a post is unliked
   */
  static async onPostUnliked(postId: string, userId: string) {
    try {
      const { data: post } = await supabase.from('posts').select('user_id').eq('id', postId).single();
      if (!post || post.user_id === userId) return;
      await NotificationService.removeNotificationActor({
        userId: post.user_id,
        type: 'post_like',
        senderId: userId,
        relatedId: postId
      });
    } catch (e) {
      console.error('Error removing like notification actor:', e);
    }
  }

  /** Notify a post owner when another user shares their post link. */
  static async onPostShared(postId: string, sharerId: string) {
    try {
      const { data: post } = await supabase.from('posts').select('user_id').eq('id', postId).maybeSingle();
      if (!post?.user_id || post.user_id === sharerId) return;
      const { data: sharer } = await supabase.from('public_profiles').select('name').eq('id', sharerId).maybeSingle();
      await NotificationService.createNotification({
        userId: post.user_id,
        type: 'post_share',
        senderId: sharerId,
        relatedId: postId,
        relatedType: 'post',
        title: 'Your post was shared',
        message: `${sharer?.name || 'Someone'} shared your post.`,
        data: { postId, sharerName: sharer?.name },
      });
    } catch (error) {
      console.error('Error creating post share notification:', error);
    }
  }

  /**
   * Trigger notification when a post is commented on
   */
  static async onPostCommented(postId: string, commenterId: string) {
    try {
      // Get post details and owner
      const { data: postData } = await supabase
        .from('posts')
        .select('user_id')
        .eq('id', postId)
        .single();

      if (postData && postData.user_id !== commenterId) {
        await NotificationService.createNotification({
          userId: postData.user_id,
          type: 'post_comment',
          senderId: commenterId,
          relatedId: postId,
          relatedType: 'post',
          title: 'Post activity',
          message: 'Someone commented on your post.',
        });
      }
    } catch (error) {
      console.error('Error creating post comment notification:', error);
    }
  }

  /**
   * Trigger notification when someone is interested in a marketplace item
   */
  static async onMarketplaceItemInterest(itemId: string, buyerId: string) {
    try {
      // Get item details and seller
      const { data: itemData } = await supabase
        .from('posts')
        .select('user_id, text, title')
        .eq('id', itemId)
        .eq('category', 'For Sale')
        .single();

      if (itemData && itemData.user_id !== buyerId) {
        // Get buyer's name
        const { data: buyerData } = await supabase
          .from('public_profiles')
          .select('name')
          .eq('id', buyerId)
          .single();

        if (buyerData) {
          await NotificationService.createMarketplaceInterestNotification(
            itemData.user_id,
            buyerId,
            buyerData.name,
            itemId,
            itemData.title || itemData.text
          );
        }
      }
    } catch (error) {
      console.error('Error creating marketplace interest notification:', error);
    }
  }

  /**
   * Trigger notification when a user is mentioned in a post or comment
   */
  static async onUserMentioned(mentionedUserId: string, mentionerId: string, postId: string, content: string) {
    try {
      if (mentionedUserId === mentionerId) return;
      // Get mentioner's name
      const { data: mentionerData } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', mentionerId)
        .single();

      if (mentionerData) {
        await NotificationService.createNotification({
          userId: mentionedUserId,
          type: 'mention',
          senderId: mentionerId,
          relatedId: postId,
          relatedType: 'post',
          title: 'You were mentioned',
          message: `${mentionerData.name} mentioned you in a post`,
          data: { mentionerName: mentionerData.name, postId, content }
        });
      }
    } catch (error) {
      console.error('Error creating mention notification:', error);
    }
  }

  /** Notify users whose @username appears in post or comment content. */
  static async onMentionsInContent(mentionerId: string, postId: string, content: string) {
    const handles = Array.from(new Set(
      Array.from(content.matchAll(/(?:^|\s)@([a-zA-Z0-9_.-]+)/g), (match) => match[1].toLowerCase())
    ));
    if (!handles.length) return;

    try {
      const { data: mentionedUsers, error } = await supabase
        .from('public_profiles')
        .select('id, username')
        .in('username', handles);
      if (error) throw error;

      await Promise.all((mentionedUsers || [])
        .filter((mentionedUser) => mentionedUser.id !== mentionerId)
        .map((mentionedUser) => this.onUserMentioned(mentionedUser.id, mentionerId, postId, content)));
    } catch (error) {
      console.error('Error resolving mentioned users:', error);
    }
  }

  /**
   * Trigger notification when an event is created and users are invited
   */
  static async onEventInvite(eventId: string, inviterId: string, inviteeIds: string[], eventTitle: string) {
    try {
      // Get inviter's name
      const { data: inviterData } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', inviterId)
        .single();

      if (inviterData) {
        // Create notifications for all invitees
        const notificationPromises = inviteeIds.map(inviteeId => 
          NotificationService.createEventInviteNotification(
            inviteeId,
            inviterId,
            inviterData.name,
            eventId,
            eventTitle
          )
        );

        await Promise.all(notificationPromises);
      }
    } catch (error) {
      console.error('Error creating event invite notifications:', error);
    }
  }

  /**
   * Trigger welcome notification for new users
   */
  static async onUserSignup(userId: string, userName: string) {
    try {
      await NotificationService.createWelcomeNotification(userId, userName);
    } catch (error) {
      console.error('Error creating welcome notification:', error);
    }
  }

  /**
   * Trigger notification when a marketplace item is sold
   */
  static async onMarketplaceItemSold(itemId: string, sellerId: string, buyerId: string, itemTitle: string) {
    try {
      // Get buyer's name
      const { data: buyerData } = await supabase
        .from('public_profiles')
        .select('name')
        .eq('id', buyerId)
        .single();

      if (buyerData) {
        await NotificationService.createNotification({
          userId: sellerId,
          type: 'marketplace_item_sold',
          senderId: buyerId,
          relatedId: itemId,
          relatedType: 'marketplace_item',
          title: 'Item Sold!',
          message: `${buyerData.name} purchased "${itemTitle}"`,
          data: { buyerName: buyerData.name, itemId, itemTitle }
        });
      }
    } catch (error) {
      console.error('Error creating marketplace sold notification:', error);
    }
  }

  /**
   * Trigger notification for community updates
   */
  static async onCommunityUpdate(userIds: string[], title: string, message: string, data?: Record<string, any>) {
    try {
      const notificationPromises = userIds.map(userId =>
        NotificationService.createNotification({
          userId,
          type: 'community_update',
          title,
          message,
          data
        })
      );

      await Promise.all(notificationPromises);
    } catch (error) {
      console.error('Error creating community update notifications:', error);
    }
  }

  /**
   * Trigger notification for system announcements
   */
  static async onSystemAnnouncement(userIds: string[], title: string, message: string, data?: Record<string, any>) {
    try {
      const notificationPromises = userIds.map(userId =>
        NotificationService.createNotification({
          userId,
          type: 'system_announcement',
          title,
          message,
          data
        })
      );

      await Promise.all(notificationPromises);
    } catch (error) {
      console.error('Error creating system announcement notifications:', error);
    }
  }

  /**
   * Trigger notification when someone views a user's profile
   * Profile view notifications are disabled.
   */
  static async onProfileView(_viewedUserId: string, _viewerId: string) {
    // Profile view notifications intentionally disabled
  }

  /**
   * Trigger notification when a booking request is created
   */
  static async onBookingRequested(params: {
    bookingId: string;
    customerUserId?: string;
    providerBusinessId?: string;
    providerOwnerId?: string;
    serviceName?: string;
    bookingDate?: string;
    startTime?: string;
    [key: string]: any;
  }) {
    try {
      let targetUserId = params.providerOwnerId;
      if (!targetUserId && params.providerBusinessId) {
        const { data: bus } = await supabase
          .from('businesses')
          .select('user_id')
          .eq('id', params.providerBusinessId)
          .single();
        targetUserId = bus?.user_id;
      }

      if (targetUserId) {
        let customerName = params.customerName;
        if (!customerName && params.customerUserId) {
          const { data: customer } = await supabase
            .from('public_profiles')
            .select('name')
            .eq('id', params.customerUserId)
            .single();
          customerName = customer?.name;
        }

        await NotificationService.createNotification({
          userId: targetUserId,
          type: 'booking_requested',
          senderId: params.customerUserId,
          relatedId: params.bookingId,
          relatedType: 'booking',
          title: 'New Booking Request',
          message: `${customerName || 'A customer'} requested ${params.serviceName || 'a service'}`,
          data: params,
        });
      }
    } catch (error) {
      console.error('Error creating booking_requested notification:', error);
    }
  }

  /**
   * Trigger notification when a booking is confirmed by provider
   */
  static async onBookingConfirmed(params: {
    bookingId: string;
    customerUserId?: string;
    customerId?: string;
    serviceName?: string;
    bookingDate?: string;
    startTime?: string;
    [key: string]: any;
  }) {
    try {
      const recipientId = params.customerUserId || params.customerId;
      if (recipientId) {
        await NotificationService.createNotification({
          userId: recipientId,
          type: 'booking_confirmed',
          relatedId: params.bookingId,
          relatedType: 'booking',
          title: 'Booking Confirmed!',
          message: `Your booking for ${params.serviceName || 'service'} has been confirmed.`,
          data: params,
        });
      }
    } catch (error) {
      console.error('Error creating booking_confirmed notification:', error);
    }
  }

  /**
   * Trigger notification when a booking is cancelled
   */
  static async onBookingCancelled(params: {
    bookingId: string;
    customerUserId?: string;
    providerBusinessId?: string;
    serviceName?: string;
    cancelledByUserId?: string;
    targetUserId?: string;
    reason?: string;
    [key: string]: any;
  }) {
    try {
      let recipientId = params.targetUserId;
      if (!recipientId && params.providerBusinessId) {
        const { data: bus } = await supabase
          .from('businesses')
          .select('user_id')
          .eq('id', params.providerBusinessId)
          .single();

        recipientId = params.cancelledByUserId === params.customerUserId
          ? bus?.user_id
          : params.customerUserId;
      }

      if (recipientId) {
        await NotificationService.createNotification({
          userId: recipientId,
          type: 'booking_cancelled',
          senderId: params.cancelledByUserId,
          relatedId: params.bookingId,
          relatedType: 'booking',
          title: 'Booking Cancelled',
          message: `Booking for ${params.serviceName || 'service'} was cancelled.${params.reason ? ` Reason: ${params.reason}` : ''}`,
          data: params,
        });
      }
    } catch (error) {
      console.error('Error creating booking_cancelled notification:', error);
    }
  }

  /**
   * Trigger notification when a customer is marked as no-show
   */
  static async onBookingNoShow(params: {
    bookingId: string;
    customerUserId?: string;
    targetUserId?: string;
    serviceName?: string;
    strikeAdded?: boolean;
    currentStrikeCount?: number;
    [key: string]: any;
  }) {
    try {
      const recipientId = params.targetUserId || params.customerUserId;
      if (recipientId) {
        await NotificationService.createNotification({
          userId: recipientId,
          type: 'booking_no_show',
          relatedId: params.bookingId,
          relatedType: 'booking',
          title: 'Marked as No-Show',
          message: `You were marked as no-show for ${params.serviceName || 'service'}.${params.currentStrikeCount !== undefined ? ` Total strikes: ${params.currentStrikeCount}` : ''}`,
          data: params,
        });
      }
    } catch (error) {
      console.error('Error creating booking_no_show notification:', error);
    }
  }

  /**
   * Trigger notification when provider submits a quote estimate
   */
  static async onQuoteEstimated(params: {
    quoteId: string;
    customerId: string;
    title: string;
    estimatedPrice: number;
  }) {
    try {
      await NotificationService.createNotification({
        userId: params.customerId,
        type: 'quote_estimated',
        relatedId: params.quoteId,
        relatedType: 'quote',
        title: 'New Quote Estimate Received',
        message: `You received an estimate of ₦${params.estimatedPrice.toLocaleString()} for "${params.title}"`,
        data: params,
      });
    } catch (error) {
      console.error('Error creating quote_estimated notification:', error);
    }
  }

  /** Notify the business owner when a customer converts an accepted quote. */
  static async onQuoteConverted(params: {
    quoteId: string;
    businessOwnerId: string;
    customerId: string;
    title: string;
    bookingId: string;
  }) {
    try {
      await NotificationService.createNotification({
        userId: params.businessOwnerId,
        type: 'quote_converted',
        senderId: params.customerId,
        relatedId: params.quoteId,
        relatedType: 'quote',
        title: 'Estimate Accepted',
        message: `A customer accepted your estimate for "${params.title}" and created a booking.`,
        data: params,
      });
    } catch (error) {
      console.error('Error creating quote_converted notification:', error);
    }
  }

  /**
   * Trigger notification when payment succeeds
   */
  static async onPaymentSuccess(params: {
    bookingId: string;
    customerId: string;
    amount: number;
    paymentType: string;
  }) {
    try {
      await NotificationService.createNotification({
        userId: params.customerId,
        type: 'payment_successful',
        relatedId: params.bookingId,
        relatedType: 'booking',
        title: 'Payment Successful',
        message: `Your ${params.paymentType} payment of ₦${params.amount.toLocaleString()} was successfully processed.`,
        data: params,
      });
    } catch (error) {
      console.error('Error creating payment_success notification:', error);
    }
  }

  /**
   * Trigger notification when an appeal is decided
   */
  static async onAppealDecided(params: {
    appealId: string;
    bookingId?: string;
    appellantId: string;
    decision: 'approved' | 'rejected';
    resolutionNote?: string;
  }) {
    try {
      await NotificationService.createNotification({
        userId: params.appellantId,
        type: 'appeal_decided',
        relatedId: params.appealId,
        relatedType: 'appeal',
        title: `Strike Appeal ${params.decision === 'approved' ? 'Approved' : 'Rejected'}`,
        message: `Your strike appeal was ${params.decision}.${params.resolutionNote ? ` Note: ${params.resolutionNote}` : ''}`,
        data: params,
      });
    } catch (error) {
      console.error('Error creating appeal_decided notification:', error);
    }
  }
}
