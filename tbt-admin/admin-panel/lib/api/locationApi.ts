import apiClient from "./apiClient";
import type { ChatLocation, GeoFix, NewLocation } from "@/lib/utils/chatLocation";

// Location messages. Group and direct chats share the same three calls; `path`
// is the messages endpoint of the chat (or of one message in it).
type Res<T> = { success: boolean; data?: T };

export const locationApi = {
  send: (path: string, body: { location: NewLocation; replyToId?: string }) =>
    apiClient.post<never, Res<{ id: string }>>(path, body),
  update: (path: string, fix: Omit<GeoFix, "at">) => apiClient.patch<never, Res<unknown>>(path, fix),
  stop: (path: string) => apiClient.post<never, Res<{ location: ChatLocation }>>(path, {}),
};
