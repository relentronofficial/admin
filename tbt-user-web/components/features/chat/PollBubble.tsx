"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import toast from "react-hot-toast";
import { useVoteChatGroupPoll } from "@/lib/hooks/useChatGroups";
import type { ChatGroupPoll } from "@/lib/api/services/chatGroups.service";

/** A poll inside a message bubble: tap to vote, live counts, who voted. */
export function PollBubble({
  poll,
  groupId,
  messageId,
  meId,
}: {
  poll: ChatGroupPoll;
  groupId: string;
  messageId: string;
  meId: string;
}) {
  const vote = useVoteChatGroupPoll(groupId);
  const [showVoters, setShowVoters] = useState(false);
  const saved = poll.options.filter((o) => o.voters.some((v) => v.memberId === meId)).map((o) => o.id);
  // While a vote is being saved, show the new choice straight away.
  const mine = vote.isPending ? (vote.variables?.optionIds ?? saved) : saved;
  const countOf = (o: ChatGroupPoll["options"][number]) =>
    o.voters.length + Number(mine.includes(o.id)) - Number(saved.includes(o.id));
  const top = Math.max(1, ...poll.options.map(countOf));
  const people = poll.totalVoters + Number(mine.length > 0) - Number(saved.length > 0);

  function choose(id: string) {
    if (vote.isPending) return;
    const optionIds = mine.includes(id)
      ? mine.filter((x) => x !== id)
      : poll.allowMultiple
        ? [...mine, id]
        : [id];
    vote.mutate({ messageId, optionIds }, { onError: () => toast.error("Could not save your vote") });
  }

  return (
    <div className="w-[260px] max-w-full px-3.5 pt-2.5 pb-1">
      <p className="text-sm font-bold text-foreground break-words">{poll.question}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">
        {poll.allowMultiple ? "Select one or more" : "Select one"}
      </p>
      <div className="mt-2.5 space-y-2.5" role={poll.allowMultiple ? "group" : "radiogroup"} aria-label={poll.question}>
        {poll.options.map((o) => {
          const chosen = mine.includes(o.id);
          const count = countOf(o);
          return (
            <div key={o.id}>
              <button
                type="button"
                role={poll.allowMultiple ? "checkbox" : "radio"}
                aria-checked={chosen}
                aria-label={`${o.text}, ${count} ${count === 1 ? "vote" : "votes"}`}
                onClick={() => choose(o.id)}
                className="w-full flex items-start gap-2 text-left"
              >
                <span
                  className="mt-0.5 w-[18px] h-[18px] rounded-full flex-shrink-0 flex items-center justify-center"
                  style={
                    chosen
                      ? { background: "var(--color-success)" }
                      : { border: "1.5px solid var(--color-text-subtle)" }
                  }
                >
                  {chosen && <Check size={12} color="#fff" strokeWidth={3} />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-start justify-between gap-2 text-sm text-foreground">
                    <span className="min-w-0 break-words">{o.text}</span>
                    <span className="text-xs text-muted-foreground">{count}</span>
                  </span>
                  <span
                    className="block mt-1 h-1.5 rounded-full overflow-hidden"
                    style={{ background: "var(--color-surface-overlay-md)" }}
                  >
                    <span
                      className="block h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${(count / top) * 100}%`, background: "var(--color-success)" }}
                    />
                  </span>
                </span>
              </button>
              {showVoters && o.voters.length > 0 && (
                <p className="mt-1 pl-[26px] text-[11px] text-muted-foreground break-words">
                  {o.voters.map((v) => (v.memberId === meId ? "You" : v.name)).join(", ")}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div
        className="mt-2.5 pt-2 flex items-center justify-between text-[11px]"
        style={{ borderTop: "1px solid var(--color-border-subtle)" }}
      >
        <span className="text-muted-foreground">
          {people} {people === 1 ? "person" : "people"} voted
        </span>
        {poll.totalVoters > 0 && (
          <button
            type="button"
            onClick={() => setShowVoters((s) => !s)}
            className="font-semibold"
            style={{ color: "var(--color-accent)" }}
          >
            {showVoters ? "Hide votes" : "View votes"}
          </button>
        )}
      </div>
    </div>
  );
}
