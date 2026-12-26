// From the repo root: npm pack india-pincode@2.5.9 --ignore-scripts in a
// temporary directory, extract package/data/pincodes.json.gz, pass its path below.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const rows = JSON.parse(gunzipSync(readFileSync(process.argv[2])));
const states = new Map();
const pins = new Set();
const title = s => s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replaceAll(" And ", " and ");
// Correct source rows where the state contradicts the postal circle and PIN.
// https://www.indiapost.gov.in/post-office-details?pincode=334002
const corrections = new Map([
  ["334002", ["RAJASTHAN", "BIKANER"]],
  ["384316", ["GUJARAT", "KANSA"]],
  ["612906", ["TAMIL NADU", "MELANIKUZHI"]],
]);
const conflicts = new Set(["110025:UTTAR PRADESH", "305402:TELANGANA", "311601:TELANGANA",
  "343027:TELANGANA", "531149:TELANGANA", "756048:TELANGANA", "802131:UTTAR PRADESH"]);
for (const row of rows) {
  const {p, o, t} = row;
  if (conflicts.has(p + ":" + row.s)) continue;
  const [s, i] = corrections.get(p) ?? [row.s, row.i];
  if (s === "NA" || i === "NA" || !/^[1-9]\d{5}$/.test(p)) continue;
  const state = title(s).replace(/^The /, "");
  if (!states.has(state)) states.set(state, new Map());
  const places = states.get(state);
  function add(name) {
    if (!name || name.length > 80 || name === "Na") return;
    if (!places.has(name)) places.set(name, new Set());
    places.get(name).add(p);
    pins.add(p);
  }
  // The district is the postal fallback for villages. Include town and
  // locality names from head and sub offices as more specific alternatives.
  add(title(i.trim()));
  if (t !== "BO") add(title(o.replace(/\s+(?:[BSH]\.?O\.?|G\.?P\.?O\.?)(?:\s*\(.*\))?$/i,"").trim()));
  if (s === "DELHI") add("Delhi");
  if (i === "MUMBAI SUBURBAN") add("Mumbai");
  if (i === "BENGALURU URBAN") { add("Bengaluru"); add("Bangalore"); }
  if (i === "GURUGRAM") add("Gurgaon");
  if (i === "GAUTAM BUDDHA NAGAR" && p.startsWith("2013"))
    add(["201306","201308","201310","201312","201313","201318"].includes(p) ? "Greater Noida" : "Noida");
  if (["THANE","RAIGAD"].includes(i) && /^4007/.test(p)) add("Navi Mumbai");
}
if (states.size !== 36 || pins.size < 19000) throw Error("Incomplete directory");
const data = Object.fromEntries([...states].sort().map(([state, places]) => [
  state, [...places].sort(([a],[b])=>a.localeCompare(b,"en")).map(([name,codes])=>name+"|"+[...codes].sort().join(" ")).join("\n")
]));
writeFileSync("lib/india-post.json",JSON.stringify(data,null,2)+"\n");
console.log(states.size, "states and UTs,", pins.size, "unique PINs");
