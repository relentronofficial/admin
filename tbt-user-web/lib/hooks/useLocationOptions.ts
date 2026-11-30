"use client";

import { useEffect, useState } from "react";
import { locationService, type StateOption } from "@/lib/api/services/location.service";

/**
 * State and city choices for a country, for forms where both are mandatory.
 * Some countries have no state list and some states no city list (and the
 * request can fail), so `stateIsText` / `cityIsText` say when the form must
 * offer a text box instead — a required field always has a way to be filled.
 */
export function useLocationOptions(country: string, stateName: string) {
  const [states, setStates] = useState<StateOption[]>([]);
  const [statesFor, setStatesFor] = useState("");
  const [cities, setCities] = useState<string[]>([]);
  const [citiesFor, setCitiesFor] = useState("");

  useEffect(() => {
    let current = true;
    const done = (list: StateOption[]) => { if (current) { setStates(list); setStatesFor(country); } };
    locationService.states(country).then(done).catch(() => done([]));
    return () => { current = false; };
  }, [country]);

  const statesLoaded = statesFor === country;
  const options = statesLoaded ? states : [];
  const stateCode = options.find((s) => s.name === stateName)?.isoCode ?? "";
  const cityKey = stateCode ? `${country}:${stateCode}` : "";

  useEffect(() => {
    if (!cityKey) return;
    let current = true;
    const done = (list: string[]) => { if (current) { setCities([...new Set(list)]); setCitiesFor(cityKey); } };
    locationService.cities(country, stateCode).then(done).catch(() => done([]));
    return () => { current = false; };
  }, [cityKey, country, stateCode]);

  const citiesLoaded = !!cityKey && citiesFor === cityKey;
  const stateIsText = statesLoaded && options.length === 0;
  return {
    states: options,
    cities: citiesLoaded ? cities : [],
    stateIsText,
    cityIsText: stateIsText || (citiesLoaded && cities.length === 0),
  };
}
