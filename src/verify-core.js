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

// 71 common WMI prefixes (not an official register), synced with assets/v5c-tool.js.
const WMI_MAKE = {
  SAL:"Land Rover", SAJ:"Jaguar", SAR:"MG / Rover", SBB:"Vauxhall",
  SCC:"Lotus", SCF:"Aston Martin", SDB:"Peugeot", SHH:"Honda",
  SHS:"Honda", SJN:"Nissan", SB1:"Toyota", SCV:"Bentley",
  SCA:"Rolls-Royce", SBM:"McLaren", WMW:"MINI",
  WBA:"BMW", WBS:"BMW M", WBY:"BMW i",
  WAU:"Audi", WUA:"Audi Sport", WVW:"Volkswagen",
  WV1:"Volkswagen Commercial", WV2:"Volkswagen Bus / Transporter",
  WDB:"Mercedes-Benz", WDD:"Mercedes-Benz", W1K:"Mercedes-Benz",
  W1V:"Mercedes-Benz Vans", WDC:"Mercedes-Benz", WP0:"Porsche",
  WP1:"Porsche", W0L:"Vauxhall / Opel", WF0:"Ford Europe",
  VF1:"Renault", VF3:"Peugeot", VF7:"Citroen", VR3:"Peugeot",
  VR7:"Citroen", VSS:"SEAT / Cupra", TMB:"Skoda",
  TRU:"Audi", TMA:"Hyundai", U5Y:"Kia",
  ZFA:"Fiat", ZAR:"Alfa Romeo", ZFF:"Ferrari", ZLA:"Lancia",
  YV1:"Volvo", YV4:"Volvo", YAR:"Toyota Europe",
  JT1:"Toyota", JTD:"Toyota", JTH:"Lexus", JHM:"Honda",
  JMZ:"Mazda", JN1:"Nissan", JF1:"Subaru", JSA:"Suzuki",
  KMH:"Hyundai", KNA:"Kia", KND:"Kia",
  "1FA":"Ford", "1G1":"Chevrolet", "1HG":"Honda", "1FT":"Ford",
  "5YJ":"Tesla", "7SA":"Tesla", LRW:"Tesla", XP7:"Tesla",
  LSJ:"MG / SAIC", LGX:"BYD", L6T:"Polestar / Geely"
};

const DVLA_REGION = {
  A:"Anglia", B:"Birmingham", C:"Cymru", D:"Deeside to Shrewsbury",
  E:"Essex", F:"Forest & Fens", G:"Garden of England", H:"Hampshire & Dorset",
  K:"Borehamwood and Northampton", L:"London", M:"Manchester & Merseyside",
  N:"North", O:"Oxford", P:"Preston", R:"Reading", S:"Scotland",
  V:"Severn Valley", W:"West of England", Y:"Yorkshire"
};

// Typical registration periods for prefix (1983-2001) and suffix (1963-1983) plates.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function period(m1, y1, m2, y2) { return MONTHS[m1 - 1] + " " + y1 + " to " + MONTHS[m2 - 1] + " " + y2; }
const AGE_LETTERS = "ABCDEFGHJKLMNPRSTVWXY";
const SUFFIX_PERIOD = {};
const PREFIX_PERIOD = {};
Array.from(AGE_LETTERS).forEach(function (L, i) {
  if (i < 4) SUFFIX_PERIOD[L] = String(1963 + i);
  else if (i === 4) SUFFIX_PERIOD[L] = period(1, 1967, 7, 1967);
  else SUFFIX_PERIOD[L] = period(8, 1962 + i, 7, 1963 + i);
  if (i <= 15) PREFIX_PERIOD[L] = period(8, 1983 + i, 7, 1984 + i);
});
PREFIX_PERIOD.S = period(8, 1998, 2, 1999);
PREFIX_PERIOD.T = period(3, 1999, 8, 1999);
PREFIX_PERIOD.V = period(9, 1999, 2, 2000);
PREFIX_PERIOD.W = period(3, 2000, 8, 2000);
PREFIX_PERIOD.X = period(9, 2000, 2, 2001);
PREFIX_PERIOD.Y = period(3, 2001, 8, 2001);

// Current UK age series from today's date: Mar-Aug = YY, Sep-Feb = YY + 50.
function currentSeriesKey() {
  let y, m;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "numeric" }).formatToParts(new Date());
    y = Number(parts.find(function (p) { return p.type === "year"; }).value);
    m = Number(parts.find(function (p) { return p.type === "month"; }).value) - 1;
  } catch (e) {
    const now = new Date();
    y = now.getFullYear();
    m = now.getMonth();
  }
  if (m >= 2 && m <= 7) return y * 2;
  if (m >= 8) return y * 2 + 1;
  return (y - 1) * 2 + 1;
}

function seriesLabel(key) {
  const y = Math.floor(key / 2);
  return key % 2 ? String(y - 2000 + 50).padStart(2, "0") : String(y - 2000).padStart(2, "0");
}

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
  // 17 identical characters (for example 11111111111111111) pass the weighted sum but are placeholders.
  if (/^(.)\1{16}$/.test(vin)) {
    return { input: vin, validLength: true, illegalChars: [], isoCheckDigitPass: false, verdict: "PLACEHOLDER_REPEATED_CHAR" };
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (VIN_MAP[vin[i]] || 0) * VIN_WEIGHTS[i];
  const rem = sum % 11;
  const expected = rem === 10 ? "X" : String(rem);
  const pass = expected === vin[8];
  const wmi = vin.slice(0, 3);
  // ISO 3780 orders 2nd char A-Z, 1-9, 0 so North America covers 1-5 and 7F-70 (US, including 7SA).
  const isNorthAm = /^(?:[1-5]|7[F-Z0-9])/.test(vin);
  return {
    input: vin,
    validLength: true,
    illegalChars: [],
    wmi: wmi,
    manufacturer: WMI_MAKE[wmi] || "WMI " + wmi,
    pos9Actual: vin[8],
    pos9ExpectedCheckDigit: expected,
    isoCheckDigitPass: pass,
    verdict: pass ? "CHECK_DIGIT_VERIFIED" : (isNorthAm ? "NORTH_AMERICAN_CHECK_DIGIT_FAIL" : "VALID_17_CHAR_NON_NORTH_AMERICAN")
  };
}

export function checkPlate(raw) {
  const clean = normaliseId(raw);
  if (!clean) return null;

  if (clean.length > 7 || !/[A-Z]/.test(clean) || !/\d/.test(clean)) {
    return {
      input: clean,
      format: "NOT_A_UK_PLATE",
      note: "UK registrations have up to 7 letters and numbers (for example AB18 CDE). Check you entered the number plate, not the VIN or V5C serial number."
    };
  }

  const m = clean.match(/^([A-Z]{2})(\d{2})([A-Z]{3})$/);
  if (m) {
    const memTag = m[1];
    const ageCode = m[2];
    const ageNum = parseInt(ageCode, 10);
    const random3 = m[3];
    let regYear = null;
    let windowStr = "";
    if (ageNum >= 2 && ageNum <= 49) {
      regYear = 2000 + ageNum;
      windowStr = "March " + regYear + " to August " + regYear;
    } else if (ageNum >= 51 && ageNum <= 99) {
      regYear = 2000 + (ageNum - 50);
      windowStr = "September " + regYear + " to February " + (regYear + 1);
    }

    // DVLA does not use I, Q or Z in the memory tag, or I or Q in the final three letters,
    // and valid age identifiers run 02-49 (March) and 51-99 (September).
    if (/[IQZ]/.test(memTag) || /[IQ]/.test(random3) || regYear === null) {
      return {
        input: memTag + ageCode + " " + random3,
        format: "INVALID_OR_NON_STANDARD",
        note: "Not a valid current-style GB registration: DVLA does not use I, Q or Z in the two-letter memory tag, does not use I or Q in the final three letters, and valid age identifiers run from 02 to 49 (March) and 51 to 99 (September). Check for a typing mistake, a show plate or a non-standard format."
      };
    }

    const knownRegion = Object.prototype.hasOwnProperty.call(DVLA_REGION, memTag[0]);
    const plateKey = regYear * 2 + (ageNum >= 51 ? 1 : 0);
    const curKey = currentSeriesKey();
    const isFuturePlate = plateKey > curKey;
    const out = {
      input: memTag + ageCode + " " + random3,
      format: "CURRENT_GB_STYLE",
      memoryTag: memTag,
      dvlaRegion: knownRegion ? DVLA_REGION[memTag[0]] : "Unassigned",
      validRegion: knownRegion,
      ageIdentifier: ageCode,
      registrationYear: regYear,
      registrationWindow: windowStr,
      isFuturePlate: isFuturePlate,
      plateStandard: plateKey >= 2021 * 2 + 1
        ? "BS AU 145e"
        : "BS AU 145d (or BS AU 145e if fitted on or after 1 Sept 2021)"
    };
    if (isFuturePlate) {
      out.warning = "Future plate alert: this age identifier is for a registration window (" + windowStr + ") that has not begun yet. The latest current UK series is '" + seriesLabel(curKey) + "'. This plate should not appear on a genuinely first-registered car; check the V5C.";
    }
    return out;
  }

  const niMatch = clean.match(/^([A-Z]{2,3})([1-9]\d{0,3})$/);
  if (niMatch && /[IZ]/.test(niMatch[1]) && !/Q/.test(niMatch[1])) {
    return {
      input: niMatch[1] + " " + niMatch[2],
      format: "NORTHERN_IRELAND",
      plateStandard: "BS AU 145d or BS AU 145e (depends when fitted)",
      note: "Northern Ireland registrations carry no age identifier and can be transferred between vehicles. Check the date of first registration on the V5C, and check history by VIN as well as by plate."
    };
  }

  const prefixMatch = clean.match(/^([A-Z])([1-9]\d{0,2})([A-Z]{3})$/);
  if (prefixMatch && !/[IQ]/.test(prefixMatch[3])) {
    if (prefixMatch[1] === "Q") {
      return {
        input: prefixMatch[1] + prefixMatch[2] + " " + prefixMatch[3],
        format: "Q_PLATE",
        plateStandard: "BS AU 145d or BS AU 145e (depends when fitted)",
        note: "DVLA issues Q registrations to vehicles whose age or identity is in doubt. Check the V5C and VIN carefully, and check history by VIN."
      };
    }
    if (PREFIX_PERIOD[prefixMatch[1]]) {
      return {
        input: prefixMatch[1] + prefixMatch[2] + " " + prefixMatch[3],
        format: "PREFIX_1983_2001",
        ageIdentifier: prefixMatch[1],
        registrationWindow: PREFIX_PERIOD[prefixMatch[1]],
        plateStandard: "BS AU 145d or BS AU 145e (depends when fitted)",
        note: "Prefix plate (1983 to 2001): the first letter indicates the typical registration period, but numbers can be transferred between vehicles. Check the date of first registration on the V5C, and check history by VIN as well as by plate."
      };
    }
  }

  const suffixMatch = clean.match(/^([A-Z]{3})([1-9]\d{0,2})([A-Z])$/);
  if (suffixMatch && SUFFIX_PERIOD[suffixMatch[3]] && !/[IQ]/.test(suffixMatch[1])) {
    return {
      input: suffixMatch[1] + " " + suffixMatch[2] + suffixMatch[3],
      format: "SUFFIX_1963_1983",
      ageIdentifier: suffixMatch[3],
      registrationWindow: SUFFIX_PERIOD[suffixMatch[3]],
      plateStandard: "BS AU 145d or BS AU 145e (depends when fitted)",
      note: "Suffix plate (1963 to 1983): the last letter indicates the typical registration period, but numbers can be transferred between vehicles. Check the date of first registration on the V5C, and check history by VIN as well as by plate."
    };
  }

  if (!/[IQ]/.test(clean) && (/^[A-Z]{1,3}[1-9]\d{0,3}$/.test(clean) || /^[1-9]\d{0,3}[A-Z]{1,3}$/.test(clean))) {
    return {
      input: clean,
      format: "DATELESS_OR_PRIVATE",
      plateStandard: "BS AU 145d or BS AU 145e (depends when fitted)",
      note: "Dateless or private plate: carries no age identifier and can be transferred between vehicles. Check the date of first registration on the V5C, and check history by VIN as well as by plate."
    };
  }

  return {
    input: clean,
    format: "INVALID_OR_NON_STANDARD",
    note: "Does not match a standard current, prefix, suffix, Q, Northern Ireland or dateless UK registration format. Check for a typing mistake, leading zeros or disallowed letters (I, Q)."
  };
}
