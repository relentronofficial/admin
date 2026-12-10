export function resolveNotificationRoute(notification: {
  type: string;
  metadata?: unknown;
}): string {
  // Defensive: JSONB from pg comes back as a parsed object, but historical
  // records stored before the ::jsonb cast may be raw strings.
  let m: Record<string, unknown> = {};
  if (notification.metadata && typeof notification.metadata === "object") {
    m = notification.metadata as Record<string, unknown>;
  } else if (typeof notification.metadata === "string") {
    try { m = JSON.parse(notification.metadata); } catch { /* ignore */ }
  }

  switch (notification.type) {
    case "planner_request":
      return "/planner?tab=requests";
    case "member_pending":
    case "member_joined":
      return m.memberId ? `/members/${m.memberId}` : "/members";

    case "workshop_access_request":
      return m.workshopId ? `/workshops/${m.workshopId}` : "/workshops";

    // Navigates to /courses and auto-opens the specific course's detail panel
    case "course_access_request":
      return m.courseId ? `/courses?open=${m.courseId}` : "/courses";

    // Navigates to /products and auto-switches to the Purchase Inquiries tab
    case "product_inquiry":
      return "/products?tab=inquiries";

    // Navigates to /courses; the actual review UI lives inside that episode's
    // Tasks modal (Submissions tab) — auto-open the course, same as course_access_request.
    case "episode_task_submitted":
      return m.courseId ? `/courses?open=${m.courseId}` : "/courses";

    case "day_submitted":
      return m.batchId ? `/batches/${m.batchId}` : "/batches";

    case "helpdesk_ticket":
      return m.ticketId ? `/support?tab=tickets&id=${m.ticketId}` : "/support?tab=tickets";

    case "helpdesk_feedback":
      return m.feedbackId
        ? `/support?tab=feedback&id=${m.feedbackId}`
        : "/support?tab=feedback";

    case "course_weekly_feedback":
      return m.feedbackId
        ? `/course-weekly-reports?tab=feedback&open=${m.feedbackId}`
        : "/course-weekly-reports?tab=feedback";

    case "course_episode_feedback":
      return m.feedbackId
        ? `/course-weekly-reports?tab=video-feedback&open=${m.feedbackId}`
        : "/course-weekly-reports?tab=video-feedback";

    case "support_call_booked":
      return "/support-calls";

    // Shopify Tech Setup Form (e-commerce course) submitted or updated by a member.
    case "ecommerce_setup_form":
      return "/ecommerce-setup-forms";

    // Trym → ZRM course unlock webhook: a payment that wasn't unlocked automatically.
    case "trym_zrm_payment":
      return m.paymentId ? `/zrm-workshop?tab=trym&open=${m.paymentId}` : "/zrm-workshop?tab=trym";

    case "support_call_missed":
    case "support_call_usage":
      return "/support-calls?view=history";

    case "insights_digest":
      return "/insights?tab=risk";

    case "announcement":
      return "/app-notifications";

    // WhatsApp OTP wallet is empty on the @zacx BSP. No dedicated
    // billing page in the admin panel — surface the full notification
    // detail so ops can read the description and act (top up on
    // zacx.com). Sits alongside `announcement` in behaviour.
    case "ai_provider_low_balance":
      return "/ai-credits";

    case "whatsapp_low_balance":
      return "/app-notifications";

    default:
      return "/dashboard";
  }
}
