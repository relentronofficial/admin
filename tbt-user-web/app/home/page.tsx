import type { Metadata } from "next";
import { HomeGate } from "@/components/home/HomeGate";

// Design preview of the new home page. Reachable only at /home: nothing links
// here, it sits outside (platform) so it has no Navbar or SubscriptionGate, and
// its sign-in guards this page alone.
export const metadata: Metadata = {
  title: "Home",
  robots: { index: false, follow: false },
};

export default function HomeRoute() {
  return <HomeGate />;
}
