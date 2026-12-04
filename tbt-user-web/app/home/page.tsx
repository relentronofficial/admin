import type { Metadata } from "next";
import { HomeGate } from "@/components/home/HomeGate";

// /home is a login page: mobile number + code, the questions, then /courses.
// It sits outside (platform), so it has no Navbar or SubscriptionGate. Its
// sign-in (/api/home) also starts the member session; a new person gets an
// account that sees Courses and Community only. The ZRM workshop that used to
// live here is now the ZRM course's page (/courses/:id).
export const metadata: Metadata = {
  title: "Login",
  robots: { index: false, follow: false },
};

export default function HomeRoute() {
  return <HomeGate />;
}
