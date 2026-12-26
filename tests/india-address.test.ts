import test from "node:test";
import assert from "node:assert/strict";
import { address, shippingDetails } from "../lib/orders.ts";
import { countries, placesFor, states, storedPhone } from "../lib/locations.ts";

const home = {name:"Test", address:"15 Main Road", phone:"9876543210", state:"Maharashtra", city:"Mumbai", pincode:"400001"};

test("India addresses require ten digits and a listed state, city and PIN combination", () => {
  assert.deepEqual(address(home), home);
  for (const phone of ["123456789", "12345678901", "+919876543210", "98765A3210", "98765 3210"])
    assert.throws(() => address({...home, phone}), /10 digits/);
  assert.throws(() => address({...home, state:"Karnataka"}), /city/);
  assert.throws(() => address({...home, city:"Pune"}), /PIN/);
  for (const pincode of ["999999","000000","40000","40000B","560001"])
    assert.throws(() => address({...home, pincode}), /PIN/);
  assert.equal(address({...home, state:"karnataka",city:"Bengaluru",pincode:"560001"}).city,"Bengaluru");
  assert.equal(address({...home, city:"Pune",pincode:"411001"}).city,"Pune");
});

test("Indian directory covers all states and territories without exposing unknown regions", () => {
  assert.equal(states.length,36);
  const pins = new Set();
  for (const state of states) {
    const places = placesFor(state);
    assert.ok(places.size);
    for (const {pins: codes} of places.values()) for (const pin of codes) {
      assert.match(pin,/^[1-9][0-9]{5}$/);
      pins.add(pin);
    }
  }
  assert.ok(pins.size >= 19000);
  assert.equal(placesFor("Unknown").size,0);
});

test("country options exclude pseudo-regions and international postal formats still work", () => {
  assert.equal(countries.length,249);
  for (const country of ["ZZ","EU","XX"]) assert.throws(()=>shippingDetails({country}), /country/);
  const abroad = {...home, city:"London",state:"London",phone:"+442071234567",pincode:"SW1A 1AA"};
  assert.deepEqual(address(abroad,"GB"),abroad);
});

test("postal corrections and legacy India contacts remain usable", () => {
  assert.equal(storedPhone("+919876543210"),"9876543210");
  assert.equal(storedPhone("+919876543210","US"),"+919876543210");
  assert.equal(storedPhone("+91123"),"+91123");
  assert.doesNotThrow(() => address({...home,state:"Rajasthan",city:"Bikaner",pincode:"334002"}));
  assert.throws(() => address({...home,state:"Chhattisgarh",city:"Raipur",pincode:"334002"}),/PIN/);
  assert.doesNotThrow(() => address({...home,state:"Uttar Pradesh",city:"Noida",pincode:"201301"}));
  assert.doesNotThrow(() => address({...home,state:"District of Columbia",city:"Washington",phone:"+12025550123",pincode:"20001"},"US"));
});
