import directory from "./india-post.json" with { type: "json" };
import labels from "./countries.json" with { type: "json" };

// Fixed ISO 3166-1 names and order keep browser and server markup identical.
export const countryOptions = Object.entries(labels);
export const countries = Object.keys(labels);
export const states = Object.keys(directory);
const key = (s: string) => s.trim().toLowerCase().replace(/&/g,"and").replace(/\s+/g," ");
const stateNames = new Map(states.map(s => [key(s), s]));
export const stateName = (s: string) => stateNames.get(key(s)) ?? "";

type Place = { name: string; pins: string[] };
const cache = new Map<string, Map<string, Place>>();
export function placesFor(state: string) {
  const name = stateName(state);
  let places = cache.get(name);
  if (!places) {
    places = new Map<string, Place>();
    if (name) {
      for (const line of directory[name as keyof typeof directory].split("\n")) {
        const [city, pins] = line.split("|");
        places.set(key(city), { name: city, pins: pins.split(" ") });
      }
    }
    cache.set(name, places);
  }
  return places;
}
export const findPlace = (state: string, city: string) => placesFor(state).get(key(city));

// Pre-existing records may use +91. Only adapt stored values, never new input.
export function storedPhone(phone: string, country = "IN") {
  return country === "IN" && /^\+91[0-9]{10}$/.test(phone) ? phone.slice(3) : phone;
}

export function contactError(country: string, phone: string, state: string, city: string, pin: string) {
  if (!countries.includes(country)) return "Select a valid country.";
  if (country !== "IN") {
    if (!/^\+?[0-9]{7,15}$/.test(phone)) return "Phone must contain 7–15 digits, optionally starting with +.";
    if (!/^[\w -]{1,16}$/.test(pin)) return "Enter a valid international postal code.";
    return "";
  }
  if (!/^[0-9]{10}$/.test(phone)) return "Phone must contain exactly 10 digits without the country code.";
  if (!/^[1-9][0-9]{5}$/.test(pin)) return "Enter a six-digit Indian PIN code.";
  if (!stateName(state)) return "Select a valid Indian state or union territory.";
  const place = findPlace(state, city);
  if (!place) return "Select a city or postal locality in " + state + ".";
  if (!place.pins.includes(pin)) return "PIN code does not match " + place.name + ", " + state + ".";
  return "";
}
