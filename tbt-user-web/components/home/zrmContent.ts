// Fixed copy for the ZRM (Zero Rupee Marketing) workshop page, kept in one place
// so it is easy to change. It matches the public ZRM registration page.
// Dates, times, links, recordings, tasks, bonus videos, the preview video and
// testimonials come from the admin (ZRM Workshop page).

export const ZRM_MENTOR = {
  name: "Sakthivel Pannerselvam",
  role: "Founder, the6.in · Tamil Business Tribe",
  story: [
    "I started as an entrepreneur with zero knowledge of marketing. I spent on ads, posted random content and waited on referrals — until I cracked Zero Rupee Marketing.",
    "I used these organic strategies to grow the6.in, my surprise-planning business. After years of testing, I turned them into a simple system any business owner can follow.",
  ],
};

/** What people walk away with after the 3 days. */
export const ZRM_OUTCOMES = [
  { title: "A clear lead system", text: "An organic way to get enquiries, without ad spend." },
  { title: "Daily content ideas", text: "Know what to post so the right buyers notice you." },
  { title: "Steady enquiries", text: "A repeatable flow of leads instead of waiting on referrals." },
  { title: "Frameworks that convert", text: "Turn the enquiries you get into paying customers." },
  { title: "A plan you can repeat", text: "A structured marketing routine you can run any month." },
  { title: "A zero-budget mindset", text: "Grow with confidence, without depending on agencies." },
];

/** A short checklist before Day 1. Ticks are kept on this device only. */
export const ZRM_PREP = [
  { id: "zoom", title: "Install Zoom and sign in", text: "On the phone or laptop you will use. Test your audio once." },
  { id: "calendar", title: "Add the 3 days to your calendar", text: "Use “Add to calendar” on each day below." },
  { id: "early", title: "Plan to join 5 minutes early", text: "Sessions start on time. The Join button opens 15 minutes before." },
  { id: "notebook", title: "Keep a notebook and pen ready", text: "You will write down ideas and your action plan." },
  { id: "offer", title: "Write your business in one line", text: "Who you help and what you sell. We will use it in the sessions." },
  { id: "quiet", title: "Find a quiet spot", text: "A charged phone or laptop and a steady internet connection." },
];

/** The bonus videos that open after attending all 3 days. */
export const ZRM_COMPLETION_BONUS = {
  title: "3-day completion bonus",
  unlocked: "You attended all 3 days. These bonus videos are yours.",
  locked: (count: number) =>
    `Attend all 3 days to unlock ${count} bonus video${count === 1 ? "" : "s"}. Answer “Yes, I attended” after each day.`,
  progress: (attended: number) => `${attended} of 3 days attended`,
};

export const ZRM_BONUS = {
  title: "Bonus worth ₹5,000",
  value: "₹5,000",
  text: "Attend the live sessions. When our team marks your attendance, bonus videos for that day unlock right here on this page.",
};

export const ZRM_FAQ = [
  {
    q: "What time are the sessions?",
    a: "Each day’s date and time is shown on its card below. The Join on Zoom button appears 15 minutes before the start.",
  },
  {
    q: "How long is each session?",
    a: "About an hour. It may run longer when there are questions.",
  },
  {
    q: "When does the next day open?",
    a: "As soon as the session before it is over, or earlier once you answer “Did you attend?” for it.",
  },
  {
    q: "I missed a session. What now?",
    a: "Answer “No” on that day’s card after it ends and its recording opens right there.",
  },
  {
    q: "Do I get a certificate?",
    a: "Yes. Finish all 3 days and download your certificate from the top of this page.",
  },
  {
    q: "How do I get the bonus videos?",
    a: "Attend live. After our team marks your attendance, the bonus videos for that day show on its card.",
  },
  {
    q: "I paid but did not get the details, or need help.",
    a: "Message our support team on WhatsApp. They reply within 24 hours.",
  },
];

/** After Day 3: the next step, as a WhatsApp chat with the team. */
export const ZRM_NEXT_STEP = {
  title: "Keep the momentum going",
  text: "Our mentorship program helps you run this every month with a coach, weekly tasks and a community of business owners.",
  cta: "Talk to us about mentorship",
  waText: "Hi, I finished the Zero Rupee Marketing workshop and want to know about the TBT mentorship program.",
};

/** Support on WhatsApp (the number on the ZRM registration page). */
export const ZRM_SUPPORT = { label: "WhatsApp support", phoneDisplay: "80151 39542", waLink: "https://wa.me/918015139542" };
