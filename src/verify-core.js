// V5C serial, VIN and plate checks shared by /api/v1/verify and the /mcp endpoint.
// Offline checks only: no network calls, nothing stored.
export const STOLEN_RANGES = [
  { prefix: "BG", min: 8229501, max: 9999030, label: "BG8229501 to BG9999030" },
  { prefix: "BI", min: 2305501, max: 2800000, label: "BI2305501 to BI2800000" }
];

const VIN_MAP = {
  A:1, B:2, C:3, D:4, E:5, F:6, G:7, H:8,
  J:1, K:2, L:3, M:4, N:5, P:7, R:9,
  S:2, T:3, U:4, V:5, W:6, X:7, Y:8, Z:9,
  "0":0, "1":1, "2":2, "3":3, "4":4, "5":5, "6":6, "7":7, "8":8, "9":9
};
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

const WMI_MAKE = {
  SAL:"Land Rover", SAJ:"Jaguar", SAR:"MG / Rover", SBB:"Vauxhall",
  SCC:"Lotus", SCF:"Aston Martin", SHH:"Honda", SJN:"Nissan", SB1:"Toyota",
  WBA:"BMW", WBS:"BMW M", WAU:"Audi", WVW:"Volkswagen",
  WDB:"Mercedes-Benz", WDD:"Mercedes-Benz", W1K:"Mercedes-Benz",
  WP0:"Porsche", W0L:"Vauxhall / Opel", WF0:"Ford Europe",
  VF1:"Renault", VF3:"Peugeot", VF7:"Citroen", VSS:"SEAT / Cupra",
  TMB:"Skoda", ZFA:"Fiat", YV1:"Volvo",
  JT1:"Toyota", JHM:"Honda", JMZ:"Mazda", JN1:"Nissan",
  KMH:"Hyundai", KNA:"Kia",
  "1FA":"Ford", "1HG":"Honda", "5YJ":"Tesla", LRW:"Tesla", XP7:"Tesla"
};

const DVLA_REGION = {
  A:"Anglia", B:"Birmingham", C:"Cymru", D:"Deeside to Shrewsbury",
  E:"Essex", F:"Forest & Fens", G:"Garden of England", H:"Hampshire & Dorset",
  K:"Borehamwood and Northampton", L:"London", M:"Manchester & Merseyside",
  N:"North", O:"Oxford", P:"Preston", R:"Reading", S:"Scotland",
  V:"Severn Valley", W:"West of England", Y:"Yorkshire"
};

// Same normalisation as the page (assets/v5c-tool.js normaliseId): NFKC first, so fullwidth letters and
// digits count, then keep only A-Z and 0-9, upper-cased. Non-ASCII letters are dropped, not converted.
export function normaliseId(raw) {
  let s = String(raw == null ? "" : raw);
  try { s = s.normalize("NFKC"); } catch (e) {}
  let out = "";
  for (const ch of s) if (/^[A-Za-z0-9]$/.test(ch)) out += ch.toUpperCase();
  return out;
}

export function checkV5cSerial(raw) {
  const cleaned = normaliseId(raw);
  if (!cleaned) return null;
  const m = cleaned.match(/^([A-Z]{2})(\d{7})$/);
  if (!m) {
    return { input: cleaned, validSyntax: false, inStolenBatch: false, verdict: "FORMAT_NOT_RECOGNISED" };
  }
  const prefix = m[1];
  const num = parseInt(m[2], 10);
  const hit = STOLEN_RANGES.find(function (r) { return r.prefix === prefix && num >= r.min && num <= r.max; });
  return {
    input: cleaned,
    validSyntax: true,
    inStolenBatch: Boolean(hit),
    matchedRange: hit ? hit.label : null,
    verdict: hit ? "STOLEN_BLANK_BATCH_MATCH" : "OUTSIDE_KNOWN_STOLEN_BATCHES",
    advice: hit ? "GOV.UK says the V5C 'might be stolen' and to 'call the police as soon as it's safe to'. Our advice: don't buy or pay a deposit; leave calmly and call 101, or 999 if a crime is happening or someone is in danger." : "Not in the stolen blank ranges published on GOV.UK. This does not prove the V5C is genuine: check for the 'DVL' watermark, compare the V5C issue date with GOV.UK's vehicle enquiry service, and run a history check on the VIN."
  };
}

export function checkVin(raw) {
  const vin = normaliseId(raw);
  if (!vin) return null;
  const illegal = vin.match(/[IOQ]/g);
  if (illegal) {
    return { input: vin, validLength: vin.length === 17, illegalChars: Array.from(new Set(illegal)), isoCheckDigitPass: false, verdict: "NON_STANDARD_CHARS_IOQ" };
  }
  if (vin.length !== 17) {
    return { input: vin, validLength: false, length: vin.length, isoCheckDigitPass: false, verdict: "WRONG_LENGTH" };
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (VIN_MAP[vin[i]] || 0) * VIN_WEIGHTS[i];
  const rem = sum % 11;
  const expected = rem === 10 ? "X" : String(rem);
  const pass = expected === vin[8];
  const wmi = vin.slice(0, 3);
  return {
    input: vin,
    validLength: true,
    illegalChars: [],
    wmi: wmi,
    manufacturer: WMI_MAKE[wmi] || "WMI " + wmi,
    pos9Actual: vin[8],
    pos9ExpectedIso3779: expected,
    isoCheckDigitPass: pass,
    verdict: pass ? "ISO_3779_VERIFIED" : (/^[12345]/.test(vin[0]) ? "NORTH_AMERICAN_CHECK_DIGIT_FAIL" : "VALID_17_CHAR_EU_DESCRIPTOR")
  };
}

export function checkPlate(raw) {
  const clean = normaliseId(raw);
  if (!clean) return null;
  const m = clean.match(/^([A-Z]{2})(\d{2})([A-Z]{3})$/);
  if (!m) {
    return { input: clean, format: "NON_CURRENT_OR_PRIVATE", note: "A plate may not match the car's real age. Check the date of first registration on the V5C, and check history by VIN as well as by plate." };
  }
  const ageNum = parseInt(m[2], 10);
  let regYear = null, windowStr = "Non-standard";
  if (ageNum >= 2 && ageNum <= 49) {
    regYear = 2000 + ageNum;
    windowStr = "March " + regYear + " to August " + regYear;
  } else if (ageNum >= 51 && ageNum <= 99) {
    regYear = 2000 + (ageNum - 50);
    windowStr = "September " + regYear + " to February " + (regYear + 1);
  }
  return {
    input: m[1] + m[2] + " " + m[3],
    format: "CURRENT_GB_STYLE",
    memoryTag: m[1],
    dvlaRegion: Object.prototype.hasOwnProperty.call(DVLA_REGION, m[1][0]) ? DVLA_REGION[m[1][0]] : "Unassigned",
    ageIdentifier: m[2],
    registrationYear: regYear,
    registrationWindow: windowStr,
    plateStandard: "BS AU 145e"
  };
}
