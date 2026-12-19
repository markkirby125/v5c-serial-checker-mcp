// MCP tool and server details for V5C Serial Checker UK (https://v5cserialchecker.co.uk/mcp).
import { checkV5cSerial, checkVin, checkPlate, normaliseId } from "./verify-core.js";

const SITE = "https://v5cserialchecker.co.uk/";

// ISO 3780: first character (and second for 7A-7E vs 7F-70) gives the maker's region.
function vinRegion(vin) {
  const v = String(vin || "");
  const c = v[0] || "";
  if (/[A-H]/.test(c)) return "Africa";
  if (/[J-R]/.test(c)) return "Asia";
  if (/[S-Z]/.test(c)) return "Europe";
  if (c === "6" || /^7[A-E]/.test(v)) return "Oceania";
  // ISO 3780 orders 2nd char A-Z, 1-9, 0 so 7F-70 covers 7F-7Z and 70-79 (US).
  if (/^(?:[1-5]|7[F-Z0-9])/.test(v)) return "North America";
  if (/[89]/.test(c)) return "South America";
  return "Not listed";
}

function need(v, label) {
  return typeof v === "string" && normaliseId(v) ? null : { error: label + " is required." };
}

function serialTool(args) {
  const raw = typeof args.serial === "string" ? args.serial.slice(0, 30) : "";
  const missing = need(raw, "serial (the serial number printed at the top of the V5C: two letters and seven digits, not the 11-digit document reference)");
  if (missing) return missing;
  const r = checkV5cSerial(raw);
  return Object.assign(r, {
    note: "Checks the serial against the stolen blank V5C ranges published on GOV.UK. A serial outside those ranges is not proof the logbook is genuine.",
    moreHelp: { checker: SITE, greenNewKeeperSlip: SITE + "green-new-keeper-slip/", mcpServer: SITE + "mcp-server/" }
  });
}

function vinTool(args) {
  const raw = typeof args.vin === "string" ? args.vin.slice(0, 40) : "";
  const missing = need(raw, "vin");
  if (missing) return missing;
  const r = checkVin(raw);
  if (r.validLength && r.wmi) r.region = vinRegion(r.input);
  r.note = "The position-9 check digit is required on North American VINs under US 49 CFR Part 565 (ISO 3779 sets the 17-character structure and excludes I, O and Q, but makes the check digit optional). Many European and other non-North American makers do not use it, so a mismatch on a non-North American VIN is not on its own a warning sign. Always match the VIN on the car (windscreen, door pillar, stamped chassis number) with the V5C.";
  r.moreHelp = { checker: SITE, mcpServer: SITE + "mcp-server/" };
  return r;
}

function plateTool(args) {
  const raw = typeof args.plate === "string" ? args.plate.slice(0, 20) : "";
  const missing = need(raw, "plate");
  if (missing) return missing;
  let claimed = null;
  if (args.claimedYear !== undefined && args.claimedYear !== null) {
    if (!Number.isInteger(args.claimedYear) || args.claimedYear < 1950 || args.claimedYear > 2030) {
      return { error: "claimedYear must be an integer between 1950 and 2030." };
    }
    claimed = args.claimedYear;
  }
  const r = checkPlate(raw);
  if (claimed !== null && r.registrationYear) {
    r.claimedYear = claimed;
    if (r.isFuturePlate) {
      r.yearCheck = "FUTURE_PLATE";
      r.yearAdvice = "This plate's age identifier is for a registration window that has not begun yet, so it cannot match a genuinely first-registered car. Check the V5C.";
    } else {
      const latestYr = parseInt(r.ageIdentifier, 10) >= 51 ? r.registrationYear + 1 : r.registrationYear;
      if (r.registrationYear > claimed) {
        r.yearCheck = "PLATE_NEWER_THAN_CLAIMED_YEAR";
        r.yearAdvice = "The plate's age identifier is newer than the year given for the car. DVLA rules do not allow a number that makes a vehicle look newer than it is, so ask the seller why and check the date of first registration on the V5C.";
      } else if (latestYr < claimed) {
        r.yearCheck = "PLATE_OLDER_THAN_CLAIMED_YEAR";
        r.yearAdvice = "The plate looks older than the car. This is usually a transferred (cherished) number, which is allowed. Check the date of first registration on the V5C.";
      } else {
        r.yearCheck = "CONSISTENT";
        r.yearAdvice = "The plate's age identifier fits the year given. A plate can still be cloned: match the VIN on the car with the V5C.";
      }
    }
  }
  r.moreHelp = { checker: SITE, mcpServer: SITE + "mcp-server/" };
  return r;
}

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "check_v5c_serial",
    title: "Check a V5C logbook serial against stolen blank ranges",
    description: "Checks a UK V5C logbook (vehicle registration certificate) serial number, two letters and seven digits such as BG8229600, against the stolen blank V5C serial ranges published on GOV.UK (BG8229501 to BG9999030 and BI2305501 to BI2800000). Returns whether the format is valid, whether it falls in a stolen batch, and what to do next. Offline check; nothing is stored.",
    inputSchema: {
      type: "object",
      properties: { serial: { type: "string", description: "The serial number printed at the top of the V5C, for example BG8229600 (not the 11-digit document reference). Spaces and dashes are ignored.", maxLength: 30 } },
      required: ["serial"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Check a V5C serial" }, RO),
    run: serialTool
  },
  {
    name: "decode_vin",
    title: "Validate and decode a vehicle identification number (VIN)",
    description: "Validates a 17-character VIN: length and illegal letters (I, O, Q) under ISO 3779, the position-9 check digit under US 49 CFR Part 565, the manufacturer from 71 common WMI codes and the maker's ISO 3780 region. Useful for checking that the VIN in an advert or on a V5C looks genuine. Offline check; nothing is stored.",
    inputSchema: {
      type: "object",
      properties: { vin: { type: "string", description: "The 17-character VIN. Spaces are ignored.", maxLength: 40 } },
      required: ["vin"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Decode a VIN" }, RO),
    run: vinTool
  },
  {
    name: "decode_uk_plate",
    title: "Decode a UK number plate's age and region",
    description: "Decodes UK number plates: current-style GB plates (for example AB18 CDE: DVLA region, age identifier, six-month registration window, BS AU 145d/145e mark and future-plate alert) as well as prefix (1983 to 2001), suffix (1963 to 1983), Q, Northern Ireland and dateless/private formats. Give claimedYear (the year in the advert) to flag a current-style plate that looks newer or older than the car.",
    inputSchema: {
      type: "object",
      properties: {
        plate: { type: "string", description: "UK registration, for example AB18 CDE.", maxLength: 20 },
        claimedYear: { type: "integer", description: "Optional: the car's year as stated in the advert or by the seller.", minimum: 1950, maximum: 2030 }
      },
      required: ["plate"],
      additionalProperties: false
    },
    annotations: Object.assign({ title: "Decode a UK plate" }, RO),
    run: plateTool
  }
];

export const SERVER = {
  info: {
    name: "uk.co.v5cserialchecker/logbook-checks",
    title: "V5C Serial Checker UK: logbook, VIN and plate checks",
    version: "1.0.0",
    websiteUrl: SITE
  },
  instructions: "Use these tools when someone in the UK is checking a used car's paperwork. check_v5c_serial tests a V5C logbook serial against the stolen blank ranges published on GOV.UK; decode_vin validates a VIN; decode_uk_plate decodes a plate's age and flags a mismatch with the advertised year. A clear result is not proof the car is genuine: also advise seeing the V5C at the registered keeper's address and matching the VIN on the car to the V5C. If a serial is in a stolen batch, advise not paying anything and calling 101, or 999 if a crime is happening or someone is in danger.",
  docsUrl: SITE + "mcp-server/",
  tools: TOOLS
};
