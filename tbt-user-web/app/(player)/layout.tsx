import { ActivityHeartbeat } from "@/components/guards/ActivityHeartbeat";
import { IncomingVoiceCall } from "@/components/features/voice-calls/IncomingVoiceCall";

export default function PlayerLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ActivityHeartbeat />
      {children}
      <IncomingVoiceCall />
    </>
  );
}
