import apiClient from "@/lib/api/client";

export interface StateOption {
  name: string;
  isoCode: string;
}

const list = <T,>(res: unknown): T[] => {
  const data = (res as { data?: unknown } | undefined)?.data;
  return Array.isArray(data) ? (data as T[]) : [];
};

export const locationService = {
  states: async (country: string) =>
    list<StateOption>(await apiClient.get(`/api/location/states?countryCode=${encodeURIComponent(country)}`)),
  cities: async (country: string, stateCode: string) =>
    list<string>(await apiClient.get(`/api/location/cities?countryCode=${encodeURIComponent(country)}&stateCode=${encodeURIComponent(stateCode)}`)),
};
