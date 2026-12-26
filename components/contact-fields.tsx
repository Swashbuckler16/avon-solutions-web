"use client";
import { memo } from "react";
import { countryOptions, states, stateName, placesFor, findPlace } from "@/lib/locations";

type TextProps = { value: string; onChange: (next: string) => void };

export function CountryField({value, onChange}: TextProps) {
  return <label className="op-field">Country *
    <select required value={value} onChange={e => onChange(e.target.value)}>
      {countryOptions.map(([code, name]) => <option value={code} key={code}>{name} ({code})</option>)}
    </select>
  </label>;
}

export function PhoneInput({value, onChange, international, optional}: TextProps & {
  international?: boolean; optional?: boolean;
}) {
  return <input type="tel" required={!optional} value={value}
    inputMode={international ? "tel" : "numeric"}
    pattern={international ? "[+]?[0-9]{7,15}" : "[0-9]{10}"}
    title={international ? "7 to 15 digits with optional +" : "Enter exactly 10 digits without +91"}
    placeholder={international ? "International phone" : "10 digits, without +91"}
    onChange={e => {
      const raw = e.target.value;
      // Never silently truncate a pasted number.
      if (international ? /^[+]?[0-9]{0,15}$/.test(raw) : /^[0-9]{0,10}$/.test(raw)) onChange(raw);
    }} />;
}

// A large state may have thousands of postal localities. Reuse its options while typing.
const CityOptions = memo(function CityOptions({state}: {state: string}) {
  return <>{Array.from(placesFor(state).values(), place => <option key={place.name}>{place.name}</option>)}</>;
});

type Location = { state: string; city: string; pincode: string };
export function LocationFields({value, onChange, international}: {
  value: Location; onChange: (next: Location) => void; international?: boolean;
}) {
  if (international) return <>
    {(["state","city","pincode"] as const).map(k => (
      <label className="op-field" key={k}>
        {{state:"State / province",city:"City",pincode:"Postal code"}[k]} *
        <input required maxLength={k === "pincode" ? 16 : 80} value={value[k]}
          onChange={e => onChange({...value,[k]:e.target.value})} />
      </label>
    ))}
  </>;
  const state = stateName(value.state);
  const city = findPlace(state, value.city);
  const pin = value.pincode;
  const mismatch = city && pin.length === 6 && !city.pins.includes(pin);
  return <>
    <label className="op-field">State / union territory *
      <select required value={state} onChange={e => onChange({state:e.target.value,city:"",pincode:""})}>
        <option value="">Choose state</option>
        {states.map(s => <option key={s}>{s}</option>)}
      </select>
    </label>
    <label className="op-field">City / postal locality *
      <select required disabled={!state} value={city?.name ?? ""}
        onChange={e => onChange({state,city:e.target.value,pincode:""})}>
        <option value="">{state ? "Choose city or postal district" : "Choose a state first"}</option>
        <CityOptions state={state} />
      </select>
    </label>
    <label className="op-field">PIN code *
      <input required disabled={!city} inputMode="numeric" value={pin}
        pattern={city?.pins.join("|") || "[1-9][0-9]{5}"}
        aria-invalid={!!mismatch} title="Enter a six-digit PIN for the selected city"
        placeholder={city ? "e.g. " + city.pins[0] : "Choose a city first"}
        onChange={e => {
          if (city && /^[0-9]{0,6}$/.test(e.target.value)) onChange({state,city:city.name,pincode:e.target.value});
        }} />
      {mismatch && <small role="alert">This PIN does not match {city.name}. Check the city or postal district.</small>}
    </label>
  </>;
}
